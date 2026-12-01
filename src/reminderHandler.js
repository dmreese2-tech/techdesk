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

const TOKEN = /^[0-9a-f]{64}$/;
const PAGE = 1000;

const text = (status, body, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const page = (status, body) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tech Desk</title><body style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;color:#111">${body}</body>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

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
  const getAll = async (p) => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const part = await get(`${p}&order=id&limit=${PAGE}&offset=${offset}`);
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
      return page(200, `<h1 style="font-size:20px">Stop Tech Desk reminder emails?</h1><p>You will stop getting the evening-before and open-position emails. You can turn them back on any time on the Me tab in Tech Desk.</p><form method="post"><button style="font-size:16px;padding:10px 16px">Stop all reminder emails</button></form>`);
    }
    if (req.method === 'POST') {
      try {
        const ok = TOKEN.test(token) && (await rpc('unsubscribe_notifications', { token }));
        return ok ? page(200, '<h1 style="font-size:20px">Done</h1><p>You will not get any more reminder emails. You can turn them back on any time on the Me tab in Tech Desk.</p>') : page(404, '<p>This link is not valid.</p>');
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

      // Cheap exit: most runs, in most companies, have nothing due.
      const due = dueNow(settings.timezone, nowMs);
      if (!due.evening && !due.digest) continue;

      await rpc('ensure_notification_prefs', { check_org_id: orgId });
      const [members, prefsRows, people, shows, items, availRows, logRows] = await Promise.all([
        getAll(`org_members?org_id=eq.${org}&select=user_id`),
        getAll(`notification_prefs?org_id=eq.${org}&select=user_id,evening_before,open_digest,unsub_token`),
        getAll(`people?org_id=eq.${org}&user_id=not.is.null&select=id,kind,name,user_id,assignments`),
        getAll(`shows?org_id=eq.${org}&select=id,title`),
        getAll(`show_items?org_id=eq.${org}&module=eq.schedule&select=id,show_id,data`),
        getAll(`person_availability?org_id=eq.${org}&select=id,person_id,kind,start_date,end_date,start_time,end_time,weekdays,reason`),
        getAll(`notification_log?org_id=eq.${org}&select=user_id,kind,key`),
      ]);
      const memberIds = new Set(members.map((m) => m.user_id));
      const prefs = new Map(prefsRows.map((r) => [r.user_id, r]));
      const sent = new Set(logRows.map((r) => `${r.user_id}|${r.kind}|${r.key}`));
      const availability = availRows.map((r) => normalizeRow({ id: r.id, orgId, personId: r.person_id, kind: r.kind, startDate: r.start_date, endDate: r.end_date, startTime: r.start_time, endTime: r.end_time, weekdays: r.weekdays, reason: r.reason }));

      // Email addresses come from the sign-in account (verified), never from
      // the roster's own unverified, hidden email column. Looked up only for
      // the people who might actually be emailed this run.
      const emails = new Map();
      const candidates = [...new Set(people.map((p) => p.user_id))].filter((u) => memberIds.has(u) && prefs.has(u));
      for (const uid of candidates) {
        const p = prefs.get(uid);
        if (!p.evening_before && !p.open_digest) continue;
        const res = await call('GET', `/auth/v1/admin/users/${encodeURIComponent(uid)}`);
        if (!res.ok) continue;
        const u = await res.json();
        if (u && u.email && u.email_confirmed_at) emails.set(uid, u.email);
      }
      const accounts = new Map();
      emails.forEach((email, uid) => {
        const p = prefs.get(uid);
        accounts.set(uid, { email, prefs: { evening_before: !!p.evening_before, open_digest: !!p.open_digest, token: p.unsub_token } });
      });

      const base = String(supabaseUrl).replace(/\/+$/, '');
      const messages = computeReminders({
        nowMs, settings, shows, items, people, availability, accounts, sent, appUrl,
        unsubscribeUrl: (token) => `${base}/functions/v1/send-reminders/unsubscribe/${token}`,
      });

      for (const m of messages) {
        const claim = await call('POST', '/rest/v1/notification_log', { user_id: m.userId, org_id: orgId, kind: m.kind, key: m.key }, { Prefer: 'return=minimal' });
        if (claim.status === 409) { summary.skipped++; continue; } // someone else sent it
        if (!claim.ok) { summary.failed++; continue; }
        try {
          await sendMail({
            to: m.to, subject: m.subject, text: m.text, html: m.html,
            headers: {
              'List-Unsubscribe': `<${base}/functions/v1/send-reminders/unsubscribe/${m.token}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          });
          summary.sent++;
        } catch (e) {
          // Release the claim so the next run tries again.
          await call('DELETE', `/rest/v1/notification_log?user_id=eq.${encodeURIComponent(m.userId)}&org_id=eq.${org}&kind=eq.${m.kind}&key=eq.${encodeURIComponent(m.key)}`);
          summary.failed++;
          console.error('send failed:', e && e.message);
        }
        if (sleep) await sleep(600); // Resend allows 2 requests a second
      }
    }
    return new Response(JSON.stringify(summary), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('reminders failed:', e && e.message);
    return text(500, 'Something went wrong.');
  }
}
