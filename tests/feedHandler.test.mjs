import assert from 'node:assert/strict';
import { handleCalendar } from '../src/feedHandler.js';

let passed = 0;
const tests = [];
const t = (name, fn) => { tests.push([name, fn]); };

const TOKEN_A = 'a'.repeat(64);
const TOKEN_B = 'b'.repeat(64);
const ORG = 'org-1';
const NOW = Date.UTC(2026, 11, 5, 15, 0);

// A tiny stand-in for PostgREST: tables of rows, `col=eq.value` filters, select, order, limit/offset.
function fakeDb(tables, { failTable } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    calls.push({ table, url, headers: init.headers });
    if (table === failTable) return new Response('boom', { status: 500 });
    let rows = (tables[table] || []).slice();
    for (const [k, v] of u.searchParams) {
      if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
      assert.ok(v.startsWith('eq.'), `unexpected filter ${k}=${v}`);
      rows = rows.filter((r) => String(r[k]) === decodeURIComponent(v.slice(3)));
    }
    const off = Number(u.searchParams.get('offset') || 0);
    const lim = Number(u.searchParams.get('limit') || 1e9);
    return new Response(JSON.stringify(rows.slice(off, off + lim)), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

const baseTables = () => ({
  calendar_feeds: [{ token: TOKEN_A, user_id: 'u1', org_id: ORG }, { token: TOKEN_B, user_id: 'u2', org_id: ORG }],
  org_members: [{ org_id: ORG, user_id: 'u1' }, { org_id: ORG, user_id: 'u2' }],
  people: [{ id: 'p1', org_id: ORG, user_id: 'u1', kind: 'crew', name: 'Ann', assignments: [] }, { id: 'p2', org_id: ORG, user_id: 'u2', kind: 'crew', name: 'Bo', assignments: [] }],
  shows: [{ id: 's1', org_id: ORG, title: '1776' }],
  show_items: [
    { id: 'e1', org_id: ORG, show_id: 's1', module: 'schedule', data: { date: '2026-12-07', time: '18:00', label: 'Load in', called: { crew: ['p1'] } } },
    { id: 'e2', org_id: ORG, show_id: 's1', module: 'schedule', data: { date: '2026-12-08', time: '18:00', label: 'Bo only', called: { crew: ['p2'] } } },
    { id: 'x1', org_id: ORG, show_id: 's1', module: 'props', data: { name: 'not a call' } },
  ],
  org_settings: [{ org_id: ORG, timezone: 'America/New_York', venues: [] }],
});

const call = (path, tables = baseTables(), opts = {}, method = 'GET') => {
  const db = fakeDb(tables, opts);
  return handleCalendar(new Request(`https://x.supabase.co/functions/v1/calendar/${path}`, { method }), {
    supabaseUrl: 'https://x.supabase.co', serviceKey: 'SERVICE', fetchImpl: db.fetchImpl, nowMs: NOW, appUrl: 'https://app/',
  }).then((res) => ({ res, db }));
};

t('a valid token returns that person\'s calendar and no one else\'s', async () => {
  const { res } = await call(`${TOKEN_A}.ics`);
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/calendar/);
  assert.match(body, /UID:s1-e1@/); assert.doesNotMatch(body, /UID:s1-e2@/);
  const bo = await (await call(`${TOKEN_B}.ics`)).res.text();
  assert.match(bo, /UID:s1-e2@/); assert.doesNotMatch(bo, /UID:s1-e1@/);
});
t('only schedule rows are read as calls', async () => {
  const { db } = await call(`${TOKEN_A}.ics`);
  const items = db.calls.filter((c) => c.table === 'show_items');
  assert.ok(items.length >= 1); items.forEach((c) => assert.match(c.url, /module=eq\.schedule/));
});
t('the .ics suffix is optional', async () => assert.equal((await call(TOKEN_A)).res.status, 200));
t('the response is private and uncacheable', async () => {
  const { res } = await call(`${TOKEN_A}.ics`);
  assert.match(res.headers.get('cache-control'), /private/); assert.match(res.headers.get('cache-control'), /no-store/);
});
t('malformed tokens get 404 without touching the database', async () => {
  for (const bad of ['', 'short.ics', 'A'.repeat(64) + '.ics', 'g'.repeat(64) + '.ics', 'a'.repeat(65) + '.ics', '..%2f..']) {
    const { res, db } = await call(bad);
    assert.equal(res.status, 404, bad); assert.equal(db.calls.length, 0, bad);
  }
});
t('an unknown token gets a bare 404', async () => {
  const { res } = await call('c'.repeat(64) + '.ics');
  assert.equal(res.status, 404); assert.equal(await res.text(), 'Not found');
});
t('a replaced (reset) token no longer works, the new one does', async () => {
  const tables = baseTables(); tables.calendar_feeds[0].token = 'd'.repeat(64);
  assert.equal((await call(`${TOKEN_A}.ics`, tables)).res.status, 404);
  assert.equal((await call(`${'d'.repeat(64)}.ics`, tables)).res.status, 200);
});
t('someone removed from the company gets 404 even with a valid token', async () => {
  const tables = baseTables(); tables.org_members = tables.org_members.filter((m) => m.user_id !== 'u1');
  const { res } = await call(`${TOKEN_A}.ics`, tables);
  assert.equal(res.status, 404); assert.equal(await res.text(), 'Not found');
});
t('membership in a DIFFERENT company does not keep the link alive', async () => {
  const tables = baseTables(); tables.org_members = [{ org_id: 'other', user_id: 'u1' }, { org_id: ORG, user_id: 'u2' }];
  assert.equal((await call(`${TOKEN_A}.ics`, tables)).res.status, 404);
});
t('a company other than the token\'s is never read', async () => {
  const tables = baseTables();
  tables.shows.push({ id: 'sx', org_id: 'other', title: 'Secret' });
  tables.show_items.push({ id: 'ex', org_id: 'other', show_id: 'sx', module: 'schedule', data: { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } } });
  assert.doesNotMatch(await (await call(`${TOKEN_A}.ics`, tables)).res.text(), /Secret|UID:sx-ex/);
});
t('an account with no roster link gets an empty, valid calendar', async () => {
  const tables = baseTables(); tables.people = [];
  const { res } = await call(`${TOKEN_A}.ics`, tables);
  assert.equal(res.status, 200); assert.match(await res.text(), /END:VCALENDAR/);
});
t('the company timezone is used', async () => {
  const tables = baseTables(); tables.org_settings = [{ org_id: ORG, timezone: 'America/Los_Angeles', venues: [] }];
  assert.match(await (await call(`${TOKEN_A}.ics`, tables)).res.text(), /DTSTART:20261208T020000Z/);
});
t('a company with no settings row still works (New York)', async () => {
  const tables = baseTables(); tables.org_settings = [];
  assert.match(await (await call(`${TOKEN_A}.ics`, tables)).res.text(), /DTSTART:20261207T230000Z/);
});
t('more than 1000 schedule rows are all read (paging)', async () => {
  const tables = baseTables();
  for (let i = 0; i < 1500; i++) tables.show_items.push({ id: `n${String(i).padStart(4, '0')}`, org_id: ORG, show_id: 's1', module: 'schedule', data: { date: '2027-01-01', time: '10:00', label: 'x', called: { crew: ['p1'] } } });
  const body = await (await call(`${TOKEN_A}.ics`, tables)).res.text();
  assert.equal((body.match(/BEGIN:VEVENT/g) || []).length, 1501);
});
t('the service key goes to the database and never into the response', async () => {
  const { res, db } = await call(`${TOKEN_A}.ics`);
  assert.ok(db.calls.every((c) => c.headers.apikey === 'SERVICE' && c.headers.Authorization === 'Bearer SERVICE'));
  const body = await res.text(); assert.doesNotMatch(body, /SERVICE/);
  for (const h of res.headers.values()) assert.doesNotMatch(h, /SERVICE/);
});
t('only GET and HEAD are allowed; HEAD has no body', async () => {
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) { const { res, db } = await call(`${TOKEN_A}.ics`, baseTables(), {}, m); assert.equal(res.status, 405, m); assert.equal(db.calls.length, 0); }
  const head = await call(`${TOKEN_A}.ics`, baseTables(), {}, 'HEAD');
  assert.equal(head.res.status, 200); assert.equal(await head.res.text(), '');
});
t('a database failure is a generic 500 that does not leak the token or the error', async () => {
  const errors = []; const orig = console.error; console.error = (...a) => errors.push(a.join(' '));
  try {
    const { res } = await call(`${TOKEN_A}.ics`, baseTables(), { failTable: 'shows' });
    assert.equal(res.status, 500); const body = await res.text();
    assert.doesNotMatch(body, /boom|shows|database/); assert.doesNotMatch(body, new RegExp(TOKEN_A));
    assert.ok(errors.length >= 1); errors.forEach((e) => assert.doesNotMatch(e, new RegExp(TOKEN_A)));
  } finally { console.error = orig; }
});
(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; }
  }
  console.log(`${passed} feed handler tests passed`);
})();
