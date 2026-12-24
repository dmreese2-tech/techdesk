import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupMembersOnShow } from '../src/Schedule.jsx';

const rosters = {
  crew: [
    { id: 'c1', name: 'Ana', assignments: [{ showId: 's1', dept: 'Electrics' }] },
    { id: 'c2', name: 'Ben', assignments: [{ showId: 's2', dept: 'Electrics' }] },
  ],
  actors: [{ id: 'a1', name: 'Cy', assignments: [{ showId: 's1', category: 'Lead' }] }],
  staff: [],
  musicians: [],
};

test('a group calls only its members who are on the show', () => {
  const group = { id: 'g1', personType: 'crew', name: 'Electrics', memberIds: ['c1', 'c2'] };
  assert.deepEqual(groupMembersOnShow(group, rosters, 's1'), { type: 'crew', ids: ['c1'] });
});

test('an actor group lands in the cast column', () => {
  const group = { id: 'g2', personType: 'actor', name: 'Leads', memberIds: ['a1'] };
  assert.deepEqual(groupMembersOnShow(group, rosters, 's1'), { type: 'actors', ids: ['a1'] });
});

test('a group of an unknown kind calls no one', () => {
  assert.deepEqual(groupMembersOnShow({ personType: 'nobody', memberIds: ['x'] }, rosters, 's1'), { type: null, ids: [] });
});
