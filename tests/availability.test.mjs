// Run: node tools/run-tests.mjs   (bundles with esbuild so the real shared.jsx helpers are used)
import assert from 'node:assert/strict';
import {
  dayNumber, dateFromDayNumber, weekdayOf, normalizeRow, validateRow, rowCoversDate, rowIntervals,
  callInterval, conflictsFor, statusForCall, rollupForEntry, suggestFor, commitmentsFor, signupCheck,
  dayState, describeRow, hhmm,
} from '../src/availability.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const row = (o) => normalizeRow({ id: 'r', personId: 'p1', kind: 'unavailable', startDate: '2026-12-01', endDate: '2026-12-01', ...o });
const entry = (o) => ({ id: 'e1', date: '2026-12-01', time: '18:00', durationMinutes: 240, breaks: [], called: {}, slots: [], ...o });

// ---- dates ----------------------------------------------------------------
t('dayNumber round-trips across leap day, month and year ends', () => {
  for (const d of ['1970-01-01', '2024-02-29', '2026-12-31', '2027-01-01', '2100-03-01']) assert.equal(dateFromDayNumber(dayNumber(d)), d);
  assert.equal(dayNumber('2027-01-01') - dayNumber('2026-12-31'), 1);
  assert.equal(dayNumber('2024-03-01') - dayNumber('2024-02-28'), 2);
});
t('weekdayOf matches the calendar', () => {
  assert.equal(weekdayOf('2026-12-01'), 2);   // Tuesday
  assert.equal(weekdayOf('2026-11-29'), 0);   // Sunday
  assert.equal(weekdayOf('2024-02-29'), 4);   // Thursday
});
t('DST changeover days stay one day apart', () => {
  assert.equal(dayNumber('2026-03-09') - dayNumber('2026-03-08'), 1);   // spring forward (US)
  assert.equal(dayNumber('2026-11-02') - dayNumber('2026-11-01'), 1);   // fall back
});

// ---- rows -------------------------------------------------------------------
t('normalizeRow trims db times, dedups and sorts weekdays, drops junk', () => {
  const r = normalizeRow({ id: 'x', personId: 'p', startDate: '2026-12-01T00:00:00Z', endDate: '2026-12-05', startTime: '18:00:00', endTime: '22:00:00', weekdays: [4, 2, 2, 9, -1] });
  assert.deepEqual(r.weekdays, [2, 4]); assert.equal(r.startTime, '18:00'); assert.equal(r.startDate, '2026-12-01'); assert.equal(r.kind, 'unavailable');
  assert.equal(normalizeRow({ id: 'y', personId: 'p', startDate: '2026-12-01', weekdays: [] }).weekdays, null);
  assert.equal(hhmm(null), '');
});
t('validateRow catches what the CHECK constraints catch', () => {
  assert.equal(validateRow({ startDate: '', endDate: '' }) !== '', true);
  assert.match(validateRow({ startDate: '2026-12-10', endDate: '2026-12-01' }), /before/);
  assert.match(validateRow({ startDate: '2026-12-01', endDate: '2026-12-01', startTime: '18:00' }), /both/);
  assert.match(validateRow({ startDate: '2026-12-01', endDate: '2026-12-01', startTime: '22:00', endTime: '18:00' }), /after/);
  assert.match(validateRow({ startDate: '2026-12-01', endDate: '2026-12-02', weekdays: [5] }), /weekdays/);   // Tue-Wed, asked for Friday
  assert.equal(validateRow({ startDate: '2026-12-01', endDate: '2026-12-20', weekdays: [2], startTime: '18:00', endTime: '22:00' }), '');
  assert.match(validateRow({ startDate: '2026-12-01', endDate: '2026-12-01', reason: 'x'.repeat(501) }), /500/);
});
t('rowCoversDate honours range and weekdays', () => {
  const r = row({ startDate: '2026-12-01', endDate: '2026-12-20', weekdays: [2] });
  assert.equal(rowCoversDate(r, '2026-12-08'), true);    // a Tuesday
  assert.equal(rowCoversDate(r, '2026-12-09'), false);   // a Wednesday
  assert.equal(rowCoversDate(r, '2026-12-22'), false);   // a Tuesday, but past the range
  assert.equal(rowCoversDate(r, '2026-11-24'), false);   // a Tuesday, but before it
});

// ---- conflicts against a call ------------------------------------------------
t('all-day conflict hits a call that day and is a whole-call conflict', () => {
  const c = conflictsFor([row({})], 'p1', entry({}));
  assert.equal(c.length, 1); assert.equal(c[0].wholeCall, true); assert.equal(c[0].minutes, 240);
});
t('a different person, or a different day, is not a conflict', () => {
  assert.equal(conflictsFor([row({ personId: 'p2' })], 'p1', entry({})).length, 0);
  assert.equal(conflictsFor([row({ startDate: '2026-12-02', endDate: '2026-12-02' })], 'p1', entry({})).length, 0);
});
t('time-of-day: partial overlap is a partial conflict', () => {
  const c = conflictsFor([row({ startTime: '20:00', endTime: '23:00' })], 'p1', entry({})); // call 18:00-22:00
  assert.equal(c.length, 1); assert.equal(c[0].wholeCall, false); assert.equal(c[0].minutes, 120);
});
t('touching intervals do not overlap (call ends 22:00, conflict starts 22:00)', () => {
  assert.equal(conflictsFor([row({ startTime: '22:00', endTime: '23:30' })], 'p1', entry({})).length, 0);
  assert.equal(conflictsFor([row({ startTime: '14:00', endTime: '18:00' })], 'p1', entry({})).length, 0);
});
t('breaks lengthen the call window', () => {
  const e = entry({ durationMinutes: 180, breaks: [{ durationMinutes: 60 }] });      // 18:00-22:00
  assert.equal(conflictsFor([row({ startTime: '21:30', endTime: '23:00' })], 'p1', e).length, 1);
});
t('recurring weekday row only bites on its weekday', () => {
  const r = row({ startDate: '2026-12-01', endDate: '2027-03-01', weekdays: [2], startTime: '17:00', endTime: '23:00' });
  assert.equal(conflictsFor([r], 'p1', entry({ date: '2026-12-15' })).length, 1);     // Tue
  assert.equal(conflictsFor([r], 'p1', entry({ date: '2026-12-16' })).length, 0);     // Wed
});
t('a call past midnight is hit by a conflict the next morning', () => {
  const late = entry({ date: '2026-12-01', time: '22:00', durationMinutes: 240 });      // to 02:00 on the 2nd
  const next = row({ startDate: '2026-12-02', endDate: '2026-12-02', startTime: '00:30', endTime: '08:00' });
  const c = conflictsFor([next], 'p1', late);
  assert.equal(c.length, 1); assert.equal(c[0].minutes, 90); assert.equal(c[0].wholeCall, false);
});
t('a half-built call (no date or time) conflicts with nothing', () => {
  assert.equal(conflictsFor([row({})], 'p1', entry({ time: '' })).length, 0);
  assert.equal(conflictsFor([row({})], 'p1', entry({ date: '' })).length, 0);
  assert.equal(callInterval(null), null);
});
t('a sign-up for the first half only ignores a conflict in the second half', () => {
  const r = row({ startTime: '20:00', endTime: '23:00' });
  assert.equal(conflictsFor([r], 'p1', entry({}), { from: '18:00', to: '20:00' }).length, 0);
  assert.equal(conflictsFor([r], 'p1', entry({}), { from: '19:00', to: '21:00' }).length, 1);
  assert.equal(conflictsFor([r], 'p1', entry({}), { from: '', to: '' }).length, 1);   // whole call
});
t('available rows never count as conflicts', () => {
  assert.equal(conflictsFor([row({ kind: 'available' })], 'p1', entry({})).length, 0);
});

// ---- status ------------------------------------------------------------------
t('status: conflict beats clear; clear needs full coverage; otherwise unknown', () => {
  const free = row({ kind: 'available', startDate: '2026-11-01', endDate: '2027-01-31' });
  assert.equal(statusForCall([free], 'p1', entry({})).status, 'clear');
  assert.equal(statusForCall([], 'p1', entry({})).status, 'unknown');
  const partFree = row({ kind: 'available', startDate: '2026-12-01', endDate: '2026-12-01', startTime: '18:00', endTime: '20:00' });
  assert.equal(statusForCall([partFree], 'p1', entry({})).status, 'unknown');            // only half the call
  const twoHalves = [partFree, row({ id: 'r2', kind: 'available', startDate: '2026-12-01', endDate: '2026-12-01', startTime: '20:00', endTime: '22:00' })];
  assert.equal(statusForCall(twoHalves, 'p1', entry({})).status, 'clear');                // halves join up
  const both = statusForCall([free, row({ id: 'c', startTime: '19:00', endTime: '20:00' })], 'p1', entry({}));
  assert.equal(both.status, 'conflict'); assert.equal(both.wholeCall, false);
});
t('two overlapping conflicts that together cover the call count as whole-call', () => {
  const s = statusForCall([row({ startTime: '17:00', endTime: '20:30' }), row({ id: 'b', startTime: '20:00', endTime: '23:00' })], 'p1', entry({}));
  assert.equal(s.status, 'conflict'); assert.equal(s.wholeCall, true);
});

// ---- roll-up and suggestions ---------------------------------------------------
const people = [{ id: 'p1', name: 'Zed' }, { id: 'p2', name: 'Amy' }, { id: 'p3', name: 'Bo' }, { id: 'p4', name: 'Cy' }];
const rows = [
  row({ personId: 'p1' }),                                                                              // conflict
  row({ id: 'a2', personId: 'p2', kind: 'available', startDate: '2026-11-01', endDate: '2027-01-01' }),   // clear
  row({ id: 'a3', personId: 'p4', kind: 'available', startDate: '2026-11-01', endDate: '2027-01-01' }),   // clear
];
t('rollupForEntry splits three ways and sorts by name', () => {
  const r = rollupForEntry(rows, entry({}), people);
  assert.deepEqual(r.conflict.map((x) => x.person.id), ['p1']);
  assert.deepEqual(r.clear.map((x) => x.person.id), ['p2', 'p4']);
  assert.deepEqual(r.unknown.map((x) => x.person.id), ['p3']);
});
t('suggestFor: clear first, then unknown, never conflict, never excluded', () => {
  const s = suggestFor(rows, entry({}), people, new Set(['p4']));
  assert.deepEqual(s.map((x) => x.person.id), ['p2', 'p3']);
  assert.deepEqual(s.map((x) => x.status), ['clear', 'unknown']);
});

// ---- double booking across shows -----------------------------------------------
const otherShow = {
  id: 's2',
  schedule: [
    { id: 'o1', date: '2026-12-01', time: '19:00', durationMinutes: 120, called: { crew: ['p1'] }, slots: [] },                      // p1 is CALLED 19-21
    { id: 'o2', date: '2026-12-01', time: '12:00', durationMinutes: 120, called: {}, slots: [{ id: 'sl', signups: [{ personId: 'p1', from: '', to: '' }] }] }, // signed up, midday
    { id: 'o3', date: '2026-12-03', time: '18:00', durationMinutes: 240, called: { crew: ['p1'] }, slots: [] },                      // other day
  ],
};
const thisShow = { id: 's1', schedule: [entry({})] };
t('commitmentsFor finds a called overlap on another show, ignores other days', () => {
  const c = commitmentsFor([thisShow, otherShow], 'p1', entry({}), null, 's1');
  assert.equal(c.length, 1); assert.equal(c[0].entry.id, 'o1'); assert.equal(c[0].via, 'called'); assert.equal(c[0].show.id, 's2');
});
t('a sign-up only owes its own stretch; the same entry is never its own double booking', () => {
  const lunch = entry({ id: 'e9', date: '2026-12-01', time: '13:00', durationMinutes: 120 });
  assert.equal(commitmentsFor([otherShow], 'p1', lunch, null, 's1').length, 1);                   // 12-14 overlaps 13-15
  const after = entry({ id: 'e10', date: '2026-12-01', time: '14:00', durationMinutes: 60 });
  assert.equal(commitmentsFor([otherShow], 'p1', after, null, 's1').length, 0);                   // 14-15 is clear of 12-14
  assert.equal(commitmentsFor([thisShow], 'p1', entry({}), null, 's1').length, 0);                // itself
});
t('someone else being called is not my double booking', () => {
  assert.equal(commitmentsFor([otherShow], 'p9', entry({}), null, 's1').length, 0);
});
t('signupCheck rolls conflicts and double bookings into one answer', () => {
  const r = signupCheck({ rows: [row({ startTime: '20:00', endTime: '23:00' })], shows: [thisShow, otherShow], personId: 'p1', entry: entry({}), from: '', to: '', showId: 's1' });
  assert.equal(r.any, true); assert.equal(r.conflicts.length, 1); assert.equal(r.doubleBooked.length, 1);
  const clean = signupCheck({ rows: [], shows: [thisShow], personId: 'p1', entry: entry({}), showId: 's1' });
  assert.equal(clean.any, false);
});

// ---- calendar + words --------------------------------------------------------------
t('dayState: unavailable, partial, available, none', () => {
  const all = row({ startDate: '2026-12-05', endDate: '2026-12-05' });
  const part = row({ id: 'p', startDate: '2026-12-06', endDate: '2026-12-06', startTime: '18:00', endTime: '22:00' });
  const free = row({ id: 'f', kind: 'available', startDate: '2026-12-07', endDate: '2026-12-07' });
  const rs = [all, part, free];
  assert.equal(dayState(rs, 'p1', '2026-12-05').state, 'unavailable');
  assert.equal(dayState(rs, 'p1', '2026-12-06').state, 'partial');
  assert.equal(dayState(rs, 'p1', '2026-12-07').state, 'available');
  assert.equal(dayState(rs, 'p1', '2026-12-08').state, '');
});
t('describeRow reads like a person said it', () => {
  assert.equal(describeRow(row({ startDate: '2026-12-01', endDate: '2026-12-20', weekdays: [2, 4], startTime: '18:00', endTime: '22:00' })), 'Every Tue, Thu · Dec 1 – Dec 20 · 6:00 PM – 10:00 PM');
  assert.equal(describeRow(row({})), 'Dec 1 · All day');
});

console.log(`${passed} availability tests passed`);
