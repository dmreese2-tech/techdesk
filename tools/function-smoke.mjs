// Runs the BUNDLED calendar function (the file that actually gets deployed)
// under a stand-in for Deno and a fake database, so what is tested is the
// artifact and not the source it came from. Run: node tools/function-smoke.mjs
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'fn-'));
const file = join(dir, 'bundle.mjs');
const src = readFileSync('supabase/functions/calendar/bundle.ts', 'utf8');
assert.ok(!/^\s*import\s/m.test(src), 'bundle must have no imports');
writeFileSync(file, src);

let handler;
globalThis.Deno = { serve: (h) => { handler = h; }, env: { get: (k) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'SERVICE' })[k] } };
const T = 'a'.repeat(64);
const tables = {
  calendar_feeds: [{ token: T, user_id: 'u1', org_id: 'o' }],
  org_members: [{ org_id: 'o', user_id: 'u1' }],
  people: [{ id: 'p1', org_id: 'o', user_id: 'u1', kind: 'crew', name: 'Ann', assignments: [] }],
  shows: [{ id: 's1', org_id: 'o', title: '1776' }],
  show_items: [{ id: 'e1', org_id: 'o', show_id: 's1', module: 'schedule', data: { date: '2099-12-07', time: '18:00', label: 'Load in', called: { crew: ['p1'] } } }],
  org_settings: [{ org_id: 'o', timezone: 'America/New_York', venues: [] }],
};
globalThis.fetch = async (url) => {
  const u = new URL(url); const table = u.pathname.split('/').pop();
  let rows = tables[table] || [];
  for (const [k, v] of u.searchParams) if (v.startsWith('eq.')) rows = rows.filter((r) => String(r[k]) === v.slice(3));
  return new Response(JSON.stringify(rows), { status: 200 });
};
await import(file);
assert.equal(typeof handler, 'function', 'bundle must call Deno.serve');
const ok = await handler(new Request(`https://x.supabase.co/functions/v1/calendar/${T}.ics`));
const body = await ok.text();
assert.equal(ok.status, 200);
assert.match(body, /UID:s1-e1@techdesk.upstage.systems/);
assert.match(body, /DTSTART:20991207T230000Z/);
assert.equal((await handler(new Request(`https://x.supabase.co/functions/v1/calendar/${'b'.repeat(64)}.ics`))).status, 404);
console.log('bundled function OK');

// ---- send-reminders: the deployed bundle, against a fake database and a fake Resend ----
{
  const src2 = readFileSync('supabase/functions/send-reminders/bundle.ts', 'utf8');
  assert.ok(!/^\s*import\s/m.test(src2), 'send-reminders bundle must have no imports');
  const file2 = join(dir, 'reminders.mjs');
  writeFileSync(file2, src2);
  const SECRET = 's'.repeat(40);
  const U1 = 'a'.repeat(64);
  const resend = [];
  let handler2;
  globalThis.Deno = { serve: (h) => { handler2 = h; }, env: { get: (k) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'SERVICE', RESEND_API_KEY: 're_test_key' })[k] } };
  const log = [];
  // 6 Dec 2026, 5 pm New York: the evening before 7 Dec.
  const realNow = Date.now; Date.now = () => Date.UTC(2026, 11, 6, 22, 0);
  const tables2 = {
    orgs: [{ id: 'o' }], org_settings: [{ org_id: 'o', timezone: 'America/New_York', venues: [] }],
    org_members: [{ org_id: 'o', user_id: 'u1' }],
    notification_prefs: [{ org_id: 'o', user_id: 'u1', evening_before: true, open_digest: true, unsub_token: U1 }],
    people: [{ id: 'p1', org_id: 'o', user_id: 'u1', kind: 'crew', name: 'Ann', assignments: [] }],
    shows: [{ id: 's1', org_id: 'o', title: '1776' }],
    show_items: [{ id: 'e1', org_id: 'o', show_id: 's1', module: 'schedule', data: { date: '2026-12-07', time: '18:00', durationMinutes: 60, label: 'Load in', called: { crew: ['p1'] } } }],
    person_availability: [], notification_log: log,
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'api.resend.com') { resend.push({ auth: init.headers.Authorization, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); }
    if (u.pathname === '/rest/v1/rpc/verify_reminder_secret') return new Response(JSON.stringify(JSON.parse(init.body).candidate === SECRET), { status: 200 });
    if (u.pathname === '/rest/v1/rpc/ensure_notification_prefs') return new Response(null, { status: 204 });
    if (u.pathname.startsWith('/auth/v1/admin/users/')) return new Response(JSON.stringify({ email: 'ann@x.org', email_confirmed_at: '2026-01-01' }), { status: 200 });
    if (u.pathname === '/rest/v1/notification_log' && init.method === 'POST') { log.push(JSON.parse(init.body)); return new Response('', { status: 201 }); }
    const rows = tables2[u.pathname.split('/').pop()] || [];
    return new Response(JSON.stringify(rows), { status: 200 });
  };
  await import(file2);
  assert.equal(typeof handler2, 'function', 'send-reminders bundle must call Deno.serve');
  const url = 'https://x.supabase.co/functions/v1/send-reminders';
  assert.equal((await handler2(new Request(url, { method: 'POST' }))).status, 401);
  assert.equal(resend.length, 0);
  const res = await handler2(new Request(url, { method: 'POST', headers: { 'x-reminder-secret': SECRET } }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { companies: 1, sent: 1, skipped: 0, failed: 0 });
  assert.equal(resend.length, 1);
  assert.equal(resend[0].auth, 'Bearer re_test_key');
  assert.equal(resend[0].body.from, 'Tech Desk <techdesk@upstage.systems>');
  assert.deepEqual(resend[0].body.to, ['ann@x.org']);
  assert.match(resend[0].body.subject, /Tomorrow: Load in at 6:00 PM/);
  assert.match(resend[0].body.headers['List-Unsubscribe'], new RegExp(`/send-reminders/unsubscribe/${U1}>$`));
  Date.now = realNow;
  console.log('bundled send-reminders OK');
}
