import assert from 'node:assert/strict';
import { test } from 'node:test';
import { putBack, putBackInShows, removalMessage, removedFrom, removedFromShows } from '../src/undoRemovals.js';
import { saveProblemText } from '../src/saveProblem.js';

const list = [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }, { id: 'c', name: 'Cy' }];

test('a removal is found with the index it had', () => {
  assert.deepEqual(removedFrom(list, [list[0], list[2]]), [{ item: list[1], index: 1 }]);
});

test('edits, additions and reorders are not removals', () => {
  assert.deepEqual(removedFrom(list, [{ ...list[0], name: 'Annie' }, list[1], list[2], { id: 'd' }]), []);
  assert.deepEqual(removedFrom(list, [list[2], list[1], list[0]]), []);
  assert.deepEqual(removedFrom(list, list), []);
});

test('Undo puts items back where they were, once', () => {
  const after = [list[0]];
  const gone = removedFrom(list, after);
  assert.deepEqual(putBack(after, gone), list);
  assert.deepEqual(putBack(putBack(after, gone), gone), list, 'a second Undo adds nothing');
  // Something added meanwhile stays, and the item still lands near its old place.
  assert.deepEqual(putBack([list[0], { id: 'new' }], [{ item: list[2], index: 2 }]).map((x) => x.id), ['a', 'new', 'c']);
  assert.deepEqual(putBack([], [{ item: list[2], index: 9 }]).map((x) => x.id), ['c']);
});

test('removals inside a show are found list by list', () => {
  const props = [{ id: 'p1', description: 'Teacup' }, { id: 'p2', description: 'Cane' }];
  const before = [{ id: 's1', props, costumes: [{ id: 'k1', name: 'Coat' }] }, { id: 's2', props: [] }];
  const after = [{ ...before[0], props: [props[1]] }, before[1]];
  const found = removedFromShows(before, after);
  assert.equal(found.length, 1);
  assert.equal(found[0].field, 'props');
  assert.equal(found[0].showId, 's1');
  assert.deepEqual(putBackInShows(after, found[0])[0].props, props);
  assert.equal(putBackInShows(after, found[0])[1], before[1], 'other shows are left as they are');
});

test('a whole show going away is not offered for Undo', () => {
  assert.deepEqual(removedFromShows([{ id: 's1', props: [{ id: 'p' }] }], []), []);
});

test('the schedule is left out', () => {
  const before = [{ id: 's1', schedule: [{ id: 'e1' }] }];
  assert.deepEqual(removedFromShows(before, [{ id: 's1', schedule: [] }]), []);
});

test('the message names one item, or counts several', () => {
  assert.equal(removalMessage([{ item: { description: 'Teacup' } }], 'prop'), 'Removed “Teacup”.');
  assert.equal(removalMessage([{ item: {} }], 'prop'), 'Removed a prop.');
  assert.equal(removalMessage([{ item: {} }, { item: {} }], 'prop'), 'Removed 2 props.');
});

test('the save banner names what did not save', () => {
  assert.match(saveProblemText({ kind: 'save', what: 'the crew list' }), /change to the crew list didn't save/);
  assert.match(saveProblemText({ kind: 'save', what: null }), /Some of your changes didn't save/);
  assert.match(saveProblemText({ kind: 'refresh' }), /latest changes/);
  assert.equal(saveProblemText(null), '');
});

test('a guard refusal shows the database plain words', async () => {
  const { deniedText, DENIED_GENERAL } = await import('../src/saveProblem.js');
  assert.equal(
    deniedText({ code: '42501', message: 'You can only add crew to shows where you can edit the crew list.' }),
    "That change wasn't saved. You can only add crew to shows where you can edit the crew list. Reload to see where it stands."
  );
  assert.equal(
    deniedText({ code: '42501', message: 'Only an admin can link your own account to a roster entry' }),
    "That change wasn't saved. Only an admin can link your own account to a roster entry. Reload to see where it stands."
  );
  // Postgres's own refusals, and nothing at all, get the general line.
  assert.equal(deniedText({ code: '42501', message: 'new row violates row-level security policy for table "people"' }), DENIED_GENERAL);
  assert.equal(deniedText({ code: '42501', message: 'permission denied for table people' }), DENIED_GENERAL);
  assert.equal(deniedText({ code: '42501' }), DENIED_GENERAL);
  assert.equal(deniedText(undefined), DENIED_GENERAL);
});

test('a removed cue is found on its own show, and Undo puts it back in place', async () => {
  const { removedFromCueSheets, putBackInCueSheets } = await import('../src/undoRemovals.js');
  const cue = (id, num) => ({ id, num, dept: 'LX', desc: '' });
  const before = { show1: [cue('a', 1), cue('b', 2), cue('c', 3)], show2: [cue('d', 1)] };
  const after = { ...before, show1: [cue('a', 1), cue('c', 3)] };
  const found = removedFromCueSheets(before, after);
  assert.equal(found.length, 1);
  assert.equal(found[0].showId, 'show1');
  assert.deepEqual(found[0].gone.map((g) => g.item.id), ['b']);
  const back = putBackInCueSheets(after, found[0]);
  assert.deepEqual(back.show1.map((c) => c.id), ['a', 'b', 'c']);
  assert.equal(back.show2, after.show2);
});

test('cue edits, new cues and a new sheet are not removals', async () => {
  const { removedFromCueSheets } = await import('../src/undoRemovals.js');
  const before = { show1: [{ id: 'a', num: 1 }] };
  assert.deepEqual(removedFromCueSheets(before, { show1: [{ id: 'a', num: 2 }] }), []);
  assert.deepEqual(removedFromCueSheets(before, { show1: [{ id: 'a', num: 1 }, { id: 'b', num: 2 }] }), []);
  assert.deepEqual(removedFromCueSheets(before, { ...before, show2: [{ id: 'c', num: 1 }] }), []);
  assert.deepEqual(removedFromCueSheets(before, before), []);
});
