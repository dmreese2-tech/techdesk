// =============================================================================
// Write one list's changes, and only its changes. See rowDiff.js.
//
// Per save:
//   1. Look up updated_at for every row this person changed. A row whose
//      updated_at moved since we last saw it was changed by someone else, so
//      it is left alone and reported as a clash; the rest still save.
//   2. Delete the rows this person removed, by id.
//   3. Upsert the new and changed rows in one request, and remember the
//      updated_at the database gives back.
// Nothing is written for a list that hasn't changed, including on load.
// =============================================================================

// Enough ids per lookup or delete to stay well under a URL's length limit.
const ID_CHUNK = 100;

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Thrown after a save that skipped rows somebody else changed first. The rows
// that didn't clash were saved.
export class SaveClash extends Error {
  constructor(table, ids) {
    super(`Someone else changed ${ids.length === 1 ? 'this' : 'these'} first`);
    this.name = 'SaveClash';
    this.table = table;
    this.ids = ids;
  }
}

export function isSaveClash(error) {
  return error instanceof SaveClash || error?.name === 'SaveClash';
}

// stamp: the column that moves on every update ('updated_at'), or null for a
// table without one, which turns the clash check off. When stamp is set but
// the column turns out not to exist yet (a migration not run), pass
// stamp: 'optional' to read whole rows and use updated_at only where present.
//
// Saves to one tracker run one after another. Two saves of the same list in
// flight at once would both start from the same baseline, and the second would
// take the first one's updated_at for somebody else's edit.
export function writeRowChanges(client, table, tracker, rows, options) {
  const run = () => writeNow(client, table, tracker, rows, options);
  const next = (tracker.queue || Promise.resolve()).then(run, run);
  tracker.queue = next.catch(() => {});
  return next;
}

async function writeNow(client, table, tracker, rows, { stamp = 'updated_at' } = {}) {
  const { added, changed, removed } = tracker.diff(rows);
  if (added.length === 0 && changed.length === 0 && removed.length === 0) return { written: 0 };

  const returning = stamp === 'optional' ? '*' : stamp ? `id, ${stamp}` : 'id';
  const stampOf = (row) => (stamp === 'optional' ? row.updated_at ?? null : stamp ? row[stamp] ?? null : null);

  // 1. Who else changed what.
  const clashes = [];
  const toCheck = stamp ? changed.filter((c) => c.seenUpdatedAt) : [];
  if (toCheck.length > 0) {
    const current = new Map();
    for (const ids of chunks(toCheck.map((c) => c.row.id), ID_CHUNK)) {
      const { data, error } = await client.from(table).select(returning).in('id', ids);
      if (error) throw error;
      (data || []).forEach((r) => current.set(r.id, stampOf(r)));
    }
    toCheck.forEach((c) => {
      // Gone, or moved on: either way it isn't the row this person edited.
      const now = current.has(c.row.id) ? current.get(c.row.id) : undefined;
      if (now === undefined || (now !== null && now !== c.seenUpdatedAt)) clashes.push(c.row.id);
    });
  }
  const clashing = new Set(clashes);

  // 2. Deletes, by id.
  for (const ids of chunks(removed, ID_CHUNK)) {
    const { error } = await client.from(table).delete().in('id', ids);
    if (error) throw error;
    ids.forEach((id) => tracker.forget(id));
  }

  // 3. New and changed rows, in one request.
  const toWrite = [...added, ...changed.filter((c) => !clashing.has(c.row.id)).map((c) => c.row)];
  if (toWrite.length > 0) {
    const { data, error } = await client.from(table).upsert(toWrite).select(returning);
    if (error) throw error;
    const back = new Map((data || []).map((r) => [r.id, stampOf(r)]));
    // A row the database wrote but won't show back (row-level security on
    // reads) keeps no updated_at, which skips the clash check for it until
    // the next load rather than reporting a clash that isn't one.
    toWrite.forEach((row) => tracker.markSaved(row, back.has(row.id) ? back.get(row.id) : null));
  }

  if (clashes.length > 0) throw new SaveClash(table, clashes);
  return { written: toWrite.length + removed.length };
}
