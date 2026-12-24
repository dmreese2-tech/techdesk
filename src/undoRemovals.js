// =============================================================================
// Undo for removals.
//
// Every Remove button in the app takes an item out of a list in one tap, with
// no check, and the save follows a moment later. On a phone that loses work to
// a slip. Rather than change each of the many Remove buttons, the dashboard
// compares each list before and after a change the person made, and when items
// went missing it offers Undo, which puts them back where they were.
//
// Putting an item back is an ordinary edit: the next save writes it again as a
// new row, with the same id, so it doesn't matter whether the removal had
// already been saved.
// =============================================================================

// The lists inside a show that Undo covers: everything a person adds and
// removes by hand. The schedule is left out because its entries carry
// sign-ups that only the server may write.
export const SHOW_LISTS = {
  acts: 'scene',
  characters: 'character',
  choreography: 'number',
  costumes: 'costume',
  props: 'prop',
  setPieces: 'set piece',
  soundEffects: 'sound effect',
  links: 'link',
};

const idsOf = (list) => new Set((list || []).map((x) => x && x.id).filter((id) => id !== undefined && id !== null));

// Items of `prev` whose ids are not in `next`, each with the index it had.
export function removedFrom(prev, next) {
  if (!Array.isArray(prev) || !Array.isArray(next) || prev === next) return [];
  const still = idsOf(next);
  const out = [];
  prev.forEach((item, index) => {
    if (item && item.id !== undefined && item.id !== null && !still.has(item.id)) out.push({ item, index });
  });
  return out;
}

// What a person removed from the shows, list by list. Shows that were removed
// whole are not covered: removing a show has its own confirmation, and its
// cues and items go with it in the database.
export function removedFromShows(prevShows, nextShows) {
  if (!Array.isArray(prevShows) || !Array.isArray(nextShows) || prevShows === nextShows) return [];
  const before = new Map(prevShows.map((s) => [s.id, s]));
  const out = [];
  nextShows.forEach((show) => {
    const was = before.get(show.id);
    if (!was || was === show) return;
    Object.entries(SHOW_LISTS).forEach(([field, noun]) => {
      const gone = removedFrom(was[field], show[field]);
      if (gone.length) out.push({ showId: show.id, field, noun, gone });
    });
  });
  return out;
}

// What a person removed from the cue sheets, show by show. Cue sheets are
// keyed by show id; a sheet that disappeared whole is not covered, since that
// only happens when its show goes, which asks first.
export function removedFromCueSheets(prevSheets, nextSheets) {
  if (!prevSheets || !nextSheets || prevSheets === nextSheets) return [];
  const out = [];
  Object.keys(nextSheets).forEach((showId) => {
    const was = prevSheets[showId];
    const now = nextSheets[showId];
    if (!was || was === now) return;
    const gone = removedFrom(was, now);
    if (gone.length) out.push({ showId, gone });
  });
  return out;
}

// Puts removed items back into `list`, each at the index it had, skipping any
// that are already there again.
export function putBack(list, gone) {
  const out = (list || []).slice();
  const present = idsOf(out);
  [...gone].sort((a, b) => a.index - b.index).forEach(({ item, index }) => {
    if (present.has(item.id)) return;
    out.splice(Math.min(index, out.length), 0, item);
    present.add(item.id);
  });
  return out;
}

// Puts removed items back into one list of one show.
export function putBackInShows(shows, { showId, field, gone }) {
  return (shows || []).map((s) => (s.id === showId ? { ...s, [field]: putBack(s[field], gone) } : s));
}

// Puts removed cues back into one show's cue sheet.
export function putBackInCueSheets(sheets, { showId, gone }) {
  return { ...(sheets || {}), [showId]: putBack((sheets || {})[showId], gone) };
}

function nameOf(item) {
  const n = item && (item.name || item.title || item.description || item.label || item.cue);
  return typeof n === 'string' && n.trim() ? n.trim() : null;
}

// "Removed “Teacup”." / "Removed 3 props."
export function removalMessage(gone, noun) {
  if (gone.length === 1) {
    const name = nameOf(gone[0].item);
    return name ? `Removed “${name.length > 40 ? `${name.slice(0, 39)}…` : name}”.` : `Removed a ${noun}.`;
  }
  return `Removed ${gone.length} ${noun}s.`;
}
