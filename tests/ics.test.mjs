import assert from 'node:assert/strict';
import { zonedToUtcMs, escapeText, foldLine, eventForEntry, buildCalendar, DEFAULT_TIMEZONE } from '../src/ics.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const NY = 'America/New_York';

// ---- timezone conversion -------------------------------------------------------
t('winter evening in New York is UTC-5', () => assert.equal(iso(zonedToUtcMs('2026-12-05', '18:00', NY)), '2026-12-05T23:00:00Z'));
t('summer evening in New York is UTC-4', () => assert.equal(iso(zonedToUtcMs('2026-07-04', '18:00', NY)), '2026-07-04T22:00:00Z'));
t('the day before spring-forward is still UTC-5, the day after UTC-4', () => {
  assert.equal(iso(zonedToUtcMs('2026-03-07', '12:00', NY)), '2026-03-07T17:00:00Z');
  assert.equal(iso(zonedToUtcMs('2026-03-09', '12:00', NY)), '2026-03-09T16:00:00Z');
});
t('a time that does not exist (spring-forward 2:30) uses the offset before the change (RFC 5545)', () => {
  assert.equal(iso(zonedToUtcMs('2026-03-08', '02:30', NY)), '2026-03-08T07:30:00Z');
});
t('a time that happens twice (fall-back 1:30) is the first occurrence', () => {
  assert.equal(iso(zonedToUtcMs('2026-11-01', '01:30', NY)), '2026-11-01T05:30:00Z');
});
t('times either side of the fall-back hour are unambiguous', () => {
  assert.equal(iso(zonedToUtcMs('2026-11-01', '00:30', NY)), '2026-11-01T04:30:00Z');
  assert.equal(iso(zonedToUtcMs('2026-11-01', '03:00', NY)), '2026-11-01T08:00:00Z');
});
t('midnight', () => assert.equal(iso(zonedToUtcMs('2026-12-05', '00:00', NY)), '2026-12-05T05:00:00Z'));
t('zones with no DST, half-hour offsets, and the other side of the date line', () => {
  assert.equal(iso(zonedToUtcMs('2026-07-04', '18:00', 'America/Phoenix')), '2026-07-05T01:00:00Z');
  assert.equal(iso(zonedToUtcMs('2026-12-05', '18:00', 'Asia/Kolkata')), '2026-12-05T12:30:00Z');
  assert.equal(iso(zonedToUtcMs('2026-12-05', '18:00', 'Pacific/Honolulu')), '2026-12-06T04:00:00Z');
  assert.equal(iso(zonedToUtcMs('2026-07-04', '18:00', 'Europe/London')), '2026-07-04T17:00:00Z');
});
t('gap and overlap rules hold east of UTC too (London, Sydney)', () => {
  // London springs forward at 01:00 UTC on 2026-03-29, so 01:30 local does not exist.
  assert.equal(iso(zonedToUtcMs('2026-03-29', '01:30', 'Europe/London')), '2026-03-29T01:30:00Z');
  assert.equal(iso(zonedToUtcMs('2026-03-29', '02:30', 'Europe/London')), '2026-03-29T01:30:00Z');
  // London falls back at 01:00 UTC on 2026-10-25; 01:30 local happens twice, first one is BST.
  assert.equal(iso(zonedToUtcMs('2026-10-25', '01:30', 'Europe/London')), '2026-10-25T00:30:00Z');
  // Sydney springs forward at 02:00 local on 2026-10-04; 02:30 does not exist, read with the +10 before the change.
  assert.equal(iso(zonedToUtcMs('2026-10-04', '02:30', 'Australia/Sydney')), '2026-10-03T16:30:00Z');
  assert.equal(iso(zonedToUtcMs('2026-10-04', '18:00', 'Australia/Sydney')), '2026-10-04T07:00:00Z');
});
t('default timezone is New York', () => assert.equal(DEFAULT_TIMEZONE, NY));

// ---- text rules ------------------------------------------------------------------
t('escapeText handles backslash, semicolon, comma, newlines, null', () => {
  assert.equal(escapeText('a\\b;c,d\ne\r\nf'), 'a\\\\b\\;c\\,d\\ne\\nf');
  assert.equal(escapeText(null), '');
  // one character at a time, so a mistake in one rule cannot hide behind the others
  assert.equal(escapeText(';'), String.fromCharCode(92) + ';');
  assert.equal(escapeText(','), String.fromCharCode(92) + ',');
  assert.equal(escapeText(String.fromCharCode(92)), String.fromCharCode(92, 92));
  assert.equal(escapeText('a\nb'), 'a' + String.fromCharCode(92) + 'nb');
});
t('foldLine: no line over 75 octets, and unfolding restores the original', () => {
  const long = 'DESCRIPTION:' + 'word, '.repeat(60);
  const folded = foldLine(long);
  folded.split('\r\n').forEach((l) => assert.ok(Buffer.byteLength(l) <= 75, `line is ${Buffer.byteLength(l)} octets`));
  assert.equal(folded.replace(/\r\n /g, ''), long);
});
t('foldLine never splits a multi-byte character', () => {
  const line = 'SUMMARY:' + 'é—日🎭'.repeat(30);
  const folded = foldLine(line);
  folded.split('\r\n').forEach((l) => assert.ok(Buffer.byteLength(l) <= 75));
  assert.equal(folded.replace(/\r\n /g, ''), line);
  assert.ok(!folded.includes('�'));
});
t('short lines are left alone', () => assert.equal(foldLine('SUMMARY:Load in'), 'SUMMARY:Load in'));

// ---- events ----------------------------------------------------------------------
const show = { id: 's1', title: '1776' };
const entry = (o) => ({ id: 'e1', date: '2026-12-05', time: '18:00', durationMinutes: 120, breaks: [{ durationMinutes: 30 }], label: 'Load in', location: 'Main stage', ...o });
t('event: start in UTC, end includes breaks, stable UID', () => {
  const ev = eventForEntry({ show, entry: entry(), tz: NY });
  assert.equal(iso(ev.startMs), '2026-12-05T23:00:00Z');
  assert.equal(iso(ev.endMs), '2026-12-06T01:30:00Z');
  assert.equal(ev.uid, 's1-e1@techdesk.upstage.systems');
  assert.equal(ev.summary, 'Load in — 1776');
  assert.equal(ev.location, 'Main stage');
});
t('event: a call that runs past midnight ends the next day', () => {
  const ev = eventForEntry({ show, entry: entry({ time: '22:00', durationMinutes: 240, breaks: [] }), tz: NY });
  assert.equal(iso(ev.endMs), '2026-12-06T07:00:00Z');
});
t('event: zero length becomes one hour', () => {
  const ev = eventForEntry({ show, entry: entry({ durationMinutes: 0, breaks: [] }), tz: NY });
  assert.equal(ev.endMs - ev.startMs, 3600000);
});
t('event: no time -> all-day; no date -> nothing', () => {
  const ev = eventForEntry({ show, entry: entry({ time: '' }), tz: NY });
  assert.equal(ev.allDay, true); assert.equal(ev.date, '2026-12-05');
  assert.equal(eventForEntry({ show, entry: entry({ date: '' }), tz: NY }), null);
  assert.equal(eventForEntry({ show, entry: null, tz: NY }), null);
});
t('event: roles and link appear in the description, in order', () => {
  const ev = eventForEntry({ show, entry: entry({ notes: 'Bring gloves' }), tz: NY, roles: ['Deck', 'Fly'], url: 'https://apps.upstage.systems/techdesk/' });
  assert.equal(ev.description, 'Show: 1776\nYour positions: Deck, Fly\nNotes: Bring gloves\nOpen in Tech Desk: https://apps.upstage.systems/techdesk/');
  assert.ok(eventForEntry({ show, entry: entry(), tz: NY, roles: ['Deck'] }).description.includes('Your position: Deck'));
});
t('event: missing label falls back to "Call"', () => assert.equal(eventForEntry({ show, entry: entry({ label: '' }), tz: NY }).summary, 'Call — 1776'));

// ---- the file ----------------------------------------------------------------------
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
t('calendar: required structure, CRLF line endings, trailing CRLF', () => {
  const out = buildCalendar({ name: 'My calls', events: [eventForEntry({ show, entry: entry(), tz: NY })], nowMs: NOW });
  assert.ok(out.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(out.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(out), 'bare LF found');
  for (const needle of ['PRODID:', 'DTSTAMP:20261201T120000Z', 'DTSTART:20261205T230000Z', 'DTEND:20261206T013000Z', 'SUMMARY:Load in — 1776', 'LOCATION:Main stage', 'X-WR-CALNAME:My calls']) assert.ok(out.includes(needle), needle);
});
t('calendar: all-day event uses DATE values and ends the next day, across a year boundary', () => {
  const out = buildCalendar({ events: [eventForEntry({ show, entry: entry({ time: '', date: '2026-12-31' }), tz: NY })], nowMs: NOW });
  assert.ok(out.includes('DTSTART;VALUE=DATE:20261231') && out.includes('DTEND;VALUE=DATE:20270101'));
});
t('calendar: commas and semicolons in text are escaped, and no raw line exceeds 75 octets', () => {
  const ev = eventForEntry({ show: { id: 's1', title: 'Guys & Dolls; the, musical' }, entry: entry({ notes: 'long note, '.repeat(40) }), tz: NY });
  const out = buildCalendar({ events: [ev], nowMs: NOW });
  assert.ok(out.includes('Guys & Dolls' + String.fromCharCode(92) + '; the' + String.fromCharCode(92) + ', musical'));
  out.split('\r\n').forEach((l) => assert.ok(Buffer.byteLength(l) <= 75));
});
t('calendar: no events is still a valid, empty calendar; null events are skipped', () => {
  const out = buildCalendar({ events: [null, undefined], nowMs: NOW });
  assert.ok(out.includes('BEGIN:VCALENDAR') && !out.includes('BEGIN:VEVENT'));
  assert.ok(out.includes('X-WR-CALNAME:Tech Desk'));
});

import { icsFilename, COMMON_TIMEZONES, nowInZone } from '../src/ics.js';
import { missingOptionalColumn } from '../src/settingsColumns.js';
t('filename: readable, safe, with fallbacks', () => {
  assert.equal(icsFilename({ title: '1776' }, { label: 'Load in', date: '2026-12-05' }), '1776-load-in-2026-12-05.ics');
  assert.equal(icsFilename({ title: 'Guys & Dolls!' }, { label: '', date: '2026-12-05' }), 'guys-dolls-2026-12-05.ics');
  assert.equal(icsFilename({ title: '日本' }, { label: '', date: '' }), 'call.ics');
  assert.equal(icsFilename(null, null), 'call.ics');
});
t('every zone offered in Settings is one the runtime knows, and is a name not an abbreviation', () => {
  COMMON_TIMEZONES.forEach((z) => { assert.ok(z.id.includes('/'), z.id); assert.notEqual(nowInZone(z.id, Date.UTC(2026, 11, 5, 12)), '', z.id); });
  assert.equal(new Set(COMMON_TIMEZONES.map((z) => z.id)).size, COMMON_TIMEZONES.length);
});
t('nowInZone shows the local time there, and is empty for nonsense', () => {
  assert.equal(nowInZone('America/New_York', Date.UTC(2026, 11, 5, 23, 5)), '6:05 PM');
  assert.equal(nowInZone('Asia/Kolkata', Date.UTC(2026, 11, 5, 12, 0)), '5:30 PM');
  assert.equal(nowInZone('Mars/Olympus', 0), '');
});
t('settings save: names the optional column the database lacks, and nothing else', () => {
  const row = { org_id: 'o', logo_url: null, timezone: 'x' };
  assert.equal(missingOptionalColumn(row, { message: "Could not find the 'timezone' column of 'org_settings' in the schema cache" }), 'timezone');
  assert.equal(missingOptionalColumn(row, { message: "Could not find the 'logo_url' column of 'org_settings' in the schema cache" }), 'logo_url');
  assert.equal(missingOptionalColumn(row, { message: 'Unknown time zone: Mars/Olympus' }), null);
  assert.equal(missingOptionalColumn(row, { message: "Could not find the 'venues' column of 'org_settings' in the schema cache" }), null);
  assert.equal(missingOptionalColumn({ org_id: 'o' }, { message: "Could not find the 'timezone' column" }), null);  // already dropped
  assert.equal(missingOptionalColumn(row, null), null);
});
console.log(`${passed} ics tests passed`);
