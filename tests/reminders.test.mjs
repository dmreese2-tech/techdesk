import assert from 'node:assert/strict';
import { computeReminders, dueNow, localParts, addDays } from '../src/reminders.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const SUN_5PM = Date.UTC(2026, 11, 6, 22, 0);   // Sun 6 Dec 2026, 17:00 New York (EST)
const SAT_5PM = Date.UTC(2026, 11, 5, 22, 0);   // Sat 5 Dec, 17:00
const SAT_NOON = Date.UTC(2026, 11, 5, 17, 0);
const shows = [{ id: 's1', title: '1776' }];
const settings = { timezone: 'America/New_York', venues: [{ name: 'Main stage', address1: '12 Elm St', city: 'Clifton', state: 'NJ', zip: '07011' }] };
const row = (id, data) => ({ id, show_id: 's1', data });
const ann = { id: 'p1', kind: 'crew', name: 'Ann Lee', user_id: 'u1', assignments: [{ id: 'a', showId: 's1', role: 'Deck Chief' }] };
const bob = { id: 'p2', kind: 'crew', name: 'Bob', user_id: 'u2', assignments: [] };
const prefs = (o) => ({ evening_before: true, open_digest: true, token: 't'.repeat(64), ...o });
const accounts = (o = {}) => new Map([['u1', { email: 'ann@x.org', prefs: prefs(o.u1) }], ['u2', { email: 'bob@x.org', prefs: prefs(o.u2) }]]);
const run = (o) => computeReminders({ nowMs: SAT_5PM, settings, shows, items: [], people: [ann, bob], availability: [], accounts: accounts(), sent: new Set(), appUrl: 'https://x/techdesk/', unsubscribeUrl: (k) => `https://x/unsub/${k}`, ...o });
const open = (extra) => ({ date: '2026-12-09', time: '19:00', durationMinutes: 120, label: 'Tech', location: 'Main stage', openSignup: true, slots: [{ id: 'k', role: 'Light Op', needed: 1, signups: [] }], ...extra });

// --- when -------------------------------------------------------------------
t('local clock is read in the company zone, not UTC', () => {
  assert.deepEqual(localParts('America/New_York', SUN_5PM), { date: '2026-12-06', minutes: 1020, weekday: 0 });
  assert.equal(localParts('America/Los_Angeles', SUN_5PM).minutes, 14 * 60);
});
t('evening-before is due 5 pm to before 9 pm local, and not at noon', () => {
  assert.equal(dueNow('America/New_York', SAT_5PM).evening, '2026-12-06');
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 6, 1, 59)).evening, '2026-12-06'); // 8:59 pm
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 6, 2, 0)).evening, null);          // 9:00 pm
  assert.equal(dueNow('America/New_York', SAT_NOON).evening, null);
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 5, 21, 59)).evening, null);         // 4:59 pm
});
t('the digest is Sunday evening only', () => {
  assert.equal(dueNow('America/New_York', SUN_5PM).digest, '2026-12-06');
  assert.equal(dueNow('America/New_York', SAT_5PM).digest, null);
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 7, 4, 0)).digest, '2026-12-06'); // 11 pm Sunday: a late run still sends
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 7, 5, 30)).digest, null);        // 12:30 am Monday
});
t('UTC Sunday evening that is still Saturday locally is not Sunday', () => {
  // 01:00 UTC Sunday = 8 pm Saturday in New York.
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 11, 6, 1, 0)).digest, null);
});
t('"tomorrow" across the fall-back night is still the next calendar date', () => {
  // Sat 31 Oct 2026 5 pm EDT; clocks go back overnight.
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 9, 31, 21, 0)).evening, '2026-11-01');
  // Sat 7 Mar 2026 5 pm EST; clocks go forward overnight.
  assert.equal(dueNow('America/New_York', Date.UTC(2026, 2, 7, 22, 0)).evening, '2026-03-08');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

// --- evening ---------------------------------------------------------------
t('evening email lists my calls tomorrow, with time, place and my position', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', label: 'Load in', location: 'Main stage', called: { crew: ['p1'] } })];
  const [m] = run({ items });
  assert.equal(m.kind, 'evening'); assert.equal(m.key, '2026-12-06'); assert.equal(m.to, 'ann@x.org');
  assert.match(m.subject, /Tomorrow: Load in at 6:00 PM/);
  assert.match(m.text, /12 Elm St/); assert.match(m.text, /Deck Chief/); assert.match(m.text, /^Hi Ann,/);
});
t('nothing tomorrow means no email', () => {
  assert.deepEqual(run({ items: [row('e1', { date: '2026-12-07', time: '18:00', called: { crew: ['p1'] } })] }), []);
});
t('two calls tomorrow is one email, in time order', () => {
  const items = [row('b', { date: '2026-12-06', time: '20:00', label: 'Late', called: { crew: ['p1'] } }), row('a', { date: '2026-12-06', time: '09:00', label: 'Early', called: { crew: ['p1'] } })];
  const ms = run({ items });
  assert.equal(ms.length, 1); assert.equal(ms[0].subject, 'Tomorrow: 2 calls');
  assert.ok(ms[0].text.indexOf('Early') < ms[0].text.indexOf('Late'));
});
t('someone linked as both crew and cast gets ONE email with the call once', () => {
  const annCast = { id: 'p1b', kind: 'actor', name: 'Ann Lee', user_id: 'u1', assignments: [] };
  const items = [row('e1', { date: '2026-12-06', time: '18:00', label: 'Tech', called: { crew: ['p1'], actors: ['p1b'] } })];
  const ms = run({ items, people: [ann, annCast, bob] });
  assert.equal(ms.length, 1); assert.equal((ms[0].text.match(/Tech — 1776/g) || []).length, 1);
});
t('signing up for a slot counts as being on the call', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', label: 'Tech', slots: [{ id: 'k', role: 'Spot', needed: 1, signups: [{ id: 'z', personId: 'p2' }] }] })];
  const ms = run({ items });
  assert.deepEqual(ms.map((m) => m.to), ['bob@x.org']); assert.match(ms[0].text, /Spot/);
});
t('an email never mentions anyone else', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', label: 'Tech', called: { crew: ['p1', 'p2'] } })];
  const ms = run({ items });
  ms.forEach((m) => { assert.doesNotMatch(m.text + m.html, /ann@x|bob@x/); });
  assert.doesNotMatch(ms.find((m) => m.to === 'ann@x.org').text, /Bob/);
});
t('already sent (logged) is not sent again', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', called: { crew: ['p1'] } })];
  assert.equal(run({ items, sent: new Set(['u1|evening|2026-12-06']) }).length, 0);
});
t('turning the evening email off stops it', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', called: { crew: ['p1'] } })];
  assert.equal(run({ items, accounts: accounts({ u1: { evening_before: false } }) }).length, 0);
});
t('a roster record with no account, or an account not in the list, gets nothing', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', called: { crew: ['p1', 'p3'] } })];
  const p3 = { id: 'p3', kind: 'crew', name: 'No Account', user_id: null };
  const ms = run({ items, people: [ann, p3], accounts: new Map([['u1', accounts().get('u1')]]) });
  assert.deepEqual(ms.map((m) => m.to), ['ann@x.org']);
});
t('html is escaped', () => {
  const items = [row('e1', { date: '2026-12-06', time: '18:00', label: '<script>x</script>', called: { crew: ['p1'] } })];
  const [m] = run({ items });
  assert.doesNotMatch(m.html, /<script>/);
});
t('an all-day call with no time says so', () => {
  const [m] = run({ items: [row('e1', { date: '2026-12-06', label: 'Strike', called: { crew: ['p1'] } })] });
  assert.match(m.text, /Time to be announced/);
});

// --- digest ----------------------------------------------------------------
t('digest lists open calls in the next two weeks that I could take', () => {
  const ms = run({ nowMs: SUN_5PM, items: [row('e1', open())] }).filter((m) => m.kind === 'digest');
  assert.deepEqual(ms.map((m) => m.to).sort(), ['ann@x.org', 'bob@x.org']);
  assert.match(ms[0].text, /Light Op/); assert.equal(ms[0].key, '2026-12-06');
});
t('digest leaves out a call that clashes with my stated availability, and only for me', () => {
  const availability = [{ id: 'r1', personId: 'p1', kind: 'unavailable', startDate: '2026-12-09', endDate: '2026-12-09', startTime: '', endTime: '', weekdays: null, reason: '' }];
  const ms = run({ nowMs: SUN_5PM, items: [row('e1', open())], availability }).filter((m) => m.kind === 'digest');
  assert.deepEqual(ms.map((m) => m.to), ['bob@x.org']);
});
t('a conflict on ANY of my roster records leaves the call out', () => {
  const annCast = { id: 'p1b', kind: 'actor', name: 'Ann', user_id: 'u1' };
  const availability = [{ id: 'r1', personId: 'p1b', kind: 'unavailable', startDate: '2026-12-09', endDate: '2026-12-09', startTime: '', endTime: '', weekdays: null, reason: '' }];
  const ms = run({ nowMs: SUN_5PM, people: [ann, annCast, bob], items: [row('e1', open())], availability }).filter((m) => m.kind === 'digest');
  assert.deepEqual(ms.map((m) => m.to), ['bob@x.org']);
});
t('a conflict on a different day does not hide the call', () => {
  const availability = [{ id: 'r1', personId: 'p1', kind: 'unavailable', startDate: '2026-12-10', endDate: '2026-12-10', startTime: '', endTime: '', weekdays: null, reason: '' }];
  assert.equal(run({ nowMs: SUN_5PM, items: [row('e1', open())], availability }).filter((m) => m.kind === 'digest').length, 2);
});
t('digest skips calls I am already on, calls not open to sign-up, full calls and calls beyond two weeks', () => {
  const items = [
    row('mine', open({ date: '2026-12-08', called: { crew: ['p1'] } })),
    row('closed', open({ date: '2026-12-09', openSignup: false })),
    row('full', open({ date: '2026-12-10', slots: [{ id: 'k', role: 'Spot', needed: 1, signups: [{ id: 'z', personId: 'p9' }] }] })),
    row('far', open({ date: '2026-12-21' })),
    row('past', open({ date: '2026-12-06' })),
  ];
  const ms = run({ nowMs: SUN_5PM, items }).filter((m) => m.kind === 'digest');
  assert.deepEqual(ms.map((m) => m.to), ['bob@x.org']);
  assert.match(ms[0].text, /Dec 8/); assert.doesNotMatch(ms[0].text, /Dec 9|Dec 10|Dec 21|Dec 6 /);
});
t('the 14th day is included, the 15th is not', () => {
  const inn = run({ nowMs: SUN_5PM, items: [row('e', open({ date: '2026-12-20' }))] }).filter((m) => m.kind === 'digest');
  const out = run({ nowMs: SUN_5PM, items: [row('e', open({ date: '2026-12-21' }))] }).filter((m) => m.kind === 'digest');
  assert.equal(inn.length, 2); assert.equal(out.length, 0);
});
t('digest respects its own switch and the log', () => {
  const items = [row('e1', open())];
  assert.equal(run({ nowMs: SUN_5PM, items, accounts: accounts({ u1: { open_digest: false }, u2: { open_digest: false } }) }).length, 0);
  assert.equal(run({ nowMs: SUN_5PM, items, sent: new Set(['u1|digest|2026-12-06', 'u2|digest|2026-12-06']) }).length, 0);
});
t('digest is not sent on a Saturday, and evening is not sent on Sunday noon', () => {
  assert.equal(run({ nowMs: SAT_5PM, items: [row('e1', open())] }).length, 0);
  assert.equal(run({ nowMs: Date.UTC(2026, 11, 6, 17, 0), items: [row('e1', open({ called: { crew: ['p1'] }, date: '2026-12-07' }))] }).length, 0);
});
t('on a Sunday evening a person gets both the evening email and the digest', () => {
  const items = [row('c', { date: '2026-12-07', time: '18:00', label: 'Mon', called: { crew: ['p1'] } }), row('o', open())];
  const ms = run({ nowMs: SUN_5PM, items }).filter((m) => m.to === 'ann@x.org');
  assert.deepEqual(ms.map((m) => m.kind).sort(), ['digest', 'evening']);
});
t('every message carries its own unsubscribe link', () => {
  const [m] = run({ items: [row('e1', { date: '2026-12-06', time: '18:00', called: { crew: ['p1'] } })] });
  assert.ok(m.text.includes(`https://x/unsub/${'t'.repeat(64)}`));
});
t('company with no timezone falls back to New York; a bad zone does not throw', () => {
  assert.doesNotThrow(() => run({ settings: { timezone: 'Not/AZone' } }));
  assert.equal(run({ settings: {}, items: [row('e1', { date: '2026-12-06', time: '18:00', called: { crew: ['p1'] } })] }).length, 1);
});

console.log(`${passed} reminders tests passed`);
