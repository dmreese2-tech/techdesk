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

// A sign-up on an approval call (`requireApproval`) is held as status
// 'pending' until a schedule editor confirms it (migration 31). Absent status
// means confirmed, which is every sign-up that existed before approval did.
// Pending sign-ups are not on the call yet: they cover nothing, get no
// reminder, and appear on no calendar.
export function isPendingSignup(signup) {
  return !!signup && signup.status === 'pending';
}

export function confirmedSignups(slot) {
  return (slot.signups || []).filter((s) => !isPendingSignup(s));
}

export function pendingSignups(slot) {
  return (slot.signups || []).filter(isPendingSignup);
}

// Sign-ups on this entry waiting for a decision, with where they sit.
export function pendingApprovals(entry) {
  const out = [];
  (entry.slots || []).forEach((slot) => pendingSignups(slot).forEach((signup) => out.push({ slot, signup })));
  return out;
}

// Confirmed sign-ups that have asked someone to cover them.
export function coverRequests(entry) {
  const out = [];
  (entry.slots || []).forEach((slot) =>
    confirmedSignups(slot).forEach((signup) => {
      if (signup.coverRequested) out.push({ slot, signup });
    })
  );
  return out;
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
    requireApproval: !!entry.requireApproval,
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
  (entry.slots || []).forEach((slot) => confirmedSignups(slot).forEach((s) => s.personId && ids.add(s.personId)));
  return ids;
}

// ---------------------------------------------------------------------------
// COVERAGE — the point of the merge.
//
// A slot is not a seat one person fills, it is a requirement: `needed` people
// holding this role for the length of the call. Two half-day sign-ups cover
// one needed body as well as one all-day sign-up does, so the answer is not a
// headcount but a set of time segments, each with what it has and what it
// wants. This is what lets nine people sign up for a call that needs six.
// ---------------------------------------------------------------------------
export function slotCoverage(entry, slot) {
  const win = entryWindow(entry);
  if (!win) return [];
  const need = Math.max(0, Number(slot.needed) || 0);
  const spans = confirmedSignups(slot).map((s) => signupSpan(s, win)).filter(Boolean);

  const marks = new Set([win.start, win.end]);
  spans.forEach((s) => {
    marks.add(s.from);
    marks.add(s.to);
  });
  const points = [...marks].sort((a, b) => a - b);

  const segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    if (to <= from) continue;
    segments.push({ from, to, have: spans.filter((s) => s.from <= from && s.to >= to).length, need });
  }

  // Adjacent segments with the same headcount are one stretch, not two.
  // Without this a call with three staggered sign-ups reads as five bars
  // saying the same thing, which is how a real shortfall gets lost.
  const merged = [];
  segments.forEach((seg) => {
    const last = merged[merged.length - 1];
    if (last && last.have === seg.have && last.to === seg.from) last.to = seg.to;
    else merged.push({ ...seg });
  });
  return merged;
}

export function slotShortfall(entry, slot) {
  return slotCoverage(entry, slot).filter((s) => s.have < s.need);
}

export function isFullyCovered(entry, slot) {
  return slotShortfall(entry, slot).length === 0;
}

// Positions on this entry that still need people, by role name, de-duplicated
// and in slot order: ["Light Op", "Deck"]. A slot is "open" when any stretch
// of it is short — the same test the sign-up sheet uses, so a list built from
// this never promises a position the sheet then says is full.
export function openRolesFor(entry) {
  const roles = [];
  (entry.slots || []).forEach((slot) => {
    if (!isFullyCovered(entry, slot) && slotShortfall(entry, slot).length > 0) {
      const role = (slot.role || '').trim() || 'Open position';
      if (!roles.includes(role)) roles.push(role);
    }
  });
  return roles;
}

// "Dec 3" for a YYYY-MM-DD. Read and formatted as UTC so the answer is the same
// on a phone in any time zone and on a server that runs in UTC.
export function formatShortDate(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// "6:30 PM" for "18:30".
export function formatTime12h(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}
