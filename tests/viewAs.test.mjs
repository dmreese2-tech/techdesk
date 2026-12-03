import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bannerText, clearViewAs, describeMember, filterMembers, readPhoneFrame, readViewAs, stateFromSnapshot, writePhoneFrame, writeViewAs } from '../src/viewAs.js';

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('a snapshot becomes the same shapes the dashboard keeps for its own account', () => {
  const s = stateFromSnapshot({
    userId: 'u1', email: 'a@b', tier: 'staff', canManageRoster: false,
    writableModules: [{ showId: 'S1', module: 'schedule' }, { showId: 'S1', module: 'props' }, { showId: 'S2', module: 'props' }],
    writableInventory: ['Lighting'],
    people: [{ id: 'p1', name: 'Pat Crew', kind: 'crew', assignments: [{ showId: 'S1' }] }],
  });
  assert.equal(s.isAdmin, false);
  assert.deepEqual([...s.canWrite.byShow.S1].sort(), ['props', 'schedule']);
  assert.deepEqual([...s.canWrite.byShow.S2], ['props']);
  assert.deepEqual([...s.canWrite.inventoryCategories], ['Lighting']);
  assert.equal(s.canManageRoster, false);
  assert.deepEqual(s.me, { id: 'p1', name: 'Pat Crew', assignments: [{ showId: 'S1' }] });
  assert.equal(s.authUserId, 'u1');
  assert.equal(s.label, 'Pat Crew');
});

test('an admin target is an admin; a member with no roster record has no "me"', () => {
  assert.equal(stateFromSnapshot({ userId: 'u', tier: 'admin', writableModules: [], writableInventory: [], people: [] }).isAdmin, true);
  const s = stateFromSnapshot({ userId: 'u', email: 'x@y', tier: 'cast', writableModules: [], writableInventory: [], people: [] });
  assert.equal(s.me, null);
  assert.equal(s.label, 'x@y');
  assert.equal(s.canWrite.byShow.S1, undefined);
});

test('an empty or missing snapshot grants nothing', () => {
  const s = stateFromSnapshot(null);
  assert.equal(s.isAdmin, false);
  assert.equal(s.canManageRoster, false);
  assert.equal(Object.keys(s.canWrite.byShow).length, 0);
  assert.equal(s.me, null);
});

test('the URL names the target (that is how the phone frame is told), and is remembered for the tab', () => {
  const st = memStore();
  const r = readViewAs('org1', { search: '?viewAs=u9&inFrame=1', storage: st });
  assert.equal(r.userId, 'u9');
  assert.equal(r.inFrame, true);
  // a reload inside the frame has no query string worth trusting but keeps the target
  const again = readViewAs('org1', { search: '', storage: st });
  assert.equal(again.userId, 'u9');
  assert.equal(again.inFrame, false);
});

test('a stored target is ignored for a different company, and clearing removes it', () => {
  const st = memStore();
  writeViewAs({ orgId: 'orgA', userId: 'u1', label: 'Pat' }, st);
  assert.equal(readViewAs('orgA', { search: '', storage: st }).label, 'Pat');
  assert.equal(readViewAs('orgB', { search: '', storage: st }), null);
  writePhoneFrame(true, st);
  assert.equal(readPhoneFrame(st), true);
  clearViewAs(st);
  assert.equal(readViewAs('orgA', { search: '', storage: st }), null);
  assert.equal(readPhoneFrame(st), false);
});

test('garbage in storage is treated as not viewing', () => {
  const st = memStore();
  st.setItem('td-view-as', '{not json');
  assert.equal(readViewAs('o', { search: '', storage: st }), null);
  st.setItem('td-view-as', JSON.stringify({ orgId: 'o' }));
  assert.equal(readViewAs('o', { search: '', storage: st }), null);
});

test('no storage at all (private mode) still works for the URL case', () => {
  assert.equal(readViewAs('o', { search: '?viewAs=u2', storage: null }).userId, 'u2');
  assert.equal(readViewAs('o', { search: '', storage: null }), null);
});

test('picker rows: roster name first, email and tier as small print, unlinked flagged', () => {
  const linked = describeMember({ user_id: 'u1', email: 'pat@x', tier: 'staff', person_names: 'Pat Crew' });
  assert.equal(linked.primary, 'Pat Crew');
  assert.equal(linked.secondary, 'pat@x · Staff');
  const loose = describeMember({ user_id: 'u2', email: 'new@x', tier: 'cast', person_names: null });
  assert.equal(loose.primary, 'new@x');
  assert.match(loose.secondary, /not linked to the roster/);
  assert.equal(loose.linked, false);
});

test('picker search matches name, email and tier', () => {
  const m = [
    { user_id: '1', email: 'pat@x', tier: 'staff', person_names: 'Pat Crew' },
    { user_id: '2', email: 'sam@x', tier: 'cast', person_names: 'Sam Actor' },
  ];
  assert.equal(filterMembers(m, '').length, 2);
  assert.deepEqual(filterMembers(m, 'SAM').map((r) => r.userId), ['2']);
  assert.deepEqual(filterMembers(m, 'staff').map((r) => r.userId), ['1']);
  assert.equal(filterMembers(m, 'zzz').length, 0);
});

test('banner text names the person and their tier', () => {
  assert.equal(bannerText({ label: 'Pat Crew', tier: 'staff' }), 'Viewing as Pat Crew (Staff)');
  assert.equal(bannerText(null, 'Pat'), 'Viewing as Pat');
});

import { maskContacts, canSeeContacts } from '../src/viewAs.js';
const snapFor = (over) => stateFromSnapshot({ userId: 'u', tier: 'cast', canManageRoster: false, writableModules: [], writableInventory: [], people: [{ id: 'me', name: 'Me', assignments: [] }], ...over });
const roster = [
  { id: 'me', name: 'Me', phone: '1', email: 'me@x', userId: 'u' },
  { id: 'o1', name: 'Other', phone: '2', email: 'o@x', userId: 'v' },
];
test('view as cast: other people lose phone, email and account link; own record keeps them', () => {
  const out = maskContacts(roster, 'actor', snapFor({}));
  assert.equal(out[0].phone, '1');
  assert.deepEqual([out[1].phone, out[1].email, out[1].userId], [null, null, null]);
  assert.equal(out[1].name, 'Other');
});
test('view as a roster manager, admin, or kind editor keeps contacts', () => {
  assert.equal(maskContacts(roster, 'crew', snapFor({ canManageRoster: true })), roster);
  assert.equal(maskContacts(roster, 'crew', snapFor({ tier: 'admin' })), roster);
  const editor = snapFor({ tier: 'staff', writableModules: [{ showId: 'S1', module: 'crew' }] });
  assert.equal(canSeeContacts(editor, 'crew', 'o1'), true);
  assert.equal(canSeeContacts(editor, 'actor', 'o1'), false);
});
test('masking is idempotent and returns the same array when nothing changes', () => {
  const once = maskContacts(roster, 'actor', snapFor({}));
  assert.equal(maskContacts(once, 'actor', snapFor({})), once);
});
