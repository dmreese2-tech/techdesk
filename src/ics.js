import { entryWindow } from './scheduleCore.js';

// ---------------------------------------------------------------------------
// ICS — turn schedule entries into a calendar file any calendar app opens.
//
// Plain JS with no React and no browser APIs beyond Intl, so the same code
// builds the one-call download in the app and, later, the subscription feed
// on the server.
//
// Schedule times in TechDesk are wall-clock ("6:00 PM") with no zone attached.
// A calendar needs a real instant, so the company's timezone turns one into
// the other here, in exactly one place, and the file carries UTC times. That
// keeps the file free of VTIMEZONE blocks and means a daylight-saving change
// can never shift a call.
// ---------------------------------------------------------------------------

export const DEFAULT_TIMEZONE = 'America/New_York';

const DAY_MS = 86400000;

// How far this zone is from UTC at a given instant, in minutes (east positive).
function offsetMinutes(utcMs, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asIfUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

// "2026-12-05" + "18:00" in America/New_York -> the UTC instant, in ms.
//
// Two wall-clock times are awkward once a year, and both follow the iCalendar
// standard (RFC 5545) rather than guessing:
//   - a time that does not exist (2:30 on the spring-forward night) is read
//     with the offset in force before the change;
//   - a time that happens twice (1:30 on the fall-back night) is the first one.
export function zonedToUtcMs(dateStr, timeStr, tz) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi] = timeStr.split(':').map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const before = offsetMinutes(naive - DAY_MS, tz);
  const after = offsetMinutes(naive + DAY_MS, tz);
  const valid = [...new Set([before, after])]
    .map((off) => naive - off * 60000)
    .filter((utc) => offsetMinutes(utc, tz) === (naive - utc) / 60000);
  return valid.length === 0 ? naive - before * 60000 : Math.min(...valid);
}

// ---- RFC 5545 text rules -----------------------------------------------------

export function escapeText(s) {
  return String(s == null ? '' : s)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function utf8Length(ch) {
  const c = ch.codePointAt(0);
  return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
}

// Lines may not exceed 75 octets; longer ones continue on the next line after
// one space. Measured in bytes and never split inside a character, because an
// em dash or an accented name cut in half is a corrupt file.
export function foldLine(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = utf8Length(ch);
    if (bytes + b > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // the leading space on a continuation line counts
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

function utcStamp(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function dateStamp(dateStr) {
  return dateStr.replace(/-/g, '');
}

function nextDay(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const n = new Date(Date.UTC(y, m - 1, d) + DAY_MS);
  return `${n.getUTCFullYear()}-${pad(n.getUTCMonth() + 1)}-${pad(n.getUTCDate())}`;
}

// ---- events ------------------------------------------------------------------

export const UID_DOMAIN = 'techdesk.upstage.systems';

// One schedule entry -> one calendar event, or null if it has no date.
//
// The UID depends only on the show and the entry. That is what lets a calendar
// update an event when the call moves instead of piling up a second copy, and
// it means a single downloaded call and the subscription feed describe the
// same event, so adding one after the other does not duplicate it.
//
// An entry with no start time becomes an all-day event rather than being
// dropped or invented a time: the date is real, the hour is not known.
export function eventForEntry({ show, entry, tz, roles, location, url }) {
  if (!entry || !entry.date) return null;
  const summary = `${entry.label || 'Call'} — ${show.title}`;
  const description = [
    `Show: ${show.title}`,
    roles && roles.length ? `Your position${roles.length === 1 ? '' : 's'}: ${roles.join(', ')}` : '',
    entry.notes ? `Notes: ${entry.notes}` : '',
    url ? `Open in Tech Desk: ${url}` : '',
  ].filter(Boolean).join('\n');
  const base = { uid: `${show.id}-${entry.id}@${UID_DOMAIN}`, summary, description, location: location || entry.location || '' };

  const win = entryWindow(entry);
  if (!win) return { ...base, allDay: true, date: entry.date };

  const startMs = zonedToUtcMs(entry.date, entry.time, tz);
  // A call with no length still needs to be something you can see and tap in a
  // calendar; an hour is the least surprising stand-in.
  const minutes = win.end - win.start > 0 ? win.end - win.start : 60;
  return { ...base, allDay: false, startMs, endMs: startMs + minutes * 60000 };
}

export function buildCalendar({ name, events, nowMs }) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Upstage Systems//Tech Desk//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name || 'Tech Desk')}`,
  ];
  (events || []).filter(Boolean).forEach((ev) => {
    lines.push('BEGIN:VEVENT', `UID:${ev.uid}`, `DTSTAMP:${utcStamp(nowMs)}`);
    if (ev.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${dateStamp(ev.date)}`, `DTEND;VALUE=DATE:${dateStamp(nextDay(ev.date))}`);
    } else {
      lines.push(`DTSTART:${utcStamp(ev.startMs)}`, `DTEND:${utcStamp(ev.endMs)}`);
    }
    lines.push(`SUMMARY:${escapeText(ev.summary)}`);
    if (ev.location) lines.push(`LOCATION:${escapeText(ev.location)}`);
    if (ev.description) lines.push(`DESCRIPTION:${escapeText(ev.description)}`);
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

// ---- small helpers the app needs around the file ------------------------------

// "1776-load-in-2026-12-05.ics": readable in a downloads folder, safe on any
// filesystem. Falls back to "call" if the title has nothing usable in it.
export function icsFilename(show, entry) {
  const slug = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const parts = [slug(show && show.title), slug(entry && entry.label), entry && entry.date].filter(Boolean);
  return `${parts.length ? parts.join('-') : 'call'}.ics`;
}

// The zones offered in Settings. Names, not abbreviations: see migration 27.
// A company already on some other valid zone keeps it; the picker adds it.
export const COMMON_TIMEZONES = [
  { id: 'America/New_York', label: 'Eastern — New York' },
  { id: 'America/Chicago', label: 'Central — Chicago' },
  { id: 'America/Denver', label: 'Mountain — Denver' },
  { id: 'America/Phoenix', label: 'Mountain, no daylight saving — Phoenix' },
  { id: 'America/Los_Angeles', label: 'Pacific — Los Angeles' },
  { id: 'America/Anchorage', label: 'Alaska — Anchorage' },
  { id: 'Pacific/Honolulu', label: 'Hawaii — Honolulu' },
  { id: 'America/Toronto', label: 'Eastern — Toronto' },
  { id: 'America/Vancouver', label: 'Pacific — Vancouver' },
  { id: 'Europe/London', label: 'London' },
  { id: 'Europe/Paris', label: 'Central Europe — Paris' },
  { id: 'Australia/Sydney', label: 'Sydney' },
];

// What time it is there right now, "3:12 PM", so the person picking a zone can
// see at a glance that it is the right one. Empty if the zone is not one the
// browser recognises.
export function nowInZone(tz, nowMs) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(nowMs));
  } catch {
    return '';
  }
}
