import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCueSheetTracker } from '../src/cueSheetSaves.js';

const cue = (id, num) => ({ id, num, dept: 'LX', desc: '', fired: false });

test('the load itself writes nothing', () => {
  const t = createCueSheetTracker();
  const loaded = { show1: [cue('a', 1)], show2: [cue('b', 1)] };
  t.remember(loaded);
  assert.deepEqual(t.changed(loaded), []);
});

test('a refresh after someone else\'s edit writes nothing', () => {
  const t = createCueSheetTracker();
  t.remember({ show1: [cue('a', 1)] });
  // The refetch builds brand-new lists and remembers them before the
  // dashboard puts them on screen.
  const refetched = { show1: [cue('a', 1), cue('c', 2)] };
  t.remember(refetched);
  assert.deepEqual(t.changed(refetched), []);
});

test('an edit to one show writes only that show', () => {
  const t = createCueSheetTracker();
  const loaded = { show1: [cue('a', 1)], show2: [cue('b', 1)] };
  t.remember(loaded);
  // How RunOfShow edits: a new list for the edited show, the rest untouched.
  const edited = { ...loaded, show2: [...loaded.show2, cue('d', 2)] };
  assert.deepEqual(t.changed(edited).map(([id]) => id), ['show2']);
});

test('once saved, the same list is not written again', () => {
  const t = createCueSheetTracker();
  t.remember({ show1: [cue('a', 1)] });
  const edited = { show1: [cue('a', 1), cue('b', 2)] };
  t.changed(edited).forEach(([id, cues]) => t.markSaved(id, cues));
  assert.deepEqual(t.changed(edited), []);
});

test('deleting every cue of a loaded show is still saved', () => {
  const t = createCueSheetTracker();
  t.remember({ show1: [cue('a', 1)] });
  assert.deepEqual(t.changed({ show1: [] }), [['show1', []]]);
});

test('first cues on a show with none loaded are saved, an empty list is not', () => {
  const t = createCueSheetTracker();
  t.remember({});
  assert.deepEqual(t.changed({ show3: [] }), []);
  assert.deepEqual(t.changed({ show3: [cue('x', 1)] }).map(([id]) => id), ['show3']);
});

test('a new load forgets what was saved before it', () => {
  const t = createCueSheetTracker();
  const old = [cue('a', 1)];
  t.remember({ show1: old });
  t.remember({ show1: [cue('a', 1)] });
  // The old list is no longer what the database holds as far as we know.
  assert.deepEqual(t.changed({ show1: old }).map(([id]) => id), ['show1']);
});
