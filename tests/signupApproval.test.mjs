// Approval and cover rules that the rest of the app reads (migration 31).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attachedPersonIds, coverRequests, isFullyCovered, normalizeEntry, pendingApprovals, slotCoverage,
} from '../src/scheduleCore.js';
import { rolesForPerson } from '../src/feed.js';
import { crewBuckets } from '../src/crewHome.js';

const entry = (signups, extra = {}) =>
  normalizeEntry({
    id: 'e1', date: '2026-12-10', time: '18:00', durationMinutes: 120, label: 'Load-in', openSignup: true,
    slots: [{ id: 's1', role: 'Deck', needed: 1, signups }], ...extra,
  });

test('a pending sign-up covers nothing; confirming it does', () => {
  const pending = entry([{ id: 'a', personId: 'p1', status: 'pending' }]);
  assert.equal(isFullyCovered(pending, pending.slots[0]), false);
  assert.equal(slotCoverage(pending, pending.slots[0])[0].have, 0);
  const confirmed = entry([{ id: 'a', personId: 'p1' }]);
  assert.equal(isFullyCovered(confirmed, confirmed.slots[0]), true);
});

test('an existing sign-up with no status is confirmed', () => {
  const e = entry([{ id: 'a', personId: 'p1', from: '', to: '' }]);
  assert.equal(pendingApprovals(e).length, 0);
});

test('pending people are not attached to the call (no reminder, no feed entry, no roll)', () => {
  const e = entry([{ id: 'a', personId: 'p1', status: 'pending' }, { id: 'b', personId: 'p2' }]);
  assert.deepEqual([...attachedPersonIds(e)], ['p2']);
});

test('status, cover flags and requireApproval survive normalising', () => {
  const e = entry([{ id: 'a', personId: 'p1', coverRequested: true, coverNote: 'x', coverFor: 'p9', status: 'pending' }], { requireApproval: true });
  const su = e.slots[0].signups[0];
  assert.equal(su.status, 'pending');
  assert.equal(su.coverNote, 'x');
  assert.equal(su.coverFor, 'p9');
  assert.equal(e.requireApproval, true);
  assert.equal(normalizeEntry({ id: 'z', slots: [] }).requireApproval, false);
});

test('pendingApprovals and coverRequests list the right sign-ups', () => {
  const e = entry([
    { id: 'a', personId: 'p1', status: 'pending' },
    { id: 'b', personId: 'p2', coverRequested: true },
    { id: 'c', personId: 'p3', status: 'pending', coverRequested: true }, // cannot happen server-side; must not count as cover
  ]);
  assert.deepEqual(pendingApprovals(e).map((x) => x.signup.id), ['a', 'c']);
  assert.deepEqual(coverRequests(e).map((x) => x.signup.id), ['b']);
});

test('a covered position stays covered when the holder asks for cover', () => {
  const e = entry([{ id: 'a', personId: 'p1', coverRequested: true }]);
  assert.equal(isFullyCovered(e, e.slots[0]), true);
});

test('feed roles ignore pending sign-ups', () => {
  const e = entry([{ id: 'a', personId: 'p1', status: 'pending' }]);
  assert.deepEqual(rolesForPerson({ entry: e, show: { id: 'S' }, people: [{ id: 'p1', kind: 'crew' }] }), []);
  const ok = entry([{ id: 'a', personId: 'p1' }]);
  assert.deepEqual(rolesForPerson({ entry: ok, show: { id: 'S' }, people: [{ id: 'p1', kind: 'crew' }] }), ['Deck']);
});

test('My Calls lists a confirmed sign-up but not a pending one', () => {
  const show = (signups) => ({ id: 'S', title: 'S', schedule: [{ id: 'e1', date: '2026-12-10', time: '18:00', durationMinutes: 120, label: 'Load-in', openSignup: true, slots: [{ id: 's1', role: 'Deck', needed: 1, signups }] }] });
  const run = (signups) => crewBuckets({ shows: [show(signups)], personIds: new Set(['p1']), todayStr: '2026-12-01' });
  assert.equal(run([{ id: 'a', personId: 'p1' }]).mine.length, 1);
  const pend = run([{ id: 'a', personId: 'p1', status: 'pending' }]);
  assert.equal(pend.mine.length, 0);
  // still findable, so they can open it and see their pending request
  assert.equal(pend.open.length, 1);
});
