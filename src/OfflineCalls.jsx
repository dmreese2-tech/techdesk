import React from 'react';
import { WifiOff } from 'lucide-react';
import { COLOR, FONTS } from './theme.jsx';
import { TODAY_STR, formatShortDate, formatTime12h } from './shared.jsx';
import { savedAgo, upcomingFromSnapshot, whenLabel } from './crewHome.js';

// ---------------------------------------------------------------------------
// OFFLINE CALLS — read-only, from the copy saved on this phone.
//
// Shown when the app can't reach the server. It says plainly that it's a saved
// copy and how old, because a call sheet that looks live but is two days stale
// is how someone turns up to a call that moved. No sign-up and no editing:
// those need the server to be the one deciding.
// ---------------------------------------------------------------------------

export default function OfflineCalls({ snapshot, reason, onRetry }) {
  const calls = upcomingFromSnapshot(snapshot, TODAY_STR);
  const ago = savedAgo(snapshot.savedAt, Date.now());
  return (
    <div style={{ minHeight: 'var(--app-min-h)', background: COLOR.void, padding: '16px 16px 32px' }}>
      {FONTS}
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <div
          role="status"
          style={{ display: 'flex', gap: 12, alignItems: 'flex-start', border: `1px solid ${COLOR.amberDim}`, borderLeft: `3px solid ${COLOR.amber}`, borderRadius: 4, background: COLOR.card, padding: '12px 14px', marginBottom: 18 }}
        >
          <WifiOff size={20} color={COLOR.amber} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
          <div className="td-body" style={{ fontSize: 13.5, color: COLOR.textPrimary, lineHeight: 1.5 }}>
            {reason === 'unreachable' ? "Can't reach Tech Desk right now." : "You're offline."} These are your calls as of{' '}
            <strong style={{ fontWeight: 600 }}>{ago}</strong>. Check with your stage manager if you think something has changed.
          </div>
        </div>

        <h1 className="td-display" style={{ fontSize: 20, color: COLOR.textPrimary, letterSpacing: '0.04em', margin: '0 0 12px' }}>
          {snapshot.personName ? `${snapshot.personName}'s calls` : 'My calls'}
        </h1>

        {calls.length === 0 ? (
          <div className="td-body" style={{ fontSize: 14, color: COLOR.textMuted, lineHeight: 1.55 }}>
            Nothing upcoming in the saved copy. Reconnect to see the latest.
          </div>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {calls.map((c, i) => {
              const when = whenLabel(c.date, TODAY_STR);
              return (
                <li key={`${c.date}${c.time}${i}`} style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '12px 14px' }}>
                  <div className="td-mono" style={{ fontSize: 11, color: COLOR.amber, letterSpacing: '0.06em', marginBottom: 4 }}>
                    {formatShortDate(c.date).toUpperCase()}{when ? ` · ${when.toUpperCase()}` : ''}
                  </div>
                  <div className="td-display" style={{ fontSize: 17, color: COLOR.textPrimary, letterSpacing: '0.02em' }}>{c.label || 'Call'}</div>
                  <div className="td-mono" style={{ fontSize: 13, color: COLOR.textMuted, marginTop: 3 }}>
                    {c.time ? `${formatTime12h(c.time)}${c.endTime ? ` – ${formatTime12h(c.endTime)}` : ''}` : 'Time not set'}
                  </div>
                  <div className="td-body" style={{ fontSize: 13, color: COLOR.textSubtle, marginTop: 4 }}>
                    {c.showTitle}{c.location ? ` · ${c.location}` : ''}
                  </div>
                  {c.roles.length > 0 && (
                    <div className="td-body" style={{ fontSize: 13, color: COLOR.signal, marginTop: 4 }}>You: {c.roles.join(', ')}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <button
          type="button"
          className="td-focusable"
          onClick={onRetry}
          style={{ marginTop: 20, minHeight: 48, padding: '0 18px', background: COLOR.amber, color: COLOR.void, border: 'none', borderRadius: 3, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}
        >
          Try again
        </button>
      </div>
    </div>
  );
}
