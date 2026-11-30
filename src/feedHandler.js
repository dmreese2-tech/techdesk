// ---------------------------------------------------------------------------
// THE CALENDAR FEED ENDPOINT, minus the server.
//
// handleCalendar takes a Request and an environment and returns a Response. It
// talks to the database through PostgREST with the service role, using the
// fetch it is given, so the same code runs in the Edge Function and in tests
// against a fake database.
//
// The only credential a caller presents is the token in the path. Everything
// that can go wrong with it — malformed, unknown, replaced by a reset, owner
// no longer a member — gets the same bare 404, so the response never tells a
// guesser anything.
// ---------------------------------------------------------------------------
/* global Response, URL */
import { buildFeed } from './feed.js';

const TOKEN = /^[0-9a-f]{64}$/;
const PAGE = 1000;

const text = (status, body, extra = {}) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const notFound = () => text(404, 'Not found');

export async function handleCalendar(req, { supabaseUrl, serviceKey, fetchImpl, nowMs, appUrl }) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed', { Allow: 'GET, HEAD' });

  const last = new URL(req.url).pathname.split('/').filter(Boolean).pop() || '';
  const token = last.replace(/\.ics$/i, '');
  if (!TOKEN.test(token)) return notFound();

  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const get = async (path) => {
    const res = await fetchImpl(`${supabaseUrl}/rest/v1/${path}`, { headers });
    if (!res.ok) throw new Error(`database ${res.status} on ${path.split('?')[0]}`);
    return res.json();
  };
  // PostgREST caps a response (1000 rows by default), so page until a short one.
  const getAll = async (path) => {
    const rows = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await get(`${path}&order=id&limit=${PAGE}&offset=${offset}`);
      rows.push(...page);
      if (page.length < PAGE) return rows;
    }
  };

  try {
    const [feed] = await get(`calendar_feeds?token=eq.${token}&select=user_id,org_id&limit=1`);
    if (!feed) return notFound();
    const org = encodeURIComponent(feed.org_id);
    const user = encodeURIComponent(feed.user_id);

    // A link outlives nothing: leave the company and the calendar goes dark.
    const [member] = await get(`org_members?org_id=eq.${org}&user_id=eq.${user}&select=user_id&limit=1`);
    if (!member) return notFound();

    const [people, shows, items, settingsRows] = await Promise.all([
      get(`people?org_id=eq.${org}&user_id=eq.${user}&select=id,kind,name,assignments`),
      getAll(`shows?org_id=eq.${org}&select=id,title`),
      getAll(`show_items?org_id=eq.${org}&module=eq.schedule&select=id,show_id,data`),
      get(`org_settings?org_id=eq.${org}&select=timezone,venues&limit=1`),
    ]);

    const body = buildFeed({ shows, items, people, settings: settingsRows[0] || {}, nowMs, appUrl, name: 'Tech Desk calls' });
    return new Response(req.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="tech-desk.ics"',
        // Private and never cached by a shared proxy: it is one person's schedule.
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
    });
  } catch (e) {
    // Never log the URL: it contains the token.
    console.error('calendar feed failed:', e && e.message);
    return text(500, 'Something went wrong. Try again in a minute.');
  }
}
