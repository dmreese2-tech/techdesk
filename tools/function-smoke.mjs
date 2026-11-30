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
