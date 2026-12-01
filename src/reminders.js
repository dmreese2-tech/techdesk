// ---------------------------------------------------------------------------
// REMINDER EMAILS — who should be told what, right now. Pure: data in, a list
// of messages out. No network, no clock of its own, no React, so the Edge
// Function and the tests run exactly the same code.
//
// Two kinds go out:
//   evening  — 5 pm local the evening before: the calls you are on tomorrow.
//   digest   — Sunday 5 pm local: calls in the next two weeks that still need
//              people and that you could take. Calls that collide with
//              something the person told us (availability) are left out: nobody
//              should be nagged to cover a night they said they cannot do.
//
// One person can be linked to more than one roster record (crew AND cast), so
// everything is grouped by account first and each account gets ONE email of
// each kind. An email holds only that person's own calls. No one else's name,
// contact details or availability ever goes in it.
// ---------------------------------------------------------------------------
import { attachedPersonIds, formatShortDate, formatTime12h, normalizeEntry, openRolesFor } from './scheduleCore.js';
import { conflictsFor } from './availability.js';
import { DEFAULT_TIMEZONE } from './ics.js';
import { placeText, rolesForPerson } from './feed.js';

export const SEND_HOUR = 17; // 5 pm local
// A run that was down at 5 pm still sends at 6 or 7, but not at bedtime.
export const SEND_UNTIL_HOUR = 21;
export const DIGEST_WEEKDAY = 0; // Sunday
export const DIGEST_DAYS = 14;

const pad = (n) => String(n).padStart(2, '0');

// The wall clock in a zone: { date: 'YYYY-MM-DD', minutes, weekday (0=Sunday) }.
export function localParts(tz, nowMs) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short',
    }).formatToParts(new Date(nowMs));
  } catch {
    return localParts(DEFAULT_TIMEZONE, nowMs);
  }
  const get = (t) => parts.find((p) => p.type === t).value;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday };
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// What is due in this zone at this moment: { evening: <date of the calls>|null,
// digest: <key>|null }.
export function dueNow(tz, nowMs) {
  const t = localParts(tz, nowMs);
  const inWindow = t.minutes >= SEND_HOUR * 60 && t.minutes < SEND_UNTIL_HOUR * 60;
  return {
    today: t.date,
    evening: inWindow ? addDays(t.date, 1) : null,
    // The whole evening, not just the first window: a Sunday digest that
    // missed 5 to 9 pm is still worth sending at 10, and the log makes a
    // second send impossible.
    digest: t.weekday === DIGEST_WEEKDAY && t.minutes >= SEND_HOUR * 60 ? t.date : null,
  };
}

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function whenText(entry) {
  const t = entry.time ? formatTime12h(entry.time) : 'Time to be announced';
  return `${formatShortDate(entry.date)} · ${t}`;
}

// ---- the two messages -------------------------------------------------------
export function footer({ appUrl, unsubscribeUrl }) {
  return {
    text: `\n—\nOpen Tech Desk: ${appUrl}\nChoose which emails you get (Me tab), or stop them all: ${unsubscribeUrl}\n`,
    html: `<p style="color:#6b7280;font-size:12px;margin-top:24px">Open <a href="${esc(appUrl)}">Tech Desk</a>. Choose which emails you get on the Me tab, or <a href="${esc(unsubscribeUrl)}">stop them all</a>.</p>`,
  };
}

export function eveningMessage({ name, items, appUrl, unsubscribeUrl, dateStr }) {
  const first = items[0];
  const subject = items.length === 1
    ? `Tomorrow: ${first.label}${first.entry.time ? ` at ${formatTime12h(first.entry.time)}` : ''}`
    : `Tomorrow: ${items.length} calls`;
  const lines = items.map((i) => ({
    head: `${i.label} — ${i.show.title}`,
    when: i.entry.time ? formatTime12h(i.entry.time) : 'Time to be announced',
    place: i.place,
    roles: i.roles.join(', '),
  }));
  const f = footer({ appUrl, unsubscribeUrl });
  const hi = name ? `Hi ${name},` : 'Hi,';
  const text = `${hi}\n\nYour call${items.length > 1 ? 's' : ''} tomorrow (${formatShortDate(dateStr)}):\n\n` +
    lines.map((l) => `• ${l.when} — ${l.head}${l.place ? `\n  Where: ${l.place}` : ''}${l.roles ? `\n  You: ${l.roles}` : ''}`).join('\n\n') + '\n' + f.text;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;color:#111"><p>${esc(hi)}</p><p>Your call${items.length > 1 ? 's' : ''} tomorrow (${esc(formatShortDate(dateStr))}):</p><ul style="padding-left:18px">` +
    lines.map((l) => `<li style="margin-bottom:10px"><strong>${esc(l.when)}</strong> — ${esc(l.head)}${l.place ? `<br>Where: ${esc(l.place)}` : ''}${l.roles ? `<br>You: ${esc(l.roles)}` : ''}</li>`).join('') +
    `</ul>${f.html}</div>`;
  return { subject, text, html };
}

export function digestMessage({ name, items, appUrl, unsubscribeUrl }) {
  const n = items.length;
  const subject = n === 1 ? 'One call needs people' : `${n} calls need people`;
  const f = footer({ appUrl, unsubscribeUrl });
  const hi = name ? `Hi ${name},` : 'Hi,';
  const text = `${hi}\n\nThese calls in the next two weeks still need people, and none of them clashes with the availability you gave us:\n\n` +
    items.map((i) => `• ${whenText(i.entry)} — ${i.label} (${i.show.title})\n  Open: ${i.roles.join(', ')}${i.place ? `\n  Where: ${i.place}` : ''}`).join('\n\n') +
    `\n\nSign up in the app: ${appUrl}\n` + f.text;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;color:#111"><p>${esc(hi)}</p><p>These calls in the next two weeks still need people, and none of them clashes with the availability you gave us:</p><ul style="padding-left:18px">` +
    items.map((i) => `<li style="margin-bottom:10px"><strong>${esc(whenText(i.entry))}</strong> — ${esc(i.label)} (${esc(i.show.title)})<br>Open: ${esc(i.roles.join(', '))}${i.place ? `<br>Where: ${esc(i.place)}` : ''}</li>`).join('') +
    `</ul><p><a href="${esc(appUrl)}">Sign up in Tech Desk</a></p>${f.html}</div>`;
  return { subject, text, html };
}

// ---- the decision -----------------------------------------------------------
// shows:   [{ id, title }]
// items:   [{ id, show_id, data }]            schedule rows
// people:  [{ id, kind, name, user_id, assignments }]   every roster record in the company
// availability: normalised rows (availability.normalizeRow), any person
// accounts: Map user_id -> { email, prefs: { evening_before, open_digest, token } }
//           — members only; the caller leaves out anyone without a usable email
// sent:    Set of `${user_id}|${kind}|${key}` already logged
// unsubscribeUrl: (token) => string
// Returns [{ userId, kind, key, to, subject, text, html, token }].
export function computeReminders({ nowMs, settings, shows, items, people, availability, accounts, sent, appUrl, unsubscribeUrl }) {
  const tz = (settings && settings.timezone) || DEFAULT_TIMEZONE;
  const venues = (settings && settings.venues) || [];
  const due = dueNow(tz, nowMs);
  if (!due.evening && !due.digest) return [];

  const showById = new Map((shows || []).map((s) => [s.id, s]));
  const entries = [];
  (items || []).forEach((row) => {
    const show = showById.get(row.show_id);
    if (!show || !row.data) return;
    const entry = normalizeEntry({ ...row.data, id: row.id });
    if (entry && entry.date) entries.push({ show, entry, attached: attachedPersonIds(entry) });
  });

  const byUser = new Map();
  (people || []).forEach((p) => {
    if (!p.user_id || !accounts.has(p.user_id)) return;
    if (!byUser.has(p.user_id)) byUser.set(p.user_id, []);
    byUser.get(p.user_id).push(p);
  });

  const out = [];
  const labelOf = (entry) => String(entry.label || '').trim() || 'Call';
  const byWhen = (a, b) => `${a.entry.date} ${a.entry.time || ''}`.localeCompare(`${b.entry.date} ${b.entry.time || ''}`);

  byUser.forEach((mine, userId) => {
    const acct = accounts.get(userId);
    const ids = new Set(mine.map((p) => p.id));
    const name = String(mine[0].name || '').split(' ')[0] || '';
    const base = { userId, to: acct.email, token: acct.prefs.token };
    const unsub = unsubscribeUrl(acct.prefs.token);

    if (due.evening && acct.prefs.evening_before && !sent.has(`${userId}|evening|${due.evening}`)) {
      const list = entries
        .filter((e) => e.entry.date === due.evening && [...ids].some((id) => e.attached.has(id)))
        .map((e) => ({ ...e, label: labelOf(e.entry), place: placeText(venues, e.entry.location), roles: rolesForPerson({ entry: e.entry, show: e.show, people: mine }) }))
        .sort(byWhen);
      if (list.length) out.push({ ...base, kind: 'evening', key: due.evening, ...eveningMessage({ name, items: list, appUrl, unsubscribeUrl: unsub, dateStr: due.evening }) });
    }

    if (due.digest && acct.prefs.open_digest && !sent.has(`${userId}|digest|${due.digest}`)) {
      const last = addDays(due.today, DIGEST_DAYS);
      const list = entries
        .filter((e) => e.entry.openSignup && e.entry.date > due.today && e.entry.date <= last)
        .filter((e) => ![...ids].some((id) => e.attached.has(id)))
        .filter((e) => ![...ids].some((id) => conflictsFor(availability, id, e.entry).length > 0))
        .map((e) => ({ ...e, label: labelOf(e.entry), place: placeText(venues, e.entry.location), roles: openRolesFor(e.entry) }))
        .filter((e) => e.roles.length > 0)
        .sort(byWhen);
      if (list.length) out.push({ ...base, kind: 'digest', key: due.digest, ...digestMessage({ name, items: list, appUrl, unsubscribeUrl: unsub }) });
    }
  });
  return out;
}
