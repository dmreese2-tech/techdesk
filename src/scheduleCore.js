// Schedule rules with no React and no browser in them.
//
// These live apart from shared.jsx for one reason: the server side (calendar
// feed, reminder emails) has to read a schedule entry exactly the way the app
// does, and a Supabase function cannot import a .jsx file full of icons. The
// app still imports all of this from shared.jsx, which re-exports it.

export function addMinutesToTime(hhmm, minutes) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const total = ((h * 60 + m + minutes) % 1440 + 1440) % 1440;
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// SCHEDULE ENTRIES — the shape after Calls folded in, and how to read the two
// shapes that exist on disk.
//
// `attendance` named two unrelated things: who is CALLED (roster ids, on the
// schedule entry) and whether someone TURNED UP (present/absent, on a call
// slot). After the merge both live on the same object, so they are now
// `called` and `roll`. Old rows keep working — normalizeEntry reads either,
// and is idempotent, so running it over already-migrated data is harmless.
//
// A call slot's `filledBy` was one person for the whole call. That is exactly
// a sign-up with no times on it, so it converts without inventing anything.
// ---------------------------------------------------------------------------
export const ROSTER_KEYS = ['crew', 'actors', 'musicians', 'staff'];

export function emptyCalled() {
  return { crew: [], actors: [], musicians: [], staff: [] };
}

export function normalizeSlot(slot, index) {
  const id = slot.id || `slot-${index}`;
  if (Array.isArray(slot.signups)) {
    return {
      id,
      personType: slot.personType || 'crew',
      role: slot.role || '',
      needed: Math.max(0, Number(slot.needed) || 0),
      // Spread first: the sign-up RPC (migration 24) stamps `addedBy` on
      // sign-ups entered on somebody else's behalf, and rebuilding this object
      // from a fixed field list would drop it on the very next render — the
      // server would hold the record and the screen would never show it.
      signups: slot.signups
        .filter((s) => s && s.personId)
        .map((s, i) => ({ ...s, id: s.id || `${id}-su${i}`, personId: s.personId, from: s.from || '', to: s.to || '' })),
    };
  }
  return {
    id,
    personType: slot.personType || 'crew',
    role: slot.role || '',
    needed: 1,
    signups: slot.filledBy ? [{ id: `${id}-su0`, personId: slot.filledBy, from: '', to: '' }] : [],
  };
}

export function normalizeEntry(entry) {
  if (!entry) return null;
  const calledSrc = entry.called || entry.attendance || {};
  const called = emptyCalled();
  ROSTER_KEYS.forEach((k) => {
    called[k] = [...(calledSrc[k] || [])];
  });

  const roll = { ...(entry.roll || {}) };
  // Legacy per-slot attendance was a roll mark keyed by slot; re-key it to the
  // person, since one person can hold two slots and is still one body to mark.
  if (!entry.roll) {
    (entry.slots || []).forEach((slot) => {
      if (slot.filledBy && slot.attendance && slot.attendance !== 'pending') roll[slot.filledBy] = slot.attendance;
    });
  }

  return {
    ...entry,
    called,
    roll,
    location: entry.location || '',
    sceneIds: [...(entry.sceneIds || [])],
    breaks: [...(entry.breaks || [])],
    openSignup: entry.openSignup === undefined ? false : !!entry.openSignup,
    slots: (entry.slots || []).map(normalizeSlot),
    attendance: undefined,
  };
}

export function normalizeSchedule(schedule) {
  return (schedule || []).map(normalizeEntry).filter(Boolean);
}

export function toMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = String(hhmm).split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function fromMinutes(total) {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

// The window a call actually occupies: start, through duration plus breaks. A
// call running past midnight counts past 1440 rather than wrapping, so every
// comparison downstream stays ordinary arithmetic.
export function entryWindow(entry) {
  const start = toMinutes(entry.time);
  if (start === null) return null;
  const breaks = (entry.breaks || []).reduce((s, b) => s + (Number(b.durationMinutes) || 0), 0);
  return { start, end: start + (Number(entry.durationMinutes) || 0) + breaks };
}

// A sign-up with no times of its own means "the whole call" — the common case,
// and the one that must not require typing two clock times to express.
export function signupSpan(signup, win) {
  const from = toMinutes(signup.from);
  const to = toMinutes(signup.to);
  let a = from === null ? win.start : from;
  let b = to === null ? win.end : to;
  if (win.end > 1440 && a < win.start) a += 1440;
  if (win.end > 1440 && b <= a) b += 1440;
  a = Math.max(a, win.start);
  b = Math.min(b, win.end);
  return b > a ? { from: a, to: b } : null;
}

// Everyone attached to this entry, called or signed up. Roll is taken against
// this rather than against slots: one person holding two slots is still one
// person to mark present.
export function attachedPersonIds(entry) {
  const ids = new Set();
  const called = entry.called || entry.attendance || {};
  ROSTER_KEYS.forEach((k) => (called[k] || []).forEach((id) => ids.add(id)));
  (entry.slots || []).forEach((slot) => (slot.signups || []).forEach((s) => s.personId && ids.add(s.personId)));
  return ids;
}
