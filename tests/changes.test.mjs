import assert from 'node:assert/strict';
import { snapshotEntries, diffCalls, sameSnapshot, computeChanges, computeShortStaffed, affectedUsers } from '../src/changes.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const NOW = Date.UTC(2026, 11, 5, 17, 0); // Sat 5 Dec 2026, noon New York
const settings = { timezone: 'America/New_York', venues: [{ id: 'v1', name: 'Main stage', address1: '12 Elm St', city: 'Clifton', state: 'NJ', zip: '07011' }] };
const shows = [{ id: 's1', title: '1776' }, { id: 's2', title: 'Annie' }];
const row = (id, data, show = 's1') => ({ id, show_id: show, data });
const people = [{ id: 'p1', name: 'Ann Lee', user_id: 'u1' }, { id: 'p2', name: 'Bob', user_id: 'u2' }, { id: 'p3', name: 'Cy', user_id: null }];
const acct = (o = {}) => ({ email: 'x@x.org', prefs: { call_changes: true, manager_alerts: true, token: 't'.repeat(64), ...o } });
const accounts = () => new Map([['u1', acct()], ['u2', acct({ call_changes: false })]]);
const opts = (diff, o = {}) => ({ nowMs: NOW, settings, diff, people, accounts: accounts(), sent: new Set(), appUrl: 'https://x/', unsubscribeUrl: (k) => `https://x/u/${k}`, ...o });
const call = (o = {}) => ({ date: '2026-12-08', time: '18:00', label: 'Tech', location: '', called: { crew: ['p1', 'p2'] }, ...o });

t('snapshots keep what matters and nothing else', () => {
  const m = snapshotEntries({ shows, items: [row('a', call({ location: 'Main stage', notes: 'secret' })), row('b', { label: 'no date' }), row('c', call(), 'missing')] });
  assert.deepEqual([...m.keys()], ['a']);
  assert.deepEqual(m.get('a'), { showId: 's1', showTitle: '1776', label: 'Tech', date: '2026-12-08', time: '18:00', location: 'Main stage', attached: ['p1', 'p2'] });
});
t('a blank label reads "Call"', () => {
  assert.equal(snapshotEntries({ shows, items: [row('a', call({ label: '  ' }))] }).get('a').label, 'Call');
});
t('diff: unchanged, changed (with which fields), cancelled, added', () => {
  const before = snapshotEntries({ shows, items: [row('same', call()), row('moved', call()), row('gone', call())] });
  const now = snapshotEntries({ shows, items: [row('same', call()), row('moved', call({ time: '19:00', location: 'Main stage' })), row('new', call())] });
  const d = diffCalls(before, now);
  assert.deepEqual(d.changed.map((c) => [c.id, c.fields]), [['moved', ['time', 'location']]]);
  assert.deepEqual(d.cancelled.map((c) => c.id), ['gone']); assert.deepEqual(d.added.map((c) => c.id), ['new']);
});
t('sameSnapshot ignores key order (jsonb reorders keys)', () => {
  const a = { showId: 's1', showTitle: '1776', label: 'Tech', date: 'd', time: 't', location: '', attached: ['p1'] };
  assert.ok(sameSnapshot(a, { attached: ['p1'], location: '', time: 't', date: 'd', label: 'Tech', showTitle: '1776', showId: 's1' }));
  assert.ok(!sameSnapshot(a, undefined)); assert.ok(!sameSnapshot(a, { ...a, time: 'x' }));
});
t('one email per person, listing every call of theirs that changed, with the place', () => {
  const before = snapshotEntries({ shows, items: [row('a', call()), row('b', call({ date: '2026-12-09' }), 's2')] });
  const now = snapshotEntries({ shows, items: [row('a', call({ location: 'Main stage' })), row('b', call({ date: '2026-12-10' }), 's2')] });
  const out = computeChanges(opts(diffCalls(before, now)));
  assert.equal(out.length, 1); assert.equal(out[0].to, 'x@x.org'); // bob has it switched off
  assert.equal(out[0].subject, '2 of your calls changed'); assert.deepEqual(out[0].entryIds, ['a', 'b']);
  assert.match(out[0].text, /Now: Dec 8 · 6:00 PM · Main stage/); assert.match(out[0].text, /Hi Ann,/);
});
t('people without an account, and people not on the call, are never emailed', () => {
  const before = snapshotEntries({ shows, items: [row('a', call({ called: { crew: ['p3'] } }))] });
  const now = snapshotEntries({ shows, items: [row('a', call({ called: { crew: ['p3'] }, time: '19:00' }))] });
  assert.deepEqual(computeChanges(opts(diffCalls(before, now))), []);
});
t('someone taken off the call in the same edit is not emailed about it', () => {
  const before = snapshotEntries({ shows, items: [row('a', call())] });
  const now = snapshotEntries({ shows, items: [row('a', call({ time: '19:00', called: { crew: ['p2'] } }))] });
  assert.deepEqual(computeChanges(opts(diffCalls(before, now), { accounts: new Map([['u1', acct()], ['u2', acct()]]) })).map((m) => m.userId), ['u2']);
});
t('already-sent keys are skipped', () => {
  const before = snapshotEntries({ shows, items: [row('a', call())] });
  const now = snapshotEntries({ shows, items: [row('a', call({ time: '19:00' }))] });
  const first = computeChanges(opts(diffCalls(before, now)));
  const again = computeChanges(opts(diffCalls(before, now), { sent: new Set(first[0].keys.map((k) => `u1|changed|${k}`)) }));
  assert.deepEqual(again, []);
});
t('calls already in the past are not worth an email', () => {
  const before = snapshotEntries({ shows, items: [row('a', call({ date: '2026-12-01' }))] });
  const d = diffCalls(before, new Map());
  assert.deepEqual(computeChanges(opts(d)), []); assert.equal(affectedUsers({ diff: d, people, today: '2026-12-05' }).size, 0);
});
t('html escapes names that came from people', () => {
  const before = snapshotEntries({ shows, items: [row('a', call({ label: '<b>x</b>' }))] });
  const [m] = computeChanges(opts(diffCalls(before, new Map())));
  assert.ok(!m.html.includes('<b>x</b>')); assert.match(m.html, /&lt;b&gt;x&lt;\/b&gt;/);
});
t('short-staffed only inside the 5 to 9 pm window', () => {
  const items = [row('a', { date: '2026-12-06', time: '18:00', durationMinutes: 120, label: 'Run', slots: [{ id: 'k', role: 'Deck', needed: 2, signups: [] }] })];
  const admins = new Map([['u9', acct()]]);
  const o = (nowMs) => ({ nowMs, settings, shows, items, admins, sent: new Set(), appUrl: 'https://x/', unsubscribeUrl: (k) => k });
  assert.equal(computeShortStaffed(o(NOW)).length, 0);
  assert.equal(computeShortStaffed(o(Date.UTC(2026, 11, 5, 22, 0))).length, 1);
});
console.log(`${passed} changes tests passed`);
