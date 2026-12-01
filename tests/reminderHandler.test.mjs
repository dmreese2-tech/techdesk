import assert from 'node:assert/strict';
import { handleReminders } from '../src/reminderHandler.js';

const queue = [];
const t = (name, fn) => queue.push([name, fn]);

const SECRET = 's'.repeat(40);
const ORG = '11111111-1111-1111-1111-111111111111';
const SAT_5PM = Date.UTC(2026, 11, 5, 22, 0);
const SAT_NOON = Date.UTC(2026, 11, 5, 17, 0);
const SUN_5PM = Date.UTC(2026, 11, 6, 22, 0);
const T1 = 'a'.repeat(64), T2 = 'b'.repeat(64);

function world(over = {}) {
  const w = {
    orgs: [{ id: ORG }],
    settings: [{ org_id: ORG, timezone: 'America/New_York', venues: [] }],
    members: [{ user_id: 'u1', tier: 'staff' }, { user_id: 'u2', tier: 'staff' }],
    prefs: [{ user_id: 'u1', evening_before: true, open_digest: true, call_changes: true, manager_alerts: false, unsub_token: T1 }, { user_id: 'u2', evening_before: true, open_digest: true, call_changes: true, manager_alerts: false, unsub_token: T2 }],
    people: [{ id: 'p1', kind: 'crew', name: 'Ann Lee', user_id: 'u1', assignments: [] }, { id: 'p2', kind: 'crew', name: 'Bob', user_id: 'u2', assignments: [] }],
    shows: [{ id: 's1', title: '1776' }],
    items: [{ id: 'e1', show_id: 's1', data: { date: '2026-12-06', time: '18:00', durationMinutes: 120, label: 'Tech', called: { crew: ['p1'] } } }],
    avail: [], log: [], snaps: [],
    users: { u1: { email: 'ann@x.org', email_confirmed_at: '2026-01-01' }, u2: { email: 'bob@x.org', email_confirmed_at: '2026-01-01' } },
    calls: [], secretOk: true, unsubOk: true,
    ...over,
  };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url); const method = init.method || 'GET'; w.calls.push(`${method} ${u.pathname}${u.search}`);
    const json = (b0, status = 200) => { const b = b0 === undefined ? undefined : JSON.parse(JSON.stringify(b0)); return { ok: status < 300, status, json: async () => b, text: async () => (b === undefined ? '' : JSON.stringify(b)) }; };
    const p = u.pathname;
    if (p === '/rest/v1/rpc/verify_reminder_secret') return json(JSON.parse(init.body).candidate === SECRET && w.secretOk);
    if (p === '/rest/v1/rpc/ensure_notification_prefs') return json(undefined, 204);
    if (p === '/rest/v1/rpc/unsubscribe_notifications') { w.unsubArg = JSON.parse(init.body).token; return json(w.unsubOk); }
    if (p.startsWith('/auth/v1/admin/users/')) { const x = w.users[decodeURIComponent(p.split('/').pop())]; return x ? json(x) : json({}, 404); }
    if (p === '/rest/v1/notification_log' && method === 'POST') {
      const row = JSON.parse(init.body);
      if (w.failClaim) return json({}, 500);
      if (w.log.some((r) => r.user_id === row.user_id && r.kind === row.kind && r.key === row.key)) return json({ code: '23505' }, 409);
      w.log.push(row); return json(undefined, 201);
    }
    if (p === '/rest/v1/notification_log' && method === 'DELETE') {
      const q = Object.fromEntries(u.searchParams); const k = (v) => v.replace(/^eq\./, '');
      w.log = w.log.filter((r) => !(r.user_id === k(q.user_id) && r.kind === k(q.kind) && r.key === k(q.key))); return json(undefined, 204);
    }
    if (p === '/rest/v1/call_snapshots' && method === 'POST') {
      if (w.failSnapWrite) return json({}, 500);
      JSON.parse(init.body).forEach((row) => { w.snaps = w.snaps.filter((r) => r.entry_id !== row.entry_id); w.snaps.push(row); });
      return json(undefined, 201);
    }
    if (p === '/rest/v1/call_snapshots' && method === 'DELETE') {
      const ids = u.searchParams.get('entry_id').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, ''));
      w.snaps = w.snaps.filter((r) => !ids.includes(r.entry_id)); return json(undefined, 204);
    }
    // PostgREST answers 400 for a column that does not exist, in `order` or `select`. The real
    // tables, so a helper that assumes an `id` column fails here and not on the live database.
    const COLS = {
      orgs: ['id'], org_settings: ['org_id', 'timezone', 'venues'], org_members: ['org_id', 'user_id', 'tier', 'role'],
      notification_prefs: ['user_id', 'org_id', 'evening_before', 'open_digest', 'manager_alerts', 'call_changes', 'unsub_token'],
      people: ['id', 'org_id', 'kind', 'name', 'user_id', 'assignments'], shows: ['id', 'org_id', 'title'],
      show_items: ['id', 'org_id', 'show_id', 'module', 'data'],
      person_availability: ['id', 'org_id', 'person_id', 'kind', 'start_date', 'end_date', 'start_time', 'end_time', 'weekdays', 'reason'],
      notification_log: ['user_id', 'org_id', 'kind', 'key'], call_snapshots: ['org_id', 'entry_id', 'data', 'updated_at'],
    };
    const tname = p.replace('/rest/v1/', '');
    if (COLS[tname] && method === 'GET') {
      const used = [...(u.searchParams.get('order') || '').split(','), ...(u.searchParams.get('select') || '').split(',')].filter(Boolean).map((c) => c.split('.')[0]);
      if (used.some((c) => !COLS[tname].includes(c))) return json({ message: 'column does not exist' }, 400);
    }
    const table = { '/rest/v1/orgs': 'orgs', '/rest/v1/org_settings': 'settings', '/rest/v1/org_members': 'members', '/rest/v1/notification_prefs': 'prefs', '/rest/v1/people': 'people', '/rest/v1/shows': 'shows', '/rest/v1/show_items': 'items', '/rest/v1/person_availability': 'avail', '/rest/v1/notification_log': 'log', '/rest/v1/call_snapshots': 'snaps' }[p];
    if (table) return json(w[table]);
    return json({}, 404);
  };
  w.mails = [];
  w.send = async (m) => { if (w.failSendTo && m.to === w.failSendTo) throw new Error('smtp down'); w.mails.push(m); };
  return w;
}
const run = (w, { nowMs = SAT_5PM, method = 'POST', url = 'https://x.supabase.co/functions/v1/send-reminders', secret = SECRET } = {}) =>
  handleReminders(new Request(url, { method, headers: secret ? { 'x-reminder-secret': secret } : {} }), { supabaseUrl: 'https://x.supabase.co', serviceKey: 'svc', fetchImpl: w.fetch, nowMs, appUrl: 'https://apps/techdesk/', sendMail: w.send });

t('sends the evening email to the person on tomorrow\'s call, and logs it', async () => {
  const w = world(); const r = await run(w);
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { companies: 1, sent: 1, skipped: 0, failed: 0 });
  assert.equal(w.mails.length, 1); assert.equal(w.mails[0].to, 'ann@x.org');
  assert.deepEqual(w.log, [{ user_id: 'u1', org_id: ORG, kind: 'evening', key: '2026-12-06' }]);
});
t('running again the same evening sends nothing more', async () => {
  const w = world(); await run(w); await run(w);
  assert.equal(w.mails.length, 1);
});
t('two runs racing: the second sees the claim and skips', async () => {
  const w = world();
  // The first run has claimed but the second one read the log before that.
  const realFetch = w.fetch; let armed = true;
  w.fetch = async (url, init) => { const res = await realFetch(url, init); if (armed && new URL(url).pathname === '/rest/v1/notification_log' && (init || {}).method === 'GET') { armed = false; w.log.push({ user_id: 'u1', org_id: ORG, kind: 'evening', key: '2026-12-06' }); } return res; };
  // simulate: log read returned empty, then someone else inserted before our claim
  const r = await run(w);
  assert.equal(w.mails.length, 0); assert.equal((await r.json()).skipped, 1);
});
t('a failed send releases the claim so the next run retries it', async () => {
  const w = world({ failSendTo: 'ann@x.org' });
  const first = await (await run(w)).json(); assert.equal(first.failed, 1); assert.equal(first.sent, 0); assert.equal(w.log.length, 0);
  w.failSendTo = null; const second = await (await run(w)).json(); assert.equal(second.sent, 1); assert.equal(w.mails[0].to, 'ann@x.org');
});
t('one failure does not stop the others', async () => {
  const w = world({ items: [{ id: 'e1', show_id: 's1', data: { date: '2026-12-06', time: '18:00', durationMinutes: 60, label: 'Tech', called: { crew: ['p1', 'p2'] } } }], failSendTo: 'ann@x.org' });
  const r = await (await run(w)).json(); assert.equal(r.failed, 1); assert.equal(r.sent, 1); assert.deepEqual(w.mails.map((m) => m.to), ['bob@x.org']);
});
t('a failed claim means nothing is sent', async () => {
  const w = world({ failClaim: true }); const r = await (await run(w)).json();
  assert.equal(w.mails.length, 0); assert.equal(r.failed, 1);
});
t('wrong, missing or refused secret is a bare 401 and does no work', async () => {
  for (const o of [{ secret: 'nope' }, { secret: '' }, { secret: SECRET, secretOk: false }]) {
    const w = world(o.secretOk === false ? { secretOk: false } : {}); const r = await run(w, { secret: o.secret });
    assert.equal(r.status, 401); assert.equal(await r.text(), 'Unauthorized');
    assert.equal(w.mails.length, 0); assert.equal(w.calls.filter((c) => c.includes('/orgs')).length, 0);
  }
});
t('GET and other methods are refused', async () => {
  const w = world();
  for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await run(w, { method })).status, 405);
  assert.equal(w.calls.length, 0);
});
t('midday: nothing due, so nothing is loaded for the company', async () => {
  const w = world(); const r = await run(w, { nowMs: SAT_NOON });
  assert.deepEqual(await r.json(), { companies: 1, sent: 0, skipped: 0, failed: 0 });
  assert.equal(w.calls.filter((c) => /people|auth|notification_prefs|notification_log|org_members/.test(c)).length, 0);
});
t('the company timezone decides what is due', async () => {
  const w = world({ settings: [{ org_id: ORG, timezone: 'America/Los_Angeles', venues: [] }] });
  assert.equal((await (await run(w)).json()).sent, 0);               // 2 pm in LA
  assert.equal((await (await run(w, { nowMs: Date.UTC(2026, 11, 6, 1, 0) })).json()).sent, 1); // 5 pm Sat in LA
});
t('people who switched everything off are not even looked up', async () => {
  const w = world({ prefs: [{ user_id: 'u1', evening_before: false, open_digest: false, unsub_token: T1 }, { user_id: 'u2', evening_before: true, open_digest: true, call_changes: true, manager_alerts: false, unsub_token: T2 }] });
  await run(w); assert.equal(w.mails.length, 0); assert.equal(w.calls.filter((c) => c.includes('/auth/v1/admin/users/u1')).length, 0);
});
t('an account with an unconfirmed email, or none, is skipped', async () => {
  for (const u of [{ email: 'ann@x.org', email_confirmed_at: null }, { email: null, email_confirmed_at: '2026-01-01' }]) {
    const w = world({ users: { u1: u } }); await run(w); assert.equal(w.mails.length, 0);
  }
});
t('someone who is no longer a member of the company is not emailed', async () => {
  const w = world({ members: [{ user_id: 'u2' }] }); await run(w); assert.equal(w.mails.length, 0);
});
t('the address comes from the sign-in account, not from the roster', async () => {
  const w = world({ people: [{ id: 'p1', kind: 'crew', name: 'Ann', user_id: 'u1', email: 'roster-copy@evil.org', assignments: [] }] });
  await run(w); assert.deepEqual(w.mails.map((m) => m.to), ['ann@x.org']);
});
t('mail carries one-click unsubscribe headers pointing at that person\'s own token', async () => {
  const w = world(); await run(w);
  assert.equal(w.mails[0].headers['List-Unsubscribe'], `<https://x.supabase.co/functions/v1/send-reminders/unsubscribe/${T1}>`);
  assert.equal(w.mails[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(w.mails[0].text.includes(T1)); assert.ok(!w.mails[0].text.includes(T2));
});
t('Sunday: the digest goes out, honouring availability', async () => {
  const items = [{ id: 'o', show_id: 's1', data: { date: '2026-12-09', time: '19:00', durationMinutes: 120, label: 'Work call', openSignup: true, slots: [{ id: 'k', role: 'Carpenter', needed: 2, signups: [] }] } }];
  const avail = [{ id: 'r1', person_id: 'p1', kind: 'unavailable', start_date: '2026-12-09', end_date: '2026-12-09', start_time: null, end_time: null, weekdays: null, reason: '' }];
  const w = world({ items, avail }); const r = await (await run(w, { nowMs: SUN_5PM })).json();
  assert.equal(r.sent, 1); assert.equal(w.mails[0].to, 'bob@x.org'); assert.match(w.mails[0].text, /Carpenter/);
  assert.deepEqual(w.log, [{ user_id: 'u2', org_id: ORG, kind: 'digest', key: '2026-12-06' }]);
});
t('database errors give a bare 500 and no details', async () => {
  const w = world(); const real = w.fetch; w.fetch = async (u, i) => (new URL(u).pathname === '/rest/v1/people' ? { ok: false, status: 500, json: async () => ({}), text: async () => '' } : real(u, i));
  const r = await run(w); assert.equal(r.status, 500); assert.equal(await r.text(), 'Something went wrong.');
});
t('a failing company does not leak addresses into the response', async () => {
  const w = world(); const body = await (await run(w)).text(); assert.doesNotMatch(body, /@|[a-f0-9]{64}/);
});

// ---- unsubscribe ----------------------------------------------------------
const unsubUrl = (tok) => `https://x.supabase.co/functions/v1/send-reminders/unsubscribe/${tok}`;
t('the unsubscribe page does nothing on GET (mail scanners follow links)', async () => {
  const w = world(); const r = await run(w, { method: 'GET', url: unsubUrl(T1), secret: '' });
  assert.equal(r.status, 200); assert.match(await r.text(), /<form method="post">/); assert.equal(w.unsubArg, undefined);
});
t('POST with a real token turns everything off and says so', async () => {
  const w = world(); const r = await run(w, { method: 'POST', url: unsubUrl(T1), secret: '' });
  assert.equal(r.status, 200); assert.equal(w.unsubArg, T1); assert.match(await r.text(), /Done/);
});
t('POST with an unknown token is a 404 page; a malformed one never reaches the database', async () => {
  const w = world({ unsubOk: false }); assert.equal((await run(w, { method: 'POST', url: unsubUrl(T2), secret: '' })).status, 404);
  const w2 = world(); assert.equal((await run(w2, { method: 'POST', url: unsubUrl('short'), secret: '' })).status, 404); assert.equal(w2.calls.length, 0);
});
t('unsubscribe needs no secret, but only that one route does', async () => {
  const w = world(); assert.equal((await run(w, { method: 'POST', url: unsubUrl(T1), secret: '' })).status, 200);
  assert.equal((await run(w, { method: 'POST', secret: '' })).status, 401);
});
t('unsubscribe refuses other methods', async () => {
  assert.equal((await run(world(), { method: 'PUT', url: unsubUrl(T1), secret: '' })).status, 405);
});


// ---- Phase 4: changed / cancelled calls --------------------------------------------
const snap = (o = {}) => ({ showId: 's1', showTitle: '1776', label: 'Tech', date: '2026-12-06', time: '18:00', location: '', attached: ['p1'], ...o });
const seeded = async (over) => { const w = world(over); await run(w, { nowMs: SAT_NOON }); return w; };

t('the first look at a company records the schedule and emails nobody', async () => {
  const w = world(); const r = await run(w, { nowMs: SAT_NOON });
  assert.deepEqual(await r.json(), { companies: 1, sent: 0, skipped: 0, failed: 0 });
  assert.equal(w.mails.length, 0); assert.deepEqual(w.snaps.map((x) => x.entry_id), ['e1']);
});
t('a call you are on moves: you get one email with now and was, and it is logged', async () => {
  const w = await seeded();
  w.items[0].data.time = '19:30';
  const r = await run(w, { nowMs: SAT_NOON });
  assert.deepEqual(await r.json(), { companies: 1, sent: 1, skipped: 0, failed: 0 });
  assert.deepEqual(w.mails.map((m) => m.to), ['ann@x.org']);
  assert.match(w.mails[0].subject, /^Changed: Tech, Dec 6/); assert.match(w.mails[0].text, /Now: Dec 6 · 7:30 PM/); assert.match(w.mails[0].text, /Was: Dec 6 · 6:00 PM/);
  assert.equal(w.log[0].kind, 'changed'); assert.equal(w.snaps[0].data.time, '19:30');
  assert.equal(w.mails[0].headers['List-Unsubscribe'], `<https://x.supabase.co/functions/v1/send-reminders/unsubscribe/${T1}>`);
});
t('the same change is never emailed twice', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30';
  await run(w, { nowMs: SAT_NOON }); await run(w, { nowMs: SAT_NOON });
  assert.equal(w.mails.length, 1);
});
t('two edits between runs make one email, about where it ended up', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30'; w.items[0].data.time = '20:00';
  await run(w, { nowMs: SAT_NOON });
  assert.equal(w.mails.length, 1); assert.match(w.mails[0].text, /Now: Dec 6 · 8:00 PM/);
});
t('an edit that is put back before the next run is not an email', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30'; w.items[0].data.time = '18:00';
  await run(w, { nowMs: SAT_NOON }); assert.equal(w.mails.length, 0);
});
t('a deleted call is a cancellation, to everyone who was on it, and the snapshot goes', async () => {
  const w = await seeded({ items: [{ id: 'e1', show_id: 's1', data: { date: '2026-12-06', time: '18:00', label: 'Tech', called: { crew: ['p1', 'p2'] } } }] });
  w.items = [];
  await run(w, { nowMs: SAT_NOON });
  assert.deepEqual(w.mails.map((m) => m.to).sort(), ['ann@x.org', 'bob@x.org']);
  assert.match(w.mails[0].subject, /^Cancelled: Tech, Dec 6/); assert.match(w.mails[0].text, /CANCELLED/); assert.equal(w.snaps.length, 0);
});
t('someone who was not on the call hears nothing about it', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30';
  await run(w, { nowMs: SAT_NOON }); assert.deepEqual(w.mails.map((m) => m.to), ['ann@x.org']); // not bob
});
t('switched off: no email, but the snapshot still moves on', async () => {
  const w = await seeded(); w.prefs[0].call_changes = false; w.items[0].data.time = '19:30';
  await run(w, { nowMs: SAT_NOON }); assert.equal(w.mails.length, 0); assert.equal(w.snaps[0].data.time, '19:30');
});
t('a failed send keeps the old snapshot, so the next run tries again', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30'; w.failSendTo = 'ann@x.org';
  const r = await (await run(w, { nowMs: SAT_NOON })).json(); assert.equal(r.failed, 1);
  assert.equal(w.snaps[0].data.time, '18:00'); assert.equal(w.log.length, 0);
  w.failSendTo = null; const r2 = await (await run(w, { nowMs: SAT_NOON })).json(); assert.equal(r2.sent, 1); assert.equal(w.snaps[0].data.time, '19:30');
});
t('a call that had already happened is dropped quietly', async () => {
  const w = world(); w.snaps = [{ org_id: ORG, entry_id: 'old', data: snap({ date: '2026-12-01' }) }]; w.items = [];
  await run(w, { nowMs: SAT_NOON }); assert.equal(w.mails.length, 0); assert.equal(w.snaps.length, 0);
});
t('a call moved into the past is a change, not a cancellation', async () => {
  const w = await seeded(); w.items[0].data.date = '2026-12-01';
  await run(w, { nowMs: SAT_NOON }); assert.match(w.mails[0].subject, /^Changed/);
});
t('adding someone to a call, or a roster edit, does not email the others', async () => {
  const w = await seeded(); w.items[0].data.called = { crew: ['p1', 'p2'] };
  await run(w, { nowMs: SAT_NOON }); assert.equal(w.mails.length, 0);
});
t('a mass disappearance looks like a failed read: held, nobody emailed, snapshots kept', async () => {
  const w = world(); w.items = [];
  w.snaps = Array.from({ length: 12 }, (_, i) => ({ org_id: ORG, entry_id: `x${i}`, data: snap({ date: '2026-12-10' }) }));
  const r = await (await run(w, { nowMs: SAT_NOON })).json();
  assert.equal(r.held, 1); assert.equal(w.mails.length, 0); assert.equal(w.snaps.length, 12);
});
t('a database failure writing snapshots is a 500, and nothing is lost: the claim stays', async () => {
  const w = await seeded(); w.items[0].data.time = '19:30'; w.failSnapWrite = true;
  const r = await run(w, { nowMs: SAT_NOON }); assert.equal(r.status, 500);
  w.failSnapWrite = false; await run(w, { nowMs: SAT_NOON }); assert.equal(w.mails.length, 1); // not sent twice
});

// ---- Phase 4: short-staffed alert --------------------------------------------------
const openCall = { id: 'e2', show_id: 's1', data: { date: '2026-12-07', time: '19:00', durationMinutes: 120, label: 'Run', slots: [{ id: 'k', role: 'Light Op', needed: 1, signups: [] }] } };
const adminWorld = (o = {}) => world({
  members: [{ user_id: 'u1', tier: 'staff' }, { user_id: 'u2', tier: 'staff' }, { user_id: 'u3', tier: 'admin' }],
  prefs: [{ user_id: 'u1', evening_before: true, open_digest: true, call_changes: true, manager_alerts: true, unsub_token: T1 }, { user_id: 'u3', evening_before: true, open_digest: true, call_changes: true, manager_alerts: true, unsub_token: 'c'.repeat(64) }],
  users: { u1: { email: 'ann@x.org', email_confirmed_at: 'x' }, u3: { email: 'td@x.org', email_confirmed_at: 'x' } },
  items: [openCall], ...o,
});
t('an admin with the alert on is told about a short-staffed call in the next 3 days, once an evening', async () => {
  const w = adminWorld(); await run(w); await run(w);
  const m = w.mails.filter((x) => x.to === 'td@x.org'); assert.equal(m.length, 1);
  assert.match(m[0].subject, /^Short-staffed: 1 call/); assert.match(m[0].text, /Light Op/); assert.equal(w.log.filter((l) => l.kind === 'short_staffed').length, 1);
});
t('a member who is not an admin never gets the alert, whatever their switch says', async () => {
  const w = adminWorld(); await run(w); assert.equal(w.mails.filter((x) => x.to === 'ann@x.org').length, 0);
});
t('the alert is off unless switched on, and silent when nothing is short', async () => {
  const w = adminWorld(); w.prefs[1].manager_alerts = false; await run(w); assert.equal(w.mails.filter((x) => x.to === 'td@x.org').length, 0);
  const w2 = adminWorld({ items: [{ ...openCall, data: { ...openCall.data, slots: [{ id: 'k', role: 'Light Op', needed: 1, signups: [{ personId: 'p1' }] }] } }] });
  await run(w2); assert.equal(w2.mails.filter((x) => x.to === 'td@x.org').length, 0);
});
t('a call four or more days out is not short-staffed news yet', async () => {
  const w = adminWorld({ items: [{ ...openCall, data: { ...openCall.data, date: '2026-12-09' } }] }); await run(w);
  assert.equal(w.mails.filter((x) => x.to === 'td@x.org').length, 0);
});

(async () => {
  let passed = 0;
  for (const [name, fn] of queue) { try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } }
  console.log(`${passed} reminder handler tests passed`);
})();
