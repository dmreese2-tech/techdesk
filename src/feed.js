// ---------------------------------------------------------------------------
// THE CALENDAR FEED — which calls belong in one person's calendar, as text.
//
// Pure: rows in, calendar text out. No React, no network, no clock of its own,
// so the Edge Function that serves it and the tests that pin it run the same
// code. Imports only other plain modules.
//
// A person's calendar holds every call they are called for or signed up for,
// on any show, in the company's time zone, from a couple of weeks back
// forward. A person linked to more than one roster record (crew AND cast, say)
// gets one calendar with each call once, not once per record.
// ---------------------------------------------------------------------------
import { attachedPersonIds, normalizeEntry } from './scheduleCore.js';
import { DEFAULT_TIMEZONE, buildCalendar, eventForEntry } from './ics.js';

// Roster record kind -> the key it has in an entry's `called` lists.
const CALLED_KEY = { crew: 'crew', actor: 'actors', musician: 'musicians', staff: 'staff' };

export const FEED_DAYS_BACK = 14;

const pad = (n) => String(n).padStart(2, '0');
function dateStr(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// "Main stage, 12 Elm St, Clifton, NJ 07011" — a venue by name, if the
// company has one with that name, else just what was typed. Venues are stored
// either as bare strings (older) or objects with an address.
export function placeText(venues, name) {
  const typed = String(name || '').trim();
  if (!typed) return '';
  const want = typed.toLowerCase();
  const v = (venues || [])
    .map((x) => (typeof x === 'string' ? { name: x } : x))
    .find((x) => x && String(x.name || '').trim().toLowerCase() === want);
  if (!v) return typed;
  const street = [v.address1, v.address2].filter(Boolean).join(', ');
  const region = [v.city, [v.state, v.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const address = [street, region].filter(Boolean).join(', ');
  return address ? `${typed}, ${address}` : typed;
}

// Position titles this person holds on this call: the slots they signed up
// for, plus the show assignment titles of any roster record they are called
// as. Titles in the order found, each once.
export function rolesForPerson({ entry, show, people }) {
  const mine = new Set(people.map((p) => p.id));
  const roles = [];
  const add = (r) => { const t = String(r || '').trim(); if (t && !roles.includes(t)) roles.push(t); };
  (entry.slots || []).forEach((slot) => {
    if ((slot.signups || []).some((s) => s.status !== 'pending' && mine.has(s.personId))) add(slot.role);
  });
  people.forEach((p) => {
    const key = CALLED_KEY[p.kind];
    if (!key || !((entry.called || {})[key] || []).includes(p.id)) return;
    (p.assignments || []).filter((a) => a.showId === show.id).forEach((a) => add(a.role || a.roleTitle));
  });
  return roles;
}

// shows:    [{ id, title }]
// items:    [{ id, show_id, data }]   schedule rows from show_items
// people:   the roster records linked to this account: [{ id, kind, assignments }]
// settings: { timezone, venues }
export function buildFeed({ shows, items, people, settings, nowMs, appUrl, name }) {
  const tz = (settings && settings.timezone) || DEFAULT_TIMEZONE;
  const venues = (settings && settings.venues) || [];
  const mine = new Set((people || []).map((p) => p.id));
  const earliest = dateStr(nowMs - FEED_DAYS_BACK * 86400000);
  const showById = new Map((shows || []).map((s) => [s.id, s]));
  const events = [];

  (items || []).forEach((row) => {
    const show = showById.get(row.show_id);
    if (!show || !row.data) return;
    const entry = normalizeEntry({ ...row.data, id: row.id });
    if (!entry || !entry.date || entry.date < earliest) return;
    const attached = attachedPersonIds(entry);
    if (![...mine].some((id) => attached.has(id))) return;
    const ev = eventForEntry({
      show, entry, tz,
      roles: rolesForPerson({ entry, show, people }),
      location: placeText(venues, entry.location),
      url: appUrl,
    });
    if (ev) events.push({ ev, date: entry.date, time: entry.time || '' });
  });

  events.sort((a, b) => (a.date + (a.time || '00:00')).localeCompare(b.date + (b.time || '00:00')) || a.ev.uid.localeCompare(b.ev.uid));
  return buildCalendar({ name: name || 'Tech Desk calls', events: events.map((e) => e.ev), nowMs });
}

// The two spellings of one link. https is what you paste into Google Calendar
// ("From URL"); webcal is what a phone hands straight to its calendar app,
// which then offers to subscribe. Both name the same file.
export function feedLinks(supabaseUrl, token) {
  const base = String(supabaseUrl || '').replace(/\/+$/, '');
  if (!base || !/^[0-9a-f]{64}$/.test(String(token || ''))) return null;
  const https = `${base}/functions/v1/calendar/${token}.ics`;
  return { https, webcal: https.replace(/^https?:\/\//i, 'webcal://') };
}
