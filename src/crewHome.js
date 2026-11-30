import { ROSTER_KEYS, addMinutesToTime, isFullyCovered, normalizeEntry, slotShortfall } from './shared.jsx';

// ---------------------------------------------------------------------------
// CREW HOME — the questions a crew member opens the app to ask, across every
// production the company is running:
//
//   "What am I on, and when's the next one?"
//   "What's short-handed that I could cover?"
//
// The Schedule screen answers both, but one show at a time and behind a show
// picker. Crew do not think in shows; they think in dates. So this flattens
// every show's schedule into two date-ordered lists.
//
// Pure functions, no React, so the rules are testable without a browser.
// ---------------------------------------------------------------------------

function sortKey(item) {
  return `${item.entry.date || ''} ${item.entry.time || ''}`;
}

// Called for the entry — ticked on the call sheet.
function calledFor(entry, personIds) {
  const called = entry.called || {};
  return ROSTER_KEYS.some((k) => (called[k] || []).some((id) => personIds.has(id)));
}

// Signed themselves up for a position.
function signedUpFor(entry, personIds) {
  return (entry.slots || []).some((slot) => (slot.signups || []).some((s) => personIds.has(s.personId)));
}

// Positions on this entry that still need people, by role name, de-duplicated
// and in slot order: ["Light Op", "Deck"]. A slot is "open" when any stretch
// of it is short — the same test the sign-up sheet uses, so the list never
// promises a position the sheet then says is full.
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

// shows: [{id, title, schedule}]; personIds: Set of the account's roster ids.
// Past entries are dropped: this is a "what's coming" screen, and the full
// Schedule keeps the record. Entries with no date are dropped too — there is
// nothing to put on a calendar — and the stage manager sees them on Schedule.
export function crewBuckets({ shows, personIds, todayStr }) {
  const mine = [];
  const open = [];
  (shows || []).forEach((show) => {
    (show.schedule || []).forEach((raw) => {
      const entry = normalizeEntry(raw);
      if (!entry || !entry.date || entry.date < todayStr) return;
      const called = calledFor(entry, personIds);
      const signedUp = signedUpFor(entry, personIds);
      if (called || signedUp) {
        mine.push({ show, entry, via: called ? 'called' : 'signed-up' });
        return;
      }
      if (entry.openSignup) {
        const roles = openRolesFor(entry);
        if (roles.length > 0) open.push({ show, entry, roles });
      }
    });
  });
  mine.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  open.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  return { mine, open, next: mine[0] || null };
}

// "Today", "Tomorrow", "In 3 days", or '' once it's far enough off that a date
// says it better. Whole-day arithmetic on the calendar dates, so a late-night
// call doesn't flip the label at midnight UTC.
export function whenLabel(dateStr, todayStr) {
  if (!dateStr || !todayStr) return '';
  const days = Math.round((Date.parse(dateStr + 'T00:00:00Z') - Date.parse(todayStr + 'T00:00:00Z')) / 86400000);
  if (Number.isNaN(days) || days < 0) return '';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 6) return `In ${days} days`;
  return '';
}

// Should this account get the crew home rather than the full dashboard?
// Yes only when we KNOW it is not a manager: admin answer is in, the write
// grants are in, and there are none. While anything is unknown the answer is
// no — better to show the familiar dashboard for a beat than to lock a
// stage manager into the phone view.
export function isCrewOnly({ isAdmin, canWrite, canManageRoster }) {
  if (isAdmin !== false) return false;
  if (!canWrite || canManageRoster) return false;
  const anyShowGrant = Object.values(canWrite.byShow || {}).some((mods) => mods && mods.size > 0);
  const anyInventory = canWrite.inventoryCategories && canWrite.inventoryCategories.size > 0;
  return !anyShowGrant && !anyInventory;
}

// ---------------------------------------------------------------------------
// OFFLINE COPY
//
// Backstage is where phone signal goes to die. When the app can't reach the
// server it can still show the person's own upcoming calls from a small copy
// saved on the device the last time it loaded. Deliberately minimal — date,
// time, title, place, their roles — because it sits on the phone: no rosters,
// no contact details, no one else's availability. It is wiped on sign-out.
// ---------------------------------------------------------------------------

export const OFFLINE_VERSION = 1;

// The positions this person signed up for on an entry ("Deck", "Light Op").
export function rolesFor(entry, personIds) {
  const roles = [];
  (entry.slots || []).forEach((slot) => {
    if ((slot.signups || []).some((s) => personIds.has(s.personId))) {
      const role = (slot.role || '').trim();
      if (role && !roles.includes(role)) roles.push(role);
    }
  });
  return roles;
}

export function snapshotFromBuckets({ mine, personName, userId, orgId, nowIso, personIds }) {
  return {
    v: OFFLINE_VERSION,
    orgId: orgId || '',
    userId: userId || '',
    personName: personName || '',
    savedAt: nowIso,
    calls: (mine || []).map(({ show, entry, via }) => {
      const breaks = (entry.breaks || []).reduce((sum, b) => sum + (Number(b.durationMinutes) || 0), 0);
      const total = (Number(entry.durationMinutes) || 0) + breaks;
      return {
        showTitle: show.title || '',
        date: entry.date,
        time: entry.time || '',
        endTime: entry.time && total > 0 ? addMinutesToTime(entry.time, total) : '',
        label: entry.label || '',
        location: entry.location || '',
        roles: rolesFor(entry, personIds || new Set()),
        via,
      };
    }),
  };
}

// Anything unreadable, from another version, or the wrong shape is "no copy":
// showing half-understood data on a call sheet is worse than showing none.
export function parseSnapshot(raw) {
  try {
    const snap = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!snap || snap.v !== OFFLINE_VERSION || !Array.isArray(snap.calls) || typeof snap.savedAt !== 'string') return null;
    const calls = snap.calls.filter((c) => c && typeof c.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.date));
    return { ...snap, calls };
  } catch {
    return null;
  }
}

// What to show now: calls that haven't happened, soonest first. The copy may be
// days old, so "upcoming" is judged against today, not against when it was saved.
export function upcomingFromSnapshot(snap, todayStr) {
  return ((snap && snap.calls) || [])
    .filter((c) => c.date >= todayStr)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export function savedAgo(savedAtIso, nowMs) {
  const t = Date.parse(savedAtIso);
  if (Number.isNaN(t)) return 'at an unknown time';
  const mins = Math.max(0, Math.floor((nowMs - t) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

// Should the "install the app" banner show on the Open calls tab?
// Only where it can help and only once: a phone-width screen, not already
// installed, not dismissed before, and a way to actually install — the browser
// offered a prompt, or it is iOS (where the instruction is the install). On a
// desktop browser with no prompt there is nothing useful to say, so say nothing.
export function shouldNudgeInstall({ standalone, narrow, dismissed, canPrompt, ios }) {
  if (standalone || dismissed || !narrow) return false;
  return !!(canPrompt || ios);
}
