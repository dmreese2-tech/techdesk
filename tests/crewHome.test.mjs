import assert from 'node:assert/strict';
import { crewBuckets, openRolesFor, whenLabel, isCrewOnly } from '../src/crewHome.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const slot = (o) => ({ id: 's1', role: 'Light Op', personType: 'crew', needed: 1, signups: [], ...o });
const entry = (o) => ({ id: 'e1', date: '2026-12-05', time: '18:00', durationMinutes: 240, called: {}, openSignup: true, slots: [slot()], ...o });
const show = (id, schedule) => ({ id, title: 'Show ' + id, schedule });
const me = new Set(['p1']);
const TODAY = '2026-12-01';
const run = (shows, personIds = me) => crewBuckets({ shows, personIds, todayStr: TODAY });

t('called entry lands in mine, marked called', () => {
  const r = run([show('a', [entry({ openSignup: false, slots: [], called: { crew: ['p1'] } })])]);
  assert.equal(r.mine.length, 1); assert.equal(r.mine[0].via, 'called'); assert.equal(r.open.length, 0);
});
t('signed-up entry lands in mine, marked signed-up', () => {
  const r = run([show('a', [entry({ slots: [slot({ signups: [{ id: 'x', personId: 'p1', from: '', to: '' }] })] })])]);
  assert.equal(r.mine.length, 1); assert.equal(r.mine[0].via, 'signed-up'); assert.equal(r.open.length, 0);
});
t('open entry with a short slot is listed with its roles', () => {
  const r = run([show('a', [entry({ slots: [slot(), slot({ id: 's2', role: 'Deck' })] })])]);
  assert.deepEqual(r.open[0].roles, ['Light Op', 'Deck']);
});
t('fully covered slot is not open; other short slot still is', () => {
  const full = slot({ signups: [{ id: 'x', personId: 'p9', from: '', to: '' }] });
  const r = run([show('a', [entry({ slots: [full, slot({ id: 's2', role: 'Deck' })] })])]);
  assert.deepEqual(r.open[0].roles, ['Deck']);
  const r2 = run([show('a', [entry({ slots: [full] })])]);
  assert.equal(r2.open.length, 0);
});
t('partly covered slot (only half the call filled) still counts as open', () => {
  const half = slot({ signups: [{ id: 'x', personId: 'p9', from: '18:00', to: '20:00' }] });
  assert.deepEqual(openRolesFor(normalizeLike(entry({ slots: [half] }))), ['Light Op']);
});
t('openSignup false hides it even if short', () => {
  assert.equal(run([show('a', [entry({ openSignup: false })])]).open.length, 0);
});
t('past and undated entries are dropped; today is kept', () => {
  const r = run([show('a', [entry({ id: 'p', date: '2026-11-30' }), entry({ id: 'n', date: '' }), entry({ id: 't', date: TODAY })])]);
  assert.deepEqual(r.open.map((x) => x.entry.id), ['t']);
});
t('merges shows and sorts by date then time', () => {
  const r = run([
    show('a', [entry({ id: 'a2', date: '2026-12-06', time: '09:00' }), entry({ id: 'a1', date: '2026-12-05', time: '19:00' })]),
    show('b', [entry({ id: 'b1', date: '2026-12-05', time: '08:00' })]),
  ]);
  assert.deepEqual(r.open.map((x) => x.entry.id), ['b1', 'a1', 'a2']);
});
t('next is the earliest of mine', () => {
  const r = run([show('a', [entry({ id: 'l', date: '2026-12-09', openSignup: false, slots: [], called: { crew: ['p1'] } }), entry({ id: 'e', date: '2026-12-03', openSignup: false, slots: [], called: { crew: ['p1'] } })])]);
  assert.equal(r.next.entry.id, 'e');
});
t('someone called for an entry is not also offered it as open', () => {
  const r = run([show('a', [entry({ called: { crew: ['p1'] } })])]);
  assert.equal(r.mine.length, 1); assert.equal(r.open.length, 0);
});
t('unlinked account (no person ids) sees open calls but no mine', () => {
  const r = run([show('a', [entry()])], new Set());
  assert.equal(r.mine.length, 0); assert.equal(r.open.length, 1); assert.equal(r.next, null);
});
t('legacy attendance key is honoured via normalizeEntry', () => {
  const r = run([show('a', [{ id: 'old', date: '2026-12-05', time: '18:00', durationMinutes: 60, attendance: { crew: ['p1'] }, slots: [] }])]);
  assert.equal(r.mine.length, 1);
});
t('empty / missing input is safe', () => {
  assert.deepEqual(run([]).mine, []); assert.equal(crewBuckets({ shows: null, personIds: me, todayStr: TODAY }).open.length, 0);
});
t('slot with no role gets a readable label', () => {
  assert.deepEqual(openRolesFor(normalizeLike(entry({ slots: [slot({ role: '  ' })] }))), ['Open position']);
});
t('whenLabel', () => {
  assert.equal(whenLabel('2026-12-01', TODAY), 'Today');
  assert.equal(whenLabel('2026-12-02', TODAY), 'Tomorrow');
  assert.equal(whenLabel('2026-12-04', TODAY), 'In 3 days');
  assert.equal(whenLabel('2026-12-07', TODAY), 'In 6 days');
  assert.equal(whenLabel('2026-12-08', TODAY), '');
  assert.equal(whenLabel('2026-11-30', TODAY), '');
  assert.equal(whenLabel('2027-01-01', '2026-12-31'), 'Tomorrow');
  assert.equal(whenLabel('', TODAY), '');
});
t('isCrewOnly: only when we know there are no grants', () => {
  const none = { byShow: { a: new Set(), b: new Set() }, inventoryCategories: new Set() };
  assert.equal(isCrewOnly({ isAdmin: false, canWrite: none, canManageRoster: false }), true);
  assert.equal(isCrewOnly({ isAdmin: null, canWrite: none, canManageRoster: false }), false);   // unknown
  assert.equal(isCrewOnly({ isAdmin: true, canWrite: none, canManageRoster: false }), false);
  assert.equal(isCrewOnly({ isAdmin: false, canWrite: null, canManageRoster: false }), false);   // unknown
  assert.equal(isCrewOnly({ isAdmin: false, canWrite: { byShow: { a: new Set(['schedule']) }, inventoryCategories: new Set() }, canManageRoster: false }), false);
  assert.equal(isCrewOnly({ isAdmin: false, canWrite: { byShow: {}, inventoryCategories: new Set(['audio']) }, canManageRoster: false }), false);
  assert.equal(isCrewOnly({ isAdmin: false, canWrite: none, canManageRoster: true }), false);
});

function normalizeLike(e) { return { ...e }; }


// ---- offline copy ----------------------------------------------------------
import { rolesFor, snapshotFromBuckets, parseSnapshot, upcomingFromSnapshot, savedAgo } from '../src/crewHome.js';
{
  const me2 = new Set(['p1']);
  const e = (o) => ({ id: 'e', date: '2026-12-05', time: '18:00', durationMinutes: 120, breaks: [{ durationMinutes: 30 }], label: 'Load in', location: 'Main stage', called: {}, slots: [], ...o });
  const got = (o) => snapshotFromBuckets({ mine: [{ show: { title: '1776' }, entry: e(o), via: 'called' }], personName: 'Ann', userId: 'u1', orgId: 'o1', nowIso: '2026-12-01T12:00:00Z', personIds: me2 });

  t('rolesFor lists only my positions, de-duplicated', () => {
    const en = e({ slots: [{ role: 'Deck', signups: [{ personId: 'p1' }] }, { role: 'Deck', signups: [{ personId: 'p1' }] }, { role: 'Sound', signups: [{ personId: 'p9' }] }, { role: '', signups: [{ personId: 'p1' }] }] });
    assert.deepEqual(rolesFor(en, me2), ['Deck']);
  });
  t('snapshot carries minimal fields and an end time that includes breaks', () => {
    const s = got({});
    assert.equal(s.calls[0].endTime, '20:30'); assert.equal(s.calls[0].location, 'Main stage');
    assert.deepEqual(Object.keys(s.calls[0]).sort(), ['date', 'endTime', 'label', 'location', 'roles', 'showTitle', 'time', 'via']);
  });
  t('no start time means no end time', () => assert.equal(got({ time: '' }).calls[0].endTime, ''));
  t('zero-length call has no end time', () => assert.equal(got({ durationMinutes: 0, breaks: [] }).calls[0].endTime, ''));
  t('parse round-trips', () => assert.deepEqual(parseSnapshot(JSON.stringify(got({}))).calls.length, 1));
  t('parse rejects junk, other versions and missing fields', () => {
    for (const bad of [null, '', 'nope', '{}', JSON.stringify({ v: 2, calls: [], savedAt: 'x' }), JSON.stringify({ v: 1, savedAt: 'x' }), JSON.stringify({ v: 1, calls: [] })]) assert.equal(parseSnapshot(bad), null);
  });
  t('parse drops malformed calls but keeps good ones', () => {
    const s = parseSnapshot(JSON.stringify({ v: 1, savedAt: 'x', calls: [{ date: '2026-12-05' }, { date: 'soon' }, null, { date: 5 }] }));
    assert.equal(s.calls.length, 1);
  });
  t('upcoming is judged against today, sorted', () => {
    const snap = { calls: [{ date: '2026-12-09', time: '09:00' }, { date: '2026-11-20', time: '09:00' }, { date: '2026-12-02', time: '20:00' }, { date: '2026-12-02', time: '08:00' }] };
    assert.deepEqual(upcomingFromSnapshot(snap, '2026-12-01').map((c) => c.date + c.time), ['2026-12-0208:00', '2026-12-0220:00', '2026-12-0909:00']);
    assert.deepEqual(upcomingFromSnapshot(null, '2026-12-01'), []);
    // a call dated today is still upcoming; yesterday is not
    assert.deepEqual(upcomingFromSnapshot({ calls: [{ date: '2026-12-01', time: '09:00' }, { date: '2026-11-30', time: '09:00' }] }, '2026-12-01').length, 1);
  });
  t('savedAgo', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    assert.equal(savedAgo('2026-12-01T12:00:00Z', now), 'just now');
    assert.equal(savedAgo('2026-12-01T11:59:00Z', now), '1 minute ago');
    assert.equal(savedAgo('2026-12-01T11:00:00Z', now), '1 hour ago');
    assert.equal(savedAgo('2026-11-29T12:00:00Z', now), '2 days ago');
    assert.equal(savedAgo('2026-12-01T10:30:00Z', now), '1 hour ago');   // 90 min is one hour, not two
    assert.equal(savedAgo('2026-11-30T00:00:00Z', now), '1 day ago');
    assert.equal(savedAgo('garbage', now), 'at an unknown time');
    assert.equal(savedAgo('2026-12-01T13:00:00Z', now), 'just now');
  });
}

import { shouldNudgeInstall } from '../src/crewHome.js';
t('install nudge: only on a phone, not installed, not dismissed, with a way to install', () => {
  const ok = { standalone: false, narrow: true, dismissed: false, canPrompt: true, ios: false };
  assert.equal(shouldNudgeInstall(ok), true);
  assert.equal(shouldNudgeInstall({ ...ok, canPrompt: false, ios: true }), true);
  assert.equal(shouldNudgeInstall({ ...ok, standalone: true }), false);
  assert.equal(shouldNudgeInstall({ ...ok, narrow: false }), false);
  assert.equal(shouldNudgeInstall({ ...ok, dismissed: true }), false);
  assert.equal(shouldNudgeInstall({ ...ok, canPrompt: false, ios: false }), false);
});
console.log(`${passed} crew home tests passed`);
