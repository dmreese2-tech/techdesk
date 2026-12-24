import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRowTracker, stableStringify } from '../src/rowDiff.js';
import { writeRowChanges, isSaveClash } from '../src/rowWrites.js';

const row = (id, name, extra = {}) => ({ id, org_id: 'o', name, ...extra });

test('key order does not make a row look changed', () => {
  assert.equal(stableStringify({ a: 1, b: { c: 2, d: [1, { e: 3, f: 4 }] } }), stableStringify({ b: { d: [1, { f: 4, e: 3 }], c: 2 }, a: 1 }));
});

test('a list saved as it was loaded has nothing to write', () => {
  const t = createRowTracker();
  t.reset([{ row: row('a', 'Ann'), updatedAt: 't1' }, { row: row('b', 'Bo'), updatedAt: 't1' }]);
  assert.deepEqual(t.diff([row('b', 'Bo'), row('a', 'Ann')]), { added: [], changed: [], removed: [] });
});

test('only the edited, added and removed rows come out', () => {
  const t = createRowTracker();
  t.reset([{ row: row('a', 'Ann'), updatedAt: 't1' }, { row: row('b', 'Bo'), updatedAt: 't2' }, { row: row('c', 'Cy'), updatedAt: 't3' }]);
  const d = t.diff([row('a', 'Ann'), row('b', 'Bob'), row('d', 'Di')]);
  assert.deepEqual(d.added.map((r) => r.id), ['d']);
  assert.deepEqual(d.changed, [{ row: row('b', 'Bob'), seenUpdatedAt: 't2' }]);
  assert.deepEqual(d.removed, ['c']);
});

// A stand-in for one Supabase table: enough of the query builder for
// writeRowChanges, with updated_at moving on every write like the trigger.
function fakeTable(initial) {
  const rows = new Map(initial.map((r) => [r.id, { ...r }]));
  let clock = 100;
  const calls = [];
  const client = {
    from(table) {
      return {
        select(cols) {
          return { in: (_, ids) => { calls.push(['select', ids]); return Promise.resolve({ data: ids.filter((id) => rows.has(id)).map((id) => ({ id, updated_at: rows.get(id).updated_at })), error: null }); } };
        },
        delete() {
          return { in: (_, ids) => { calls.push(['delete', ids]); ids.forEach((id) => rows.delete(id)); return Promise.resolve({ error: null }); } };
        },
        upsert(list) {
          calls.push(['upsert', list.map((r) => r.id)]);
          const written = list.map((r) => { const next = { ...r, updated_at: `t${clock++}` }; rows.set(r.id, next); return next; });
          return { select: () => Promise.resolve({ data: written.map((r) => ({ id: r.id, updated_at: r.updated_at })), error: null }) };
        },
      };
    },
  };
  // Somebody else's save, straight to the table.
  const otherSave = (r) => rows.set(r.id, { ...r, updated_at: `t${clock++}` });
  return { client, rows, calls, otherSave };
}

const load = (t, db) => t.reset([...db.rows.values()].map(({ updated_at, ...r }) => ({ row: r, updatedAt: updated_at })));

test('loading and saving untouched writes nothing at all', async () => {
  const db = fakeTable([{ ...row('a', 'Ann'), updated_at: 't1' }]);
  const t = createRowTracker();
  load(t, db);
  const res = await writeRowChanges(db.client, 'people', t, [row('a', 'Ann')]);
  assert.equal(res.written, 0);
  assert.deepEqual(db.calls, []);
});

test('one edit writes one row and deletes by id', async () => {
  const db = fakeTable([{ ...row('a', 'Ann'), updated_at: 't1' }, { ...row('b', 'Bo'), updated_at: 't1' }, { ...row('c', 'Cy'), updated_at: 't1' }]);
  const t = createRowTracker();
  load(t, db);
  await writeRowChanges(db.client, 'people', t, [row('a', 'Ann'), row('b', 'Bob')]);
  assert.deepEqual(db.calls, [['select', ['b']], ['delete', ['c']], ['upsert', ['b']]]);
  assert.equal(db.rows.get('b').name, 'Bob');
  assert.equal(db.rows.get('a').updated_at, 't1');
});

test("someone else's newer edit is kept, the rest still saves", async () => {
  const db = fakeTable([{ ...row('a', 'Ann'), updated_at: 't1' }, { ...row('b', 'Bo'), updated_at: 't1' }]);
  const t = createRowTracker();
  load(t, db);
  db.otherSave(row('a', 'Annie'));
  await assert.rejects(
    writeRowChanges(db.client, 'people', t, [row('a', 'Anne'), row('b', 'Bob')]),
    (e) => isSaveClash(e) && e.ids.length === 1 && e.ids[0] === 'a'
  );
  assert.equal(db.rows.get('a').name, 'Annie');
  assert.equal(db.rows.get('b').name, 'Bob');
});

test('a row someone else deleted is not written back', async () => {
  const db = fakeTable([{ ...row('a', 'Ann'), updated_at: 't1' }]);
  const t = createRowTracker();
  load(t, db);
  db.rows.delete('a');
  await assert.rejects(writeRowChanges(db.client, 'people', t, [row('a', 'Anne')]), isSaveClash);
  assert.equal(db.rows.has('a'), false);
});

test('two saves in a row from this screen never clash with each other', async () => {
  const db = fakeTable([{ ...row('a', 'Ann'), updated_at: 't1' }]);
  const t = createRowTracker();
  load(t, db);
  const first = writeRowChanges(db.client, 'people', t, [row('a', 'Anne')]);
  const second = writeRowChanges(db.client, 'people', t, [row('a', 'Annie')]);
  await first;
  await second;
  assert.equal(db.rows.get('a').name, 'Annie');
});

test('a row the save could not read back skips the check next time', async () => {
  const db = fakeTable([]);
  const t = createRowTracker();
  const quiet = { from: (table) => ({ ...db.client.from(table), upsert: (list) => { db.client.from(table).upsert(list); return { select: () => Promise.resolve({ data: [], error: null }) }; } }) };
  await writeRowChanges(quiet, 'people', t, [row('a', 'Ann')]);
  db.calls.length = 0;
  await writeRowChanges(db.client, 'people', t, [row('a', 'Anne')]);
  assert.deepEqual(db.calls.map((c) => c[0]), ['upsert']);
});

test('accepting a server-side change keeps it from being saved back', () => {
  const t = createRowTracker();
  t.reset([{ row: row('a', 'Ann'), updatedAt: 't1' }]);
  t.accept([row('a', 'Ann (signed up)')]);
  assert.deepEqual(t.diff([row('a', 'Ann (signed up)')]), { added: [], changed: [], removed: [] });
});
