import { ROSTER_KEYS, isFullyCovered, normalizeEntry, slotShortfall } from './shared.jsx';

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
