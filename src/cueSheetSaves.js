import { writeRowChanges } from './rowWrites.js';

// Which shows' cue sheets need writing.
//
// The dashboard saves after every change to cueSheets, and that includes the
// load itself and every refresh after someone else's edit. Each save used to
// delete and rewrite every show's cues, so simply opening the app rewrote them
// all, and a load that came back short (see fetchAll.js) deleted the rest.
//
// This remembers each show's cue list as it was last loaded or saved, and
// reports only the shows whose list is a different one now. Compared by
// identity, the same way savedModules is for show items: the run of show
// editor replaces a show's list when it edits it and leaves every other show's
// list alone. No React or Supabase in here, so it can be tested on its own.
export function createCueSheetTracker() {
  const saved = new Map();
  return {
    // A fresh load is the truth: forget what we thought we had written.
    remember(cueSheets) {
      saved.clear();
      Object.entries(cueSheets || {}).forEach(([showId, cues]) => saved.set(showId, cues));
    },
    changed(cueSheets) {
      return Object.entries(cueSheets || {}).filter(([showId, cues]) => {
        if (saved.has(showId)) return saved.get(showId) !== cues;
        // A show with no cues loaded or saved yet. An empty list would only
        // delete, and nothing of ours is there to delete.
        return (cues || []).length > 0;
      });
    },
    markSaved(showId, cues) {
      saved.set(showId, cues);
    },
  };
}

// Two cues in one department with the same number. The database refuses that
// whatever the order of writes, so say so before writing anything.
export class CueNumberClash extends Error {
  constructor(dept, num) {
    super(`Two ${dept} cues are both numbered ${num}. Change one of them, then save again.`);
    this.name = 'CueNumberClash';
    this.dept = dept;
    this.num = num;
  }
}

export function findCueNumberClash(rows) {
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.dept}\u0000${row.num}`;
    if (seen.has(key)) return { dept: row.dept, num: row.num };
    seen.add(key);
  }
  return null;
}

// Numbers no real cue uses, to park renumbered cues on for a moment.
const PARK_BASE = -1000000;

// Saves one show's cue sheet. Only the cues added, changed or removed are
// written (rowWrites.js).
//
// Before migration 36 the database checks (show, department, number) one row
// at a time, so swapping two cues' numbers is refused halfway through the
// write. The old way round that deleted the show's whole sheet and inserted it
// again in two calls, and if the second call failed the show had no cues at
// all. Now the cues being written are first parked on numbers nothing uses,
// then given their real numbers. Nothing is deleted except the cues the person
// removed, so a failure part way leaves every cue in the database, and the
// save banner's Try again finishes the job.
export async function writeCueSheet(client, tracker, rows) {
  const clash = findCueNumberClash(rows);
  if (clash) throw new CueNumberClash(clash.dept, clash.num);
  const options = { stamp: 'optional' };
  try {
    return await writeRowChanges(client, 'cues', tracker, rows, options);
  } catch (error) {
    if (error?.code !== '23505') throw error;
    const { added, changed } = tracker.diff(rows);
    const moving = new Set([...added.map((r) => r.id), ...changed.map((c) => c.row.id)]);
    if (moving.size === 0) throw error;
    let k = 0;
    const parked = rows.map((r) => (moving.has(r.id) ? { ...r, num: PARK_BASE - k++ } : r));
    await writeRowChanges(client, 'cues', tracker, parked, options);
    return writeRowChanges(client, 'cues', tracker, rows, options);
  }
}

export function isCueClash(error) {
  return error instanceof CueNumberClash || error?.name === 'CueNumberClash';
}
