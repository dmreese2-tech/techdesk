// ---------------------------------------------------------------------------
// CHANGED / CANCELLED CALLS and the SHORT-STAFFED ALERT — pure rules.
//
// Changes are found by comparing every upcoming call with a snapshot taken the
// last time the reminder job looked (table call_snapshots), not by a trigger on
// show_items. That keeps schedule edits exactly as fast and as safe as before,
// and a burst of edits made between two runs becomes one email.
//
// Who hears about it: the people attached to the call BEFORE the change and
// still attached after (for a cancellation, everyone who was attached). Being
// added to a call you just signed up for, or being taken off one, does not
// generate mail here. Only that person's own calls go in their email.
//
// The short-staffed alert goes to company admins who switched it on: calls in
// the next few days that still have an unfilled position. It names roles and
// calls only, never people.
// ---------------------------------------------------------------------------
import { attachedPersonIds, formatShortDate, formatTime12h, normalizeEntry, openRolesFor } from './scheduleCore.js';
import { DEFAULT_TIMEZONE } from './ics.js';
import { placeText } from './feed.js';
import { addDays, dueNow, localParts, footer, esc } from './reminders.js';

export const SHORT_STAFFED_DAYS = 3;
// More than this many calls vanishing in one run, and more than half of all we
// knew about, looks like a failed read rather than a real cancellation, so
// nobody is emailed and the snapshots are kept until a later run agrees.
export const MASS_CANCEL_MIN = 10;

const FIELDS = ['date', 'time', 'location', 'label'];

// ---- snapshots ----------------------------------------------------------------
// shows: [{ id, title }]; items: [{ id, show_id, data }] (schedule rows).
// Returns Map entryId -> { showId, showTitle, label, date, time, location, attached: [personId] }
export function snapshotEntries({ shows, items }) {
  const showById = new Map((shows || []).map((s) => [s.id, s]));
  const out = new Map();
  (items || []).forEach((row) => {
    const show = showById.get(row.show_id);
    if (!show || !row.data) return;
    const entry = normalizeEntry({ ...row.data, id: row.id });
    if (!entry || !entry.date) return;
    out.set(row.id, {
      showId: show.id,
      showTitle: show.title || '',
      label: String(entry.label || '').trim() || 'Call',
      date: entry.date,
      time: entry.time || '',
      location: entry.location || '',
      attached: [...attachedPersonIds(entry)].sort(),
    });
  });
  return out;
}

// Key order is not stable once a snapshot has been through a jsonb column, so
// compare field by field.
export function sameSnapshot(a, b) {
  if (!a || !b) return false;
  return a.showId === b.showId && a.showTitle === b.showTitle && FIELDS.every((f) => (a[f] || '') === (b[f] || '')) &&
    (a.attached || []).join(',') === (b.attached || []).join(',');
}

// before / current: Map entryId -> snapshot. `current` holds every call that
// exists now, past or future, so a call moved into the past is a change, not a
// cancellation.
export function diffCalls(before, current) {
  const changed = [];
  const cancelled = [];
  const added = [];
  before.forEach((b, id) => {
    const a = current.get(id);
    if (!a) { cancelled.push({ id, before: b }); return; }
    const fields = FIELDS.filter((f) => (a[f] || '') !== (b[f] || ''));
    if (fields.length) changed.push({ id, before: b, after: a, fields });
  });
  current.forEach((a, id) => { if (!before.has(id)) added.push({ id, after: a }); });
  return { changed, cancelled, added };
}

// Only calls that were still ahead of us when they changed are worth an email.
function relevant(diff, today) {
  return {
    changed: diff.changed.filter((c) => c.before.date >= today),
    cancelled: diff.cancelled.filter((c) => c.before.date >= today),
  };
}

function personUsers(people) {
  const m = new Map(); // personId -> userId
  (people || []).forEach((p) => { if (p.user_id) m.set(p.id, p.user_id); });
  return m;
}

// Everyone who might be emailed about this diff, so the caller can look up
// addresses for just them.
export function affectedUsers({ diff, people, today }) {
  const r = relevant(diff, today);
  const byPerson = personUsers(people);
  const users = new Set();
  [...r.changed, ...r.cancelled].forEach((c) => c.before.attached.forEach((pid) => { if (byPerson.has(pid)) users.add(byPerson.get(pid)); }));
  return users;
}

// ---- messages -----------------------------------------------------------------
const whenLine = (s, venues) => {
  const parts = [formatShortDate(s.date), s.time ? formatTime12h(s.time) : 'time to be announced'];
  const place = placeText(venues, s.location);
  if (place) parts.push(place);
  return parts.join(' · ');
};

export function changesMessage({ name, items, venues, appUrl, unsubscribeUrl }) {
  const first = items[0];
  const subject = items.length === 1
    ? `${first.type === 'cancelled' ? 'Cancelled' : 'Changed'}: ${first.before.label}, ${formatShortDate(first.before.date)}`
    : `${items.length} of your calls changed`;
  const f = footer({ appUrl, unsubscribeUrl });
  const hi = name ? `Hi ${name},` : 'Hi,';
  const head = (i) => `${i.type === 'cancelled' ? 'CANCELLED' : 'CHANGED'} — ${i.before.label} (${i.before.showTitle})`;
  const text = `${hi}\n\n${items.length > 1 ? 'Some calls you are on have changed:' : 'A call you are on has changed:'}\n\n` +
    items.map((i) => (i.type === 'cancelled'
      ? `• ${head(i)}\n  Was: ${whenLine(i.before, venues)}`
      : `• ${head(i)}\n  Now: ${whenLine(i.after, venues)}\n  Was: ${whenLine(i.before, venues)}`)).join('\n\n') +
    `\n\nSee your schedule: ${appUrl}\n` + f.text;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;color:#111"><p>${esc(hi)}</p><p>${items.length > 1 ? 'Some calls you are on have changed:' : 'A call you are on has changed:'}</p><ul style="padding-left:18px">` +
    items.map((i) => (i.type === 'cancelled'
      ? `<li style="margin-bottom:10px"><strong>${esc(head(i))}</strong><br>Was: <s>${esc(whenLine(i.before, venues))}</s></li>`
      : `<li style="margin-bottom:10px"><strong>${esc(head(i))}</strong><br>Now: ${esc(whenLine(i.after, venues))}<br>Was: <s>${esc(whenLine(i.before, venues))}</s></li>`)).join('') +
    `</ul><p><a href="${esc(appUrl)}">Open Tech Desk</a></p>${f.html}</div>`;
  return { subject, text, html };
}

export function shortStaffedMessage({ items, appUrl, unsubscribeUrl }) {
  const n = items.length;
  const subject = n === 1 ? 'Short-staffed: 1 call in the next few days' : `Short-staffed: ${n} calls in the next few days`;
  const f = footer({ appUrl, unsubscribeUrl });
  const line = (i) => `${formatShortDate(i.snap.date)} · ${i.snap.time ? formatTime12h(i.snap.time) : 'time to be announced'} — ${i.snap.label} (${i.snap.showTitle})`;
  const text = `These calls in the next ${SHORT_STAFFED_DAYS} days still have open positions:\n\n` +
    items.map((i) => `• ${line(i)}\n  Open: ${i.roles.join(', ')}${i.place ? `\n  Where: ${i.place}` : ''}`).join('\n\n') +
    `\n\nOpen the schedule: ${appUrl}\n` + f.text;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;color:#111"><p>These calls in the next ${SHORT_STAFFED_DAYS} days still have open positions:</p><ul style="padding-left:18px">` +
    items.map((i) => `<li style="margin-bottom:10px"><strong>${esc(line(i))}</strong><br>Open: ${esc(i.roles.join(', '))}${i.place ? `<br>Where: ${esc(i.place)}` : ''}</li>`).join('') +
    `</ul><p><a href="${esc(appUrl)}">Open Tech Desk</a></p>${f.html}</div>`;
  return { subject, text, html };
}

// ---- the decisions ------------------------------------------------------------
// diff:     from diffCalls
// people:   [{ id, name, user_id }]
// accounts: Map user_id -> { email, prefs: { call_changes, token } }
// sent:     Set of `${user_id}|${kind}|${key}`
// Returns [{ userId, kind: 'changed', key, keys, entryIds, to, token, subject, text, html }]
export function computeChanges({ nowMs, settings, diff, people, accounts, sent, appUrl, unsubscribeUrl }) {
  const tz = (settings && settings.timezone) || DEFAULT_TIMEZONE;
  const venues = (settings && settings.venues) || [];
  const today = localParts(tz, nowMs).date;
  const r = relevant(diff, today);
  const byPerson = personUsers(people);
  const nameOf = new Map((people || []).map((p) => [p.id, String(p.name || '').split(' ')[0] || '']));

  const perUser = new Map(); // userId -> { name, items: [] }
  const add = (userId, personId, item) => {
    if (!perUser.has(userId)) perUser.set(userId, { name: nameOf.get(personId) || '', items: [] });
    perUser.get(userId).items.push(item);
  };
  r.cancelled.forEach((c) => {
    const seen = new Set();
    c.before.attached.forEach((pid) => {
      const uid = byPerson.get(pid);
      if (!uid || seen.has(uid)) return;
      seen.add(uid);
      add(uid, pid, { type: 'cancelled', id: c.id, key: `${c.id}|cancelled`, before: c.before });
    });
  });
  r.changed.forEach((c) => {
    const still = new Set(c.after.attached);
    const seen = new Set();
    c.before.attached.forEach((pid) => {
      const uid = byPerson.get(pid);
      if (!uid || seen.has(uid) || !still.has(pid)) return;
      seen.add(uid);
      const a = c.after;
      add(uid, pid, { type: 'changed', id: c.id, key: [c.id, a.date, a.time, a.location, a.label].join('|'), before: c.before, after: a });
    });
  });

  const out = [];
  perUser.forEach(({ name, items }, userId) => {
    const acct = accounts.get(userId);
    if (!acct || !acct.prefs.call_changes) return;
    const fresh = items.filter((i) => !sent.has(`${userId}|changed|${i.key}`));
    if (!fresh.length) return;
    fresh.sort((a, b) => `${a.before.date} ${a.before.time}`.localeCompare(`${b.before.date} ${b.before.time}`));
    out.push({
      userId, kind: 'changed', key: fresh[0].key, keys: fresh.map((i) => i.key), entryIds: fresh.map((i) => i.id),
      to: acct.email, token: acct.prefs.token,
      ...changesMessage({ name, items: fresh, venues, appUrl, unsubscribeUrl: unsubscribeUrl(acct.prefs.token) }),
    });
  });
  return out;
}

// Calls in the next SHORT_STAFFED_DAYS days with an unfilled position.
export function shortStaffedCalls({ nowMs, settings, shows, items }) {
  const tz = (settings && settings.timezone) || DEFAULT_TIMEZONE;
  const venues = (settings && settings.venues) || [];
  const today = localParts(tz, nowMs).date;
  const last = addDays(today, SHORT_STAFFED_DAYS);
  const snaps = snapshotEntries({ shows, items });
  const out = [];
  (items || []).forEach((row) => {
    const snap = snaps.get(row.id);
    if (!snap || snap.date < today || snap.date > last) return;
    const entry = normalizeEntry({ ...row.data, id: row.id });
    const roles = openRolesFor(entry);
    if (roles.length) out.push({ snap, roles, place: placeText(venues, snap.location) });
  });
  return out.sort((a, b) => `${a.snap.date} ${a.snap.time}`.localeCompare(`${b.snap.date} ${b.snap.time}`));
}

// admins: Map user_id -> { email, prefs: { manager_alerts, token } } — only company admins.
// One email per admin per evening (key = the date), in the same 5 to 9 pm window.
export function computeShortStaffed({ nowMs, settings, shows, items, admins, sent, appUrl, unsubscribeUrl }) {
  const tz = (settings && settings.timezone) || DEFAULT_TIMEZONE;
  const due = dueNow(tz, nowMs);
  if (!due.evening) return [];
  const list = shortStaffedCalls({ nowMs, settings, shows, items });
  if (!list.length) return [];
  const out = [];
  admins.forEach((acct, userId) => {
    if (!acct.prefs.manager_alerts || sent.has(`${userId}|short_staffed|${due.today}`)) return;
    out.push({ userId, kind: 'short_staffed', key: due.today, to: acct.email, token: acct.prefs.token, ...shortStaffedMessage({ items: list, appUrl, unsubscribeUrl: unsubscribeUrl(acct.prefs.token) }) });
  });
  return out;
}
