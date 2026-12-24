// =============================================================================
// What changed since the last load or save, row by row.
//
// The app used to save a whole list whenever any item in it changed, and once
// more on every load. Whoever saved last then wrote their copy over every row,
// including rows somebody else had just edited. A tracker remembers each row
// as the database last had it, with the updated_at the database gave it, so a
// save can write only the rows this person changed, delete only the ones they
// removed, and notice when someone else changed a row first.
// =============================================================================

// JSON with object keys in a fixed order, so two copies of the same row compare
// equal however their keys happen to be ordered (Postgres returns jsonb keys in
// its own order, and an edited object keeps the order the app built it in).
export function stableStringify(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function sameRow(a, b) {
  return stableStringify(a) === stableStringify(b);
}

// One tracker per list the app saves as a unit: one roster, one show's props,
// one show's cue sheet. Rows are the shapes written to the database (the
// *JsToRow output), each with an `id`.
export function createRowTracker() {
  // id -> { text, updatedAt }. updatedAt is null when we don't know it, which
  // turns off the clash check for that row until the next load.
  const known = new Map();

  const tracker = {
    // A fresh load: forget everything and remember exactly what came back.
    // entries: [{ row, updatedAt }]
    reset(entries) {
      known.clear();
      entries.forEach(({ row, updatedAt }) => known.set(row.id, { text: stableStringify(row), updatedAt: updatedAt ?? null }));
    },

    // The server changed some rows without a full load (a sign-up through an
    // RPC, say). Take those as the new baseline so they aren't saved back.
    // Rows that already match keep their updatedAt.
    accept(rows) {
      rows.forEach((row) => {
        const text = stableStringify(row);
        const was = known.get(row.id);
        if (!was || was.text !== text) known.set(row.id, { text, updatedAt: null });
      });
    },

    // What a save of `rows` needs to do.
    //   added:   rows the database doesn't have yet
    //   changed: [{ row, seenUpdatedAt }] rows that differ from the last load or save
    //   removed: ids the database has that are no longer in the list
    diff(rows) {
      const added = [];
      const changed = [];
      const present = new Set();
      rows.forEach((row) => {
        present.add(row.id);
        const was = known.get(row.id);
        if (!was) added.push(row);
        else if (was.text !== stableStringify(row)) changed.push({ row, seenUpdatedAt: was.updatedAt });
      });
      const removed = [...known.keys()].filter((id) => !present.has(id));
      return { added, changed, removed };
    },

    markSaved(row, updatedAt) {
      known.set(row.id, { text: stableStringify(row), updatedAt: updatedAt ?? null });
    },

    forget(id) {
      known.delete(id);
    },

    has(id) {
      return known.has(id);
    },

    get size() {
      return known.size;
    },
  };
  return tracker;
}

// A family of trackers keyed by scope: one per roster kind, one per show and
// module, one per show's cue sheet.
export function createTrackerSet() {
  const trackers = new Map();
  return {
    get(key) {
      if (!trackers.has(key)) trackers.set(key, createRowTracker());
      return trackers.get(key);
    },
    clear() {
      trackers.clear();
    },
  };
}
