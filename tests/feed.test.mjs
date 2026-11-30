import assert from 'node:assert/strict';
import { buildFeed, placeText, rolesForPerson, FEED_DAYS_BACK } from '../src/feed.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const NOW = Date.UTC(2026, 11, 5, 15, 0); // Sat 5 Dec 2026, 10:00 New York
const shows = [{ id: 's1', title: '1776' }, { id: 's2', title: 'Gypsy' }];
const settings = { timezone: 'America/New_York', venues: [{ name: 'Main stage', address1: '12 Elm St', city: 'Clifton', state: 'NJ', zip: '07011' }, 'Black box'] };
const row = (id, show_id, data) => ({ id, show_id, data });
const feed = (o) => buildFeed({ shows, items: [], people: [], settings, nowMs: NOW, appUrl: 'https://x/techdesk/', ...o });
const events = (text) => text.split('BEGIN:VEVENT').slice(1).map((b) => b.split('END:VEVENT')[0]);
// What a calendar app shows: unfolded and unescaped.
const plain = (text) => text.replace(/\r\n /g, '').replace(/\\n/g, '\n').replace(/\\,/g, ',');
const uids = (text) => events(text).map((e) => /UID:(\S+)/.exec(e)[1].replace('@techdesk.upstage.systems', ''));
const ann = { id: 'p1', kind: 'crew', name: 'Ann', assignments: [{ id: 'a', showId: 's1', role: 'Deck Chief' }] };

t('someone called appears; someone not called does not', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Load in', called: { crew: ['p1'] } }), row('e2', 's1', { date: '2026-12-08', time: '18:00', label: 'Other', called: { crew: ['p9'] } })];
  assert.deepEqual(uids(feed({ items, people: [ann] })), ['s1-e1']);
});
t('signing up for a slot puts the call in the calendar, with that position', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', slots: [{ id: 'k', role: 'Light Op', personType: 'crew', needed: 1, signups: [{ id: 'z', personId: 'p1' }] }] })];
  const out = feed({ items, people: [ann] });
  assert.deepEqual(uids(out), ['s1-e1']);
  assert.match(plain(out), /Your position: Light Op/);
});
t('an open slot nobody in this account took is not in the calendar', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', slots: [{ id: 'k', role: 'Light Op', needed: 1, signups: [{ id: 'z', personId: 'p2' }] }] })];
  assert.deepEqual(uids(feed({ items, people: [ann] })), []);
});
t('called + signed up on the same call is one event, with both kinds of position, each once', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { crew: ['p1'] }, slots: [{ id: 'k', role: 'Deck Chief', needed: 1, signups: [{ id: 'z', personId: 'p1' }] }, { id: 'l', role: 'Fly', needed: 1, signups: [{ id: 'y', personId: 'p1' }] }] })];
  const out = feed({ items, people: [ann] });
  assert.equal(events(out).length, 1);
  assert.match(plain(out), /Your positions: Deck Chief, Fly/);
});
t('a position someone else holds on a call I am called for is not listed as mine', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { crew: ['p1'] }, slots: [{ id: 'k', role: 'Spot', needed: 1, signups: [{ id: 'z', personId: 'p2' }] }] })];
  assert.doesNotMatch(plain(feed({ items, people: [ann] })), /Spot/);
});
t('one person linked to two roster records gets each call once, with roles from both', () => {
  const cast = { id: 'p7', kind: 'actor', name: 'Ann', assignments: [{ id: 'b', showId: 's1', role: 'Abigail' }] };
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { crew: ['p1'], actors: ['p7'] } })];
  const out = feed({ items, people: [ann, cast] });
  assert.equal(events(out).length, 1);
  assert.match(plain(out), /Your positions: Deck Chief, Abigail/);
});
t('assignment titles from a different show are not attributed', () => {
  const items = [row('e1', 's2', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { crew: ['p1'] } })];
  assert.doesNotMatch(plain(feed({ items, people: [ann] })), /Deck Chief/);
});
t('an assignment title counts only if the person is called as that kind', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { actors: ['p1'] } })];
  assert.equal(rolesForPerson({ entry: { ...items[0].data, id: 'e1', called: { actors: ['p1'] } }, show: shows[0], people: [ann] }).length, 0);
});
t('calls on several shows all appear, in date and time order', () => {
  const items = [
    row('e3', 's2', { date: '2026-12-09', time: '09:00', label: 'C', called: { crew: ['p1'] } }),
    row('e1', 's1', { date: '2026-12-07', time: '19:00', label: 'A', called: { crew: ['p1'] } }),
    row('e2', 's1', { date: '2026-12-07', time: '09:00', label: 'B', called: { crew: ['p1'] } }),
  ];
  assert.deepEqual(uids(feed({ items, people: [ann] })), ['s1-e2', 's1-e1', 's2-e3']);
});
t('the window starts 14 days back: 14 days ago is in, 15 is out', () => {
  assert.equal(FEED_DAYS_BACK, 14);
  const mk = (d) => row('e' + d, 's1', { date: d, time: '18:00', label: 'x', called: { crew: ['p1'] } });
  const out = feed({ items: [mk('2026-11-21'), mk('2026-11-20'), mk('2026-12-05')], people: [ann] });
  assert.deepEqual(uids(out), ['s1-e2026-11-21', 's1-e2026-12-05']);
});
t('there is no far-future cut-off', () => {
  const items = [row('e1', 's1', { date: '2027-09-01', time: '18:00', label: 'x', called: { crew: ['p1'] } })];
  assert.equal(events(feed({ items, people: [ann] })).length, 1);
});
t('a call with no date is skipped, one with no time is all-day', () => {
  const items = [row('e1', 's1', { time: '18:00', label: 'x', called: { crew: ['p1'] } }), row('e2', 's1', { date: '2026-12-07', label: 'Strike', called: { crew: ['p1'] } })];
  const out = feed({ items, people: [ann] });
  assert.deepEqual(uids(out), ['s1-e2']);
  assert.match(out, /DTSTART;VALUE=DATE:20261207/);
});
t('a row whose show is gone is ignored, not a crash', () => {
  const items = [row('e1', 'gone', { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } }), { id: 'e2', show_id: 's1', data: null }];
  assert.deepEqual(uids(feed({ items, people: [ann] })), []);
});
t('no linked people means an empty but valid calendar', () => {
  const out = feed({ items: [row('e1', 's1', { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } })], people: [] });
  assert.match(out, /^BEGIN:VCALENDAR\r\n/); assert.match(out, /END:VCALENDAR\r\n$/); assert.equal(events(out).length, 0);
});
t('times are converted in the company zone, across DST', () => {
  const items = [row('w', 's1', { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } }), row('s', 's1', { date: '2027-07-07', time: '18:00', called: { crew: ['p1'] } })];
  const out = feed({ items, people: [ann] });
  assert.match(out, /DTSTART:20261207T230000Z/); assert.match(out, /DTSTART:20270707T220000Z/);
  const la = feed({ items, people: [ann], settings: { ...settings, timezone: 'America/Los_Angeles' } });
  assert.match(la, /DTSTART:20261208T020000Z/);
});
t('a missing timezone falls back to New York rather than failing', () => {
  const items = [row('w', 's1', { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } })];
  assert.match(feed({ items, people: [ann], settings: { venues: [] } }), /DTSTART:20261207T230000Z/);
});
t('venue address is included when the company has one, and a typed place otherwise', () => {
  assert.equal(placeText(settings.venues, 'main STAGE'), 'main STAGE, 12 Elm St, Clifton, NJ 07011');
  assert.equal(placeText(settings.venues, 'Black box'), 'Black box');
  assert.equal(placeText(settings.venues, 'Somewhere else'), 'Somewhere else');
  assert.equal(placeText(settings.venues, ''), '');
  assert.equal(placeText(null, 'x'), 'x');
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', location: 'Main stage', called: { crew: ['p1'] } })];
  assert.match(feed({ items, people: [ann] }), /LOCATION:Main stage\\, 12 Elm St\\, Clifton\\, NJ 07011/);
});
t('only this person\'s information is in the text: nobody else\'s name or id', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'Tech', called: { crew: ['p1', 'p2'] }, slots: [{ id: 'k', role: 'Fly', needed: 2, signups: [{ id: 'z', personId: 'p1' }, { id: 'y', personId: 'p2' }] }], notes: 'Bring gloves' })];
  const out = feed({ items, people: [ann] });
  assert.doesNotMatch(plain(out), /p2|Bo/); assert.match(plain(out), /Bring gloves/);
});
t('the same inputs give byte-identical output (stable for calendar diffing)', () => {
  const items = [row('e1', 's1', { date: '2026-12-07', time: '18:00', label: 'A', called: { crew: ['p1'] } }), row('e2', 's1', { date: '2026-12-07', time: '18:00', label: 'B', called: { crew: ['p1'] } })];
  assert.equal(feed({ items, people: [ann] }), feed({ items: [...items].reverse(), people: [ann] }));
});

import { feedLinks } from '../src/feed.js';
const TOK = 'ab12'.repeat(16);
t('feed links: https and webcal name the same file', () => {
  const l = feedLinks('https://abc.supabase.co', TOK);
  assert.equal(l.https, `https://abc.supabase.co/functions/v1/calendar/${TOK}.ics`);
  assert.equal(l.webcal, `webcal://abc.supabase.co/functions/v1/calendar/${TOK}.ics`);
  assert.equal(feedLinks('https://abc.supabase.co///', TOK).https, l.https);
});
t('feed links: refuses a missing project, or a token that is not a token', () => {
  assert.equal(feedLinks('', TOK), null); assert.equal(feedLinks(undefined, TOK), null);
  assert.equal(feedLinks('https://abc.supabase.co', 'short'), null); assert.equal(feedLinks('https://abc.supabase.co', null), null);
  assert.equal(feedLinks('https://abc.supabase.co', TOK.toUpperCase()), null);
});
console.log(`${passed} feed tests passed`);
