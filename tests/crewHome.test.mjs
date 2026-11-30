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
console.log(`${passed} crew home tests passed`);
