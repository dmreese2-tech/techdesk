// ---------------------------------------------------------------------------
// AVAILABILITY — the rules, with no React in them.
//
// A row says one of two things about a person for a stretch of dates:
//   unavailable — "I cannot work then"          (a conflict)
//   available   — "I have looked; I am free"    (so silence can be told apart
//                                                from "free")
// A row covers startDate..endDate inclusive, optionally only on certain
// weekdays (0 = Sunday .. 6 = Saturday, as Date.getDay), optionally only
// between startTime and endTime on those days. No times means all day.
//
// Everything is compared as ABSOLUTE MINUTES — whole days since 1970 times
// 1440, plus minutes into the day. That makes a call that runs past midnight,
// a conflict that spans a month boundary, and a sign-up for the second half of
// a call all the same arithmetic: two half-open intervals, do they overlap.
//
// The call's own window comes from scheduleCore.js (entryWindow, signupSpan) rather
// than being re-derived, so "how long is this call" has one answer in the app.
// ---------------------------------------------------------------------------
import { entryWindow, signupSpan, toMinutes, formatTime12h, formatShortDate, ROSTER_KEYS } from './scheduleCore.js';

const DAY = 1440;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// --- dates ------------------------------------------------------------------
// 'YYYY-MM-DD' <-> whole days since 1970, in UTC so a daylight-saving change
// can never make a day 23 or 25 hours long.
export function dayNumber(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}
export function dateFromDayNumber(n) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}
export function weekdayOf(dateStr) {
  return new Date(dayNumber(dateStr) * 86400000).getUTCDay();
}

// --- rows -------------------------------------------------------------------
// A row as the database stores it comes back with 'HH:MM:SS' times; the app
// works in 'HH:MM'. Normalised once, here.
export function hhmm(t) {
  if (!t) return '';
  const s = String(t);
  return s.length >= 5 ? s.slice(0, 5) : s;
}

export function normalizeRow(row) {
  if (!row) return null;
  const weekdays = Array.isArray(row.weekdays) && row.weekdays.length > 0
    ? [...new Set(row.weekdays.map(Number))].filter((n) => n >= 0 && n <= 6).sort((a, b) => a - b)
    : null;
  return {
    id: row.id,
    orgId: row.orgId,
    personId: row.personId,
    kind: row.kind === 'available' ? 'available' : 'unavailable',
    startDate: String(row.startDate || '').slice(0, 10),
    endDate: String(row.endDate || row.startDate || '').slice(0, 10),
    startTime: hhmm(row.startTime),
    endTime: hhmm(row.endTime),
    weekdays,
    reason: row.reason || '',
  };
}

// '' when the row is fine, otherwise the sentence to show the person. The
// database enforces the same rules with CHECK constraints; this is so they hear
// about it before the round trip.
export function validateRow(row) {
  if (!row.startDate) return 'Pick a start date.';
  if (!row.endDate) return 'Pick an end date.';
  if (row.endDate < row.startDate) return 'The end date is before the start date.';
  const hasFrom = !!row.startTime;
  const hasTo = !!row.endTime;
  if (hasFrom !== hasTo) return 'Give both a start and an end time, or leave both blank for all day.';
  if (hasFrom && toMinutes(row.endTime) <= toMinutes(row.startTime)) {
    return 'The end time must be after the start time. For a night that runs past midnight, add the next day as its own entry.';
  }
  if (row.weekdays && row.weekdays.length > 0) {
    const days = dayNumber(row.endDate) - dayNumber(row.startDate) + 1;
    const hit = [...Array(Math.min(days, 7)).keys()].some((i) =>
      row.weekdays.includes(weekdayOf(dateFromDayNumber(dayNumber(row.startDate) + i)))
    );
    if (!hit) return 'None of the chosen weekdays fall between those dates.';
  }
  if ((row.reason || '').length > 500) return 'Keep the reason under 500 characters.';
  return '';
}

// Does this row apply on this calendar day (ignoring time of day)?
export function rowCoversDate(row, dateStr) {
  if (dateStr < row.startDate || dateStr > row.endDate) return false;
  if (!row.weekdays || row.weekdays.length === 0) return true;
  return row.weekdays.includes(weekdayOf(dateStr));
}

// The absolute-minute intervals this row occupies inside [lo, hi). Walks only
// the days the query window touches, so a row spanning a year costs nothing.
export function rowIntervals(row, lo, hi) {
  const out = [];
  const from = row.startTime ? toMinutes(row.startTime) : 0;
  const to = row.endTime ? toMinutes(row.endTime) : DAY;
  const firstDay = Math.floor(lo / DAY);
  const lastDay = Math.floor((hi - 1) / DAY);
  for (let d = firstDay; d <= lastDay; d++) {
    if (!rowCoversDate(row, dateFromDayNumber(d))) continue;
    const a = Math.max(d * DAY + from, lo);
    const b = Math.min(d * DAY + to, hi);
    if (b > a) out.push({ from: a, to: b });
  }
  return out;
}

// --- merging ----------------------------------------------------------------
function mergeIntervals(list) {
  const sorted = list.map((i) => ({ ...i })).sort((a, b) => a.from - b.from);
  const out = [];
  sorted.forEach((i) => {
    const last = out[out.length - 1];
    if (last && i.from <= last.to) last.to = Math.max(last.to, i.to);
    else out.push(i);
  });
  return out;
}
function covers(intervals, lo, hi) {
  const m = mergeIntervals(intervals);
  return m.some((i) => i.from <= lo && i.to >= hi);
}

// --- a call as an interval --------------------------------------------------
// The whole call, or — when a sign-up names its own times — just their part of
// it. null when the call has no date or start time, which a half-built entry
// can be: it conflicts with nothing because it is not anywhere yet.
export function callInterval(entry, signup) {
  if (!entry || !entry.date) return null;
  const win = entryWindow(entry);
  if (!win) return null;
  const base = dayNumber(entry.date) * DAY;
  if (!signup) return { from: base + win.start, to: base + win.end };
  const span = signupSpan(signup, win);
  return span ? { from: base + span.from, to: base + span.to } : null;
}

// --- conflicts for one person against one call ------------------------------
// Each hit: { row, from, to, minutes, wholeCall }. `signup` ({from,to}) narrows
// the question to the stretch of the call the person is actually offering.
export function conflictsFor(rows, personId, entry, signup) {
  const iv = callInterval(entry, signup);
  if (!iv) return [];
  const hits = [];
  (rows || []).forEach((row) => {
    if (row.personId !== personId || row.kind !== 'unavailable') return;
    const parts = rowIntervals(row, iv.from, iv.to);
    if (parts.length === 0) return;
    const minutes = parts.reduce((s, p) => s + (p.to - p.from), 0);
    hits.push({ row, from: parts[0].from, to: parts[parts.length - 1].to, minutes, wholeCall: covers(parts, iv.from, iv.to) });
  });
  return hits;
}

// conflict | clear | unknown, for one person on one call.
//   conflict — something they told us overlaps the call. `wholeCall` says
//              whether it takes the whole call or only part of it.
//   clear    — no conflict, and they have told us they are free for all of it.
//   unknown  — no conflict on file and nothing to say they looked.
// A conflict beats an "I'm free": the more specific, more recent worry wins
// over a broad reassurance.
export function statusForCall(rows, personId, entry) {
  const iv = callInterval(entry);
  if (!iv) return { status: 'unknown', conflicts: [], wholeCall: false };
  const conflicts = conflictsFor(rows, personId, entry);
  if (conflicts.length > 0) {
    const parts = conflicts.flatMap((c) => rowIntervals(c.row, iv.from, iv.to));
    return { status: 'conflict', conflicts, wholeCall: covers(parts, iv.from, iv.to) };
  }
  const free = (rows || [])
    .filter((r) => r.personId === personId && r.kind === 'available')
    .flatMap((r) => rowIntervals(r, iv.from, iv.to));
  return { status: covers(free, iv.from, iv.to) ? 'clear' : 'unknown', conflicts: [], wholeCall: false };
}

// Split a list of people three ways for the stage manager. `people` is
// [{ id, name, ... }]; each comes back with its status attached.
export function rollupForEntry(rows, entry, people) {
  const out = { conflict: [], clear: [], unknown: [] };
  (people || []).forEach((p) => {
    const s = statusForCall(rows, p.id, entry);
    out[s.status].push({ person: p, ...s });
  });
  const byName = (a, b) => String(a.person.name || '').localeCompare(String(b.person.name || ''));
  Object.values(out).forEach((l) => l.sort(byName));
  return out;
}

// Who to ask first for an open position: people who said they are free, then
// people who have not said, never people with a conflict. `exclude` is a set of
// ids already signed up.
export function suggestFor(rows, entry, candidates, exclude) {
  const skip = exclude || new Set();
  const rank = { clear: 0, unknown: 1 };
  return (candidates || [])
    .filter((p) => !skip.has(p.id))
    .map((p) => ({ person: p, status: statusForCall(rows, p.id, entry).status }))
    .filter((x) => x.status !== 'conflict')
    .sort((a, b) => rank[a.status] - rank[b.status] || String(a.person.name || '').localeCompare(String(b.person.name || '')));
}

// --- what the person already holds, on ANY show -----------------------------
// Other calls this person is on — required (`called`) or signed up for — that
// overlap the stretch in question. The same entry is skipped (two roles in one
// call is the stage manager's decision, not a double booking). `shows` is the
// whole company's list, because the point is the production down the hall.
export function commitmentsFor(shows, personId, entry, signup, selfShowId) {
  const iv = callInterval(entry, signup);
  if (!iv) return [];
  const out = [];
  (shows || []).forEach((show) => {
    (show.schedule || []).forEach((other) => {
      if (other.id === entry.id && show.id === selfShowId) return;
      const called = ROSTER_KEYS.some((k) => ((other.called || other.attendance || {})[k] || []).includes(personId));
      const mine = [];
      (other.slots || []).forEach((slot) =>
        (slot.signups || []).forEach((s) => {
          if (s.personId === personId && s.status !== 'pending') mine.push({ slot, signup: s });
        })
      );
      if (!called && mine.length === 0) return;
      const wholeIv = callInterval(other);
      if (!wholeIv) return;
      // Called people owe the whole call; a sign-up owes only its own stretch.
      const spans = called ? [wholeIv] : mine.map((m) => callInterval(other, m.signup)).filter(Boolean);
      const hit = spans.find((s) => s.from < iv.to && iv.from < s.to);
      if (hit) out.push({ show, entry: other, via: called ? 'called' : 'signup', from: hit.from, to: hit.to });
    });
  });
  return out.sort((a, b) => a.from - b.from);
}

// The one call the sign-up sheet makes before it commits anything.
export function signupCheck({ rows, shows, personId, entry, from, to, showId }) {
  const signup = { from: from || '', to: to || '' };
  const conflicts = conflictsFor(rows, personId, entry, signup);
  const doubleBooked = commitmentsFor(shows, personId, entry, signup, showId);
  return { conflicts, doubleBooked, any: conflicts.length > 0 || doubleBooked.length > 0 };
}

// --- the month grid ---------------------------------------------------------
// What a day looks like for one person, for colouring a calendar cell.
//   state: 'unavailable' | 'partial' | 'available' | ''
// `partial` is a conflict that does not take the whole day.
export function dayState(rows, personId, dateStr) {
  const day = dayNumber(dateStr);
  const lo = day * DAY;
  const hi = lo + DAY;
  const mine = (rows || []).filter((r) => r.personId === personId && rowCoversDate(r, dateStr));
  const bad = mine.filter((r) => r.kind === 'unavailable').flatMap((r) => rowIntervals(r, lo, hi));
  if (bad.length > 0) return { state: covers(bad, lo, hi) ? 'unavailable' : 'partial', rows: mine };
  const good = mine.filter((r) => r.kind === 'available').flatMap((r) => rowIntervals(r, lo, hi));
  return { state: good.length > 0 ? 'available' : '', rows: mine };
}

// --- words ------------------------------------------------------------------
export function describeRow(row) {
  const days = row.weekdays && row.weekdays.length > 0 && row.weekdays.length < 7
    ? row.weekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')
    : '';
  const dates = row.startDate === row.endDate
    ? formatShortDate(row.startDate)
    : `${formatShortDate(row.startDate)} – ${formatShortDate(row.endDate)}`;
  const time = row.startTime ? `${formatTime12h(row.startTime)} – ${formatTime12h(row.endTime)}` : 'All day';
  return [days ? `Every ${days}` : '', dates, time].filter(Boolean).join(' · ');
}

// "Tue Dec 1, 6:00 PM" from an absolute-minute stamp.
export function formatStamp(abs) {
  const day = Math.floor(abs / DAY);
  const mins = abs - day * DAY;
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  const dateStr = dateFromDayNumber(day);
  return `${WEEKDAY_SHORT[weekdayOf(dateStr)]} ${formatShortDate(dateStr)}, ${formatTime12h(`${h}:${m}`)}`;
}

// "Tue Dec 1, 6:00 PM – 10:00 PM", or with both stamps when it crosses midnight.
export function formatRange(from, to) {
  const dayOf = (abs) => Math.floor(abs / DAY);
  const clock = (abs) => {
    const mins = abs - dayOf(abs) * DAY;
    return formatTime12h(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  };
  return dayOf(from) === dayOf(to - 1) ? `${formatStamp(from)} – ${clock(to)}` : `${formatStamp(from)} – ${formatStamp(to)}`;
}
