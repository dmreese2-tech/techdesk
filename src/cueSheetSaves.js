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
