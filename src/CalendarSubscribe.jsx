import React, { useState } from 'react';
import { CalendarDays, Copy, RefreshCw } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { feedLinks } from './feed.js';
import { getCalendarFeedToken, resetCalendarFeedToken } from './persistence.js';

const btn = {
  display: 'flex', alignItems: 'center', gap: 10, minHeight: 48, padding: '0 14px',
  background: COLOR.card, color: COLOR.textPrimary, border: `1px solid ${COLOR.lineBright}`,
  borderRadius: 4, fontSize: 14, cursor: 'pointer', fontFamily: "'Inter', sans-serif", textAlign: 'left', width: '100%',
};

// The link is made on the first tap, not when the screen opens, so looking at
// the Me tab does not mint a secret for everyone who ever visits it.
export default function CalendarSubscribe({ orgId }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  async function withLink(run, then) {
    setBusy(true); setNote('');
    try {
      const links = feedLinks(import.meta.env.VITE_SUPABASE_URL, await run());
      if (!links) throw new Error('no link');
      await then(links);
    } catch {
      setNote(navigator.onLine === false ? 'You are offline. Try again with a connection.' : 'That did not work. Try again in a moment.');
    } finally { setBusy(false); }
  }

  const subscribe = () => withLink(() => getCalendarFeedToken(orgId), (l) => { window.location.href = l.webcal; });
  const copy = () => withLink(() => getCalendarFeedToken(orgId), async (l) => {
    await navigator.clipboard.writeText(l.https);
    setNote('Link copied. In Google Calendar: Other calendars → From URL.');
  });
  const reset = () => withLink(() => resetCalendarFeedToken(orgId), async (l) => {
    setConfirmReset(false);
    await navigator.clipboard.writeText(l.https).catch(() => {});
    setNote('New link made and copied. The old one no longer works, so subscribe again.');
  });

  return (
    <section aria-label="Calendar" style={{ marginTop: 18 }}>
      <div className="td-mono" style={{ fontSize: 10.5, color: COLOR.textSubtle, letterSpacing: '0.08em', marginBottom: 8 }}>CALENDAR</div>
      <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, lineHeight: 1.55, marginBottom: 10 }}>
        Put your calls in your phone's calendar. They update on their own when a call moves; Google Calendar can take several hours to catch up.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <button type="button" className="td-focusable" disabled={busy} onClick={subscribe} style={btn}>
          <CalendarDays size={16} aria-hidden /> Subscribe in my calendar
        </button>
        <button type="button" className="td-focusable" disabled={busy} onClick={copy} style={btn}>
          <Copy size={16} aria-hidden /> Copy my calendar link
        </button>
        {!confirmReset ? (
          <button type="button" className="td-focusable" disabled={busy} onClick={() => { setConfirmReset(true); setNote(''); }} style={{ ...btn, color: COLOR.textSubtle }}>
            <RefreshCw size={16} aria-hidden /> Reset my calendar link
          </button>
        ) : (
          <div style={{ background: COLOR.card, border: `1px solid ${COLOR.amber}`, borderRadius: 4, padding: 12 }}>
            <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, lineHeight: 1.5, marginBottom: 10 }}>
              Do this if the link got shared by mistake. Your old link stops working right away and your calendar will need to subscribe again.
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="td-focusable" disabled={busy} onClick={reset} style={{ ...btn, justifyContent: 'center', borderColor: COLOR.amber, color: COLOR.amber }}>Reset link</button>
              <button type="button" className="td-focusable" disabled={busy} onClick={() => setConfirmReset(false)} style={{ ...btn, justifyContent: 'center' }}>Keep it</button>
            </div>
          </div>
        )}
      </div>
      {note && <div role="status" className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, marginTop: 10, lineHeight: 1.5 }}>{note}</div>}
      <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle, marginTop: 10, lineHeight: 1.5 }}>
        Keep this link private. Anyone who has it can see your calls.
      </div>
    </section>
  );
}
