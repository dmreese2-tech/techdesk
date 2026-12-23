// ---------------------------------------------------------------------------
// THE REMINDER ENDPOINT, minus the server.
//
//   POST …/send-reminders           the scheduled job (every 15 minutes). Needs
//                                   the shared secret in `x-reminder-secret`.
//   GET  …/send-reminders/unsubscribe/<token>   a page with one button
//   POST …/send-reminders/unsubscribe/<token>   turns every reminder off
//
// It talks to the database through PostgREST with the service role, and sends
// mail through a `sendMail` it is given, so the same code runs in the Edge
// Function and in tests against a fake database and a fake mailer.
//
// Safety, in the order it matters:
//   * A reminder is CLAIMED in notification_log before it is sent (the primary
//     key makes a second claim fail), so two overlapping runs cannot both send.
//     If the send fails the claim is released and the next run tries again.
//   * Only a person's own calls go in their email (see reminders.js).
//   * The response and the logs carry counts, never addresses or tokens.
// ---------------------------------------------------------------------------
/* global Response, URL */
import { computeReminders, dueNow } from './reminders.js';
import { normalizeRow } from './availability.js';
import { affectedUsers, computeChanges, computeShortStaffed, diffCalls, MASS_CANCEL_MIN, sameSnapshot, shortStaffedCalls, snapshotEntries } from './changes.js';

const TOKEN = /^[0-9a-f]{64}$/;
const PAGE = 1000;

const text = (status, body, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
// Upstage Systems colors (src/upstage.css). No web fonts here: the names fall back to the system face.
const PAGE_STYLE = 'html{background:#0B0E11;color-scheme:dark}body{font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#EDEFF2;line-height:1.5}h1{font-family:Oswald,"Arial Narrow",sans-serif;font-weight:600;text-transform:uppercase;letter-spacing:.02em}p{color:#8A94A3}button{font:inherit;font-weight:500;background:#E8A33D;color:#0B0E11;border:0;border-radius:4px;cursor:pointer}button:focus-visible{outline:2px solid #E8A33D;outline-offset:2px}';
const page = (status, body) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0B0E11"><title>TechDesk · Upstage Systems</title><style>${PAGE_STYLE}</style><body>${body}</body>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function handleReminders(req, env) {
  const { supabaseUrl, serviceKey, fetchImpl, nowMs, appUrl, sendMail, sleep } = env;
  const path = new URL(req.url).pathname;
  const unsub = /\/unsubscribe\/([^/]+)\/?$/.exec(path);

  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const call = async (method, p, body, extra = {}) => {
    const res = await fetchImpl(`${supabaseUrl}${p}`, { method, headers: { ...headers, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    return res;
  };
  const get = async (p) => {
    const res = await call('GET', `/rest/v1/${p}`);
    if (!res.ok) throw new Error(`database ${res.status} on ${p.split('?')[0]}`);
    return res.json();
  };
  // Paging needs a stable order, and not every table has an `id` column, so
  // each read names the column(s) that make its rows unique within the filter.
  const getAll = async (p, order = 'id') => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const part = await get(`${p}&order=${order}&limit=${PAGE}&offset=${offset}`);
      rows.push(...part);
      if (part.length < PAGE) return rows;
    }
  };
  const rpc = async (name, args) => {
    const res = await call('POST', `/rest/v1/rpc/${name}`, args);
    if (!res.ok) throw new Error(`database ${res.status} on rpc ${name}`);
    // A function that returns nothing answers with an empty body.
    const body = await res.text();
    return body ? JSON.parse(body) : null;
  };

  // ---- the unsubscribe page -------------------------------------------------
  if (unsub) {
    const token = unsub[1];
    if (req.method === 'GET') {
      if (!TOKEN.test(token)) return page(404, '<p>This link is not valid.</p>');
      return page(200, `<h1 style="font-size:20px">Stop TechDesk reminder emails?</h1><p>You will stop getting every TechDesk reminder email: the evening-before, open-position, changed-call and short-staffed emails. You can turn them back on any time on the Me tab in TechDesk.</p><form method="post"><button style="font-size:16px;padding:10px 16px">Stop all reminder emails</button></form>`);
    }
    if (req.method === 'POST') {
      try {
        const ok = TOKEN.test(token) && (await rpc('unsubscribe_notifications', { token }));
        return ok ? page(200, '<h1 style="font-size:20px">Done</h1><p>You will not get any more reminder emails. You can turn them back on any time on the Me tab in TechDesk.</p>') : page(404, '<p>This link is not valid.</p>');
      } catch (e) {
        console.error('unsubscribe failed:', e && e.message);
        return page(500, '<p>Something went wrong. Please try again in a minute.</p>');
      }
    }
    return text(405, 'Method not allowed', { Allow: 'GET, POST' });
  }

  // ---- the scheduled run ----------------------------------------------------
  if (req.method !== 'POST') return text(405, 'Method not allowed', { Allow: 'POST' });
  try {
    const secret = req.headers.get('x-reminder-secret') || '';
    if (!(await rpc('verify_reminder_secret', { candidate: secret }))) return text(401, 'Unauthorized');

    const summary = { companies: 0, sent: 0, skipped: 0, failed: 0 };
    const orgs = await getAll('orgs?select=id');
    for (const { id: orgId } of orgs) {
      summary.companies++;
      const org = encodeURIComponent(orgId);
      const settingsRows = await get(`org_settings?org_id=eq.${org}&select=timezone,venues&limit=1`);
      const settings = settingsRows[0] || {};
      const due = dueNow(settings.timezone, nowMs);

      // What the schedule looks like now, and what it looked like when we last
      // looked. Cheap, and needed on every run: a change can happen any time.
      const [shows, items, snapRows] = await Promise.all([
        getAll(`shows?org_id=eq.${org}&select=id,title`),
        getAll(`show_items?org_id=eq.${org}&module=eq.schedule&select=id,show_id,data`),
        getAll(`call_snapshots?org_id=eq.${org}&select=entry_id,data`, 'entry_id'),
      ]);
      const current = snapshotEntries({ shows, items });
      const before = new Map(snapRows.map((r) => [r.entry_id, r.data]));
      const today = due.today;
      const upcoming = new Map([...current].filter(([, s]) => s.date >= today));

      // The first look at a company only records the schedule: nobody is told
      // about changes nobody could have been told were coming.
      let diff = before.size ? diffCalls(before, current) : { changed: [], cancelled: [], added: [] };
      const held = new Set();
      if (diff.cancelled.length >= MASS_CANCEL_MIN && diff.cancelled.length > before.size / 2) {
        diff.cancelled.forEach((c) => held.add(c.id));
        diff = { ...diff, cancelled: [] };
        summary.held = (summary.held || 0) + 1;
        console.error('held: too many calls vanished at once, not emailing');
      }
      const shortCalls = due.evening ? shortStaffedCalls({ nowMs, settings, shows, items }) : [];
      const failedEntries = new Set(held);
      const hasChanges = diff.changed.some((c) => c.before.date >= today) || diff.cancelled.some((c) => c.before.date >= today);

      if (hasChanges || due.evening || due.digest) {
        await rpc('ensure_notification_prefs', { check_org_id: orgId });
        const [members, prefsRows, people, availRows, logRows] = await Promise.all([
          getAll(`org_members?org_id=eq.${org}&select=user_id,tier`, 'user_id'),
          getAll(`notification_prefs?org_id=eq.${org}&select=user_id,evening_before,open_digest,manager_alerts,call_changes,unsub_token`, 'user_id'),
          getAll(`people?org_id=eq.${org}&user_id=not.is.null&select=id,kind,name,user_id,assignments`),
          due.digest ? getAll(`person_availability?org_id=eq.${org}&select=id,person_id,kind,start_date,end_date,start_time,end_time,weekdays,reason`) : Promise.resolve([]),
          getAll(`notification_log?org_id=eq.${org}&select=user_id,kind,key`, 'user_id,kind,key'),
        ]);
        const memberIds = new Set(members.map((m) => m.user_id));
        const adminIds = new Set(members.filter((m) => m.tier === 'admin').map((m) => m.user_id));
        const prefs = new Map(prefsRows.map((r) => [r.user_id, r]));
        const sent = new Set(logRows.map((r) => `${r.user_id}|${r.kind}|${r.key}`));
        const availability = availRows.map((r) => normalizeRow({ id: r.id, orgId, personId: r.person_id, kind: r.kind, startDate: r.start_date, endDate: r.end_date, startTime: r.start_time, endTime: r.end_time, weekdays: r.weekdays, reason: r.reason }));

        // Email addresses come from the sign-in account (verified), never from
        // the roster's own unverified, hidden email column. Looked up only for
        // the people who might actually be emailed this run.
        const changeUsersNow = affectedUsers({ diff, people, today });
        const emails = new Map();
        const candidates = new Set(people.map((p) => p.user_id));
        adminIds.forEach((u) => candidates.add(u));
        for (const uid of candidates) {
          const p = prefs.get(uid);
          if (!memberIds.has(uid) || !p) continue;
          const wanted = (due.evening && p.evening_before) || (due.digest && p.open_digest) ||
            (changeUsersNow.has(uid) && p.call_changes) || (shortCalls.length && adminIds.has(uid) && p.manager_alerts);
          if (!wanted) continue;
          const res = await call('GET', `/auth/v1/admin/users/${encodeURIComponent(uid)}`);
          if (!res.ok) continue;
          const u = await res.json();
          if (u && u.email && u.email_confirmed_at) emails.set(uid, u.email);
        }
        const accounts = new Map();
        const admins = new Map();
        emails.forEach((email, uid) => {
          const p = prefs.get(uid);
          const acct = { email, prefs: { evening_before: !!p.evening_before, open_digest: !!p.open_digest, call_changes: !!p.call_changes, manager_alerts: !!p.manager_alerts, token: p.unsub_token } };
          accounts.set(uid, acct);
          if (adminIds.has(uid)) admins.set(uid, acct);
        });

        const base = String(supabaseUrl).replace(/\/+$/, '');
        const unsubscribeUrl = (token) => `${base}/functions/v1/send-reminders/unsubscribe/${token}`;
        const messages = [
          ...computeReminders({ nowMs, settings, shows, items, people, availability, accounts, sent, appUrl, unsubscribeUrl }),
          ...computeChanges({ nowMs, settings, diff, people, accounts, sent, appUrl, unsubscribeUrl }),
          ...computeShortStaffed({ nowMs, settings, shows, items, admins, sent, appUrl, unsubscribeUrl }),
        ];

        for (const m of messages) {
          const keys = m.keys || [m.key];
          const entryIds = m.entryIds || [];
          const claimed = [];
          const release = () => Promise.all(claimed.map((k) => call('DELETE', `/rest/v1/notification_log?user_id=eq.${encodeURIComponent(m.userId)}&org_id=eq.${org}&kind=eq.${m.kind}&key=eq.${encodeURIComponent(k)}`)));
          let ok = true;
          let raced = false;
          for (const k of keys) {
            const claim = await call('POST', '/rest/v1/notification_log', { user_id: m.userId, org_id: orgId, kind: m.kind, key: k }, { Prefer: 'return=minimal' });
            if (claim.status === 409) { raced = true; break; } // someone else sent it
            if (!claim.ok) { ok = false; break; }
            claimed.push(k);
          }
          if (raced || !ok) {
            await release();
            if (raced) summary.skipped++; else { summary.failed++; entryIds.forEach((e) => failedEntries.add(e)); }
            continue;
          }
          try {
            await sendMail({
              to: m.to, subject: m.subject, text: m.text, html: m.html,
              headers: {
                'List-Unsubscribe': `<${unsubscribeUrl(m.token)}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
              },
            });
            summary.sent++;
          } catch (e) {
            // Release the claim so the next run tries again.
            await release();
            summary.failed++;
            entryIds.forEach((id) => failedEntries.add(id));
            console.error('send failed:', e && e.message);
          }
          if (sleep) await sleep(600); // Resend allows 2 requests a second
        }
      }

      // Remember the schedule as it is now. A call whose email failed keeps its
      // old snapshot, so the next run sees the same change and tries again.
      const toWrite = [...upcoming].filter(([id, s]) => !failedEntries.has(id) && !sameSnapshot(before.get(id), s))
        .map(([id, s]) => ({ org_id: orgId, entry_id: id, data: s, updated_at: new Date(nowMs).toISOString() }));
      if (toWrite.length) {
        const res = await call('POST', '/rest/v1/call_snapshots?on_conflict=org_id,entry_id', toWrite, { Prefer: 'resolution=merge-duplicates,return=minimal' });
        if (!res.ok) throw new Error(`database ${res.status} on call_snapshots write`);
      }
      const toDrop = [...before.keys()].filter((id) => !upcoming.has(id) && !failedEntries.has(id));
      for (let i = 0; i < toDrop.length; i += 50) {
        const ids = toDrop.slice(i, i + 50).map((id) => `"${id}"`).join(',');
        const res = await call('DELETE', `/rest/v1/call_snapshots?org_id=eq.${org}&entry_id=in.(${encodeURIComponent(ids)})`);
        if (!res.ok) throw new Error(`database ${res.status} on call_snapshots delete`);
      }
    }
    return new Response(JSON.stringify(summary), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('reminders failed:', e && e.message);
    return text(500, 'Something went wrong.');
  }
}
