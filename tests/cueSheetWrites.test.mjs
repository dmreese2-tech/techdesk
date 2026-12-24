import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createRowTracker } from '../src/rowDiff.js';
import { writeCueSheet, findCueNumberClash, isCueClash } from '../src/cueSheetSaves.js';

const cue = (id, num, dept = 'LX') => ({ id, org_id: 'o', show_id: 's1', num, dept, description: '', fired: false, sort_order: 0 });

// One cues table that checks (show, dept, num) the way it did before
// migration 36: row by row, refusing the whole write at the first repeat.
// failUpsertAfter makes a later upsert fail outright, like a dropped
// connection.
function cuesTable(initial, opts = {}) {
  const { rowByRow = true } = opts;
  const rows = new Map(initial.map((r) => [r.id, { ...r, updated_at: 't0' }]));
  let clock = 1;
  let upserts = 0;
  const calls = [];
  const key = (r) => `${r.show_id}|${r.dept}|${r.num}`;
  const client = {
    from() {
      return {
        select() {
          return { in: (_, ids) => Promise.resolve({ data: ids.filter((id) => rows.has(id)).map((id) => ({ ...rows.get(id) })), error: null }) };
        },
        delete() {
          return {
            in: (_, ids) => { calls.push(['delete', ids]); ids.forEach((id) => rows.delete(id)); return Promise.resolve({ error: null }); },
            eq: (col, v) => { calls.push(['delete all', col, v]); return Promise.resolve({ error: null }); },
          };
        },
        upsert(list) {
          upserts++;
          calls.push(['upsert', list.map((r) => `${r.id}=${r.num}`)]);
          const fail = (error) => ({ select: () => Promise.resolve({ data: null, error }) });
          if (upserts > (opts.failUpsertAfter ?? Infinity)) return fail({ code: '08006', message: 'connection lost' });
          const next = new Map(rows);
          for (const r of list) {
            next.set(r.id, { ...r });
            if (rowByRow) {
              const keys = [...next.values()].map(key);
              if (new Set(keys).size !== keys.length) return fail({ code: '23505', message: 'duplicate key' });
            }
          }
          const written = list.map((r) => { const w = { ...r, updated_at: `t${clock++}` }; next.set(r.id, w); return w; });
          next.forEach((v, k) => rows.set(k, v));
          return { select: () => Promise.resolve({ data: written, error: null }) };
        },
      };
    },
  };
  return { client, rows, calls, opts };
}

const loaded = (db) => {
  const t = createRowTracker();
  t.reset([...db.rows.values()].map(({ updated_at, ...row }) => ({ row, updatedAt: updated_at })));
  return t;
};
const nums = (db) => [...db.rows.values()].map((r) => `${r.id}=${r.num}`).sort();

test('swapping two cue numbers saves without deleting the sheet', async () => {
  const db = cuesTable([cue('a', 1), cue('b', 2), cue('c', 3)]);
  const t = loaded(db);
  await writeCueSheet(db.client, t, [cue('a', 2), cue('b', 1), cue('c', 3)]);
  assert.deepEqual(nums(db), ['a=2', 'b=1', 'c=3']);
  assert.ok(!db.calls.some((c) => c[0].startsWith('delete')), JSON.stringify(db.calls));
});

test('a failure part way through a renumber leaves every cue in place', async () => {
  const db = cuesTable([cue('a', 1), cue('b', 2), cue('c', 3)], { failUpsertAfter: 2 });
  const t = loaded(db);
  await assert.rejects(writeCueSheet(db.client, t, [cue('a', 2), cue('b', 1), cue('c', 3)]));
  assert.equal(db.rows.size, 3);
  // Try again, as the save banner does, once the connection is back.
  db.opts.failUpsertAfter = Infinity;
  await writeCueSheet(db.client, t, [cue('a', 2), cue('b', 1), cue('c', 3)]);
  assert.deepEqual(nums(db), ['a=2', 'b=1', 'c=3']);
  assert.ok(!db.calls.some((c) => c[0].startsWith('delete')));
});

test('removed cues still go, and only those', async () => {
  const db = cuesTable([cue('a', 1), cue('b', 2), cue('c', 3)]);
  const t = loaded(db);
  await writeCueSheet(db.client, t, [cue('b', 1), cue('c', 2)]);
  assert.deepEqual(nums(db), ['b=1', 'c=2']);
  assert.deepEqual(db.calls.filter((c) => c[0].startsWith('delete')), [['delete', ['a']]]);
});

test('with migration 36 a swap goes through in one write', async () => {
  const db = cuesTable([cue('a', 1), cue('b', 2)], { rowByRow: false });
  const t = loaded(db);
  await writeCueSheet(db.client, t, [cue('a', 2), cue('b', 1)]);
  assert.deepEqual(nums(db), ['a=2', 'b=1']);
  assert.equal(db.calls.filter((c) => c[0] === 'upsert').length, 1);
});

test('two cues with one number are refused before anything is written', async () => {
  const db = cuesTable([cue('a', 1), cue('b', 2)]);
  const t = loaded(db);
  await assert.rejects(writeCueSheet(db.client, t, [cue('a', 1), cue('b', 1)]), (e) => isCueClash(e) && /both numbered 1/.test(e.message));
  assert.equal(db.calls.length, 0);
  assert.deepEqual(findCueNumberClash([cue('a', 1, 'LX'), cue('b', 1, 'SQ')]), null);
});

test('the save never deletes a whole show of cues', () => {
  const persistence = readFileSync('src/persistence.js', 'utf8');
  assert.doesNotMatch(persistence, /from\('cues'\)\.delete\(\)\.eq\('show_id'/);
});
