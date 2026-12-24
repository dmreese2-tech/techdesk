import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchAllRows } from '../src/fetchAll.js';

// A stand-in for one table behind Supabase's API: every request is cut at the
// project's Max rows, whatever range was asked for, and reports the exact
// count only when the query asked for it.
function table(total, { maxRows = 1000, withCount = true } = {}) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: `row-${String(i).padStart(5, '0')}` }));
  const requests = [];
  const makeQuery = () => ({
    range(from, to) {
      requests.push([from, to]);
      const end = Math.min(to + 1, from + maxRows);
      return Promise.resolve({ data: rows.slice(from, end), error: null, count: withCount ? rows.length : null });
    },
  });
  return { rows, requests, makeQuery };
}

test('reads every row of a table bigger than one page', async () => {
  const t = table(2500);
  const got = await fetchAllRows(t.makeQuery);
  assert.equal(got.length, 2500);
  assert.deepEqual(got, t.rows);
  assert.deepEqual(t.requests, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test('a small table takes one request', async () => {
  const t = table(40);
  assert.equal((await fetchAllRows(t.makeQuery)).length, 40);
  assert.equal(t.requests.length, 1);
});

test('exactly one full page stops on the count, with no extra request', async () => {
  const t = table(1000);
  assert.equal((await fetchAllRows(t.makeQuery)).length, 1000);
  assert.equal(t.requests.length, 1);
});

test('an empty table returns no rows', async () => {
  const t = table(0);
  assert.deepEqual(await fetchAllRows(t.makeQuery), []);
  assert.equal(t.requests.length, 1);
});

test('still reads everything when the project caps rows below the page size', async () => {
  const t = table(1250, { maxRows: 500 });
  const got = await fetchAllRows(t.makeQuery);
  assert.equal(got.length, 1250);
  assert.deepEqual(got, t.rows);
});

test('without a count it falls back to stopping on a short page', async () => {
  const t = table(2100, { withCount: false });
  assert.equal((await fetchAllRows(t.makeQuery)).length, 2100);
});

test('stops on an empty page if rows were deleted while paging', async () => {
  let calls = 0;
  const makeQuery = () => ({
    range: () => Promise.resolve(calls++ === 0
      ? { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null, count: 1500 }
      : { data: [], error: null, count: 1000 }),
  });
  assert.equal((await fetchAllRows(makeQuery)).length, 1000);
  assert.equal(calls, 2);
});

test('an error on any page is thrown, never returned as a short list', async () => {
  let calls = 0;
  const failure = { message: 'network', code: 'XX' };
  const makeQuery = () => ({
    range: () => Promise.resolve(calls++ === 0
      ? { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null, count: 2000 }
      : { data: null, error: failure, count: null }),
  });
  await assert.rejects(fetchAllRows(makeQuery), (e) => e === failure);
});

test('builds a fresh query for every page', async () => {
  const t = table(2500);
  let built = 0;
  await fetchAllRows(() => { built++; return t.makeQuery(); });
  assert.equal(built, 3);
});
