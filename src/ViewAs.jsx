import React, { useEffect, useMemo, useState } from 'react';
import { Eye, Smartphone, X } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { viewAsMembers } from './persistence.js';
import { bannerText, filterMembers, READ_ONLY_NOTICE } from './viewAs.js';

// ---------------------------------------------------------------------------
// VIEW AS — pick a member, see the app the way they do. Read-only: the
// database says what they may do (32-view-as.sql), the client refuses every
// write while this is on (writeGuard.js). Admin only; the picker never even
// asks unless the dashboard already knows the signed-in account is an admin,
// and the database refuses anyone else regardless.
// ---------------------------------------------------------------------------

export function ViewAsPicker({ orgId, onPick, onClose }) {
  const [members, setMembers] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    viewAsMembers(orgId)
      .then((rows) => { if (!cancelled) setMembers(rows); })
      .catch((err) => { if (!cancelled) setError(err?.message || 'The member list could not be loaded.'); });
    return () => { cancelled = true; };
  }, [orgId]);

  const rows = useMemo(() => filterMembers(members, query), [members, query]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="View the app as another member"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 90, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'max(6vh, calc(var(--safe-top) + 12px)) 16px 6vh' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: COLOR.panel, border: `1px solid ${COLOR.lineBright}`, borderRadius: 6, padding: 20, width: '100%', maxWidth: 520, maxHeight: '80vh', display: 'flex', flexDirection: 'column' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <div className="td-display" style={{ fontSize: 16, color: COLOR.textPrimary, letterSpacing: '0.05em' }}>View as</div>
          <button onClick={onClose} className="td-focusable" aria-label="Close" style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex', minHeight: 32, minWidth: 32, alignItems: 'center', justifyContent: 'center' }}>
            <X size={16} />
          </button>
        </div>
        <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, lineHeight: 1.5, marginBottom: 12 }}>
          See the app the way one member does: their calls, their sign-ups, what they can and cannot edit.
          It is read-only. Nothing you do while viewing is saved, and they are not told.
        </div>
        <input
          className="td-focusable"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, email or role"
          aria-label="Search members"
          style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, color: COLOR.textPrimary, borderRadius: 3, padding: '10px 12px', fontSize: 14, marginBottom: 10 }}
        />
        <div className="td-scrollbar" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {error && <div role="alert" className="td-body" style={{ color: COLOR.amber, fontSize: 13 }}>{error}</div>}
          {!error && members === null && <div className="td-body" style={{ color: COLOR.textSubtle, fontSize: 13 }}>Loading members…</div>}
          {members !== null && rows.length === 0 && <div className="td-body" style={{ color: COLOR.textSubtle, fontSize: 13 }}>No one matches.</div>}
          {rows.map((r) => (
            <button
              key={r.userId}
              type="button"
              className="td-focusable"
              onClick={() => onPick(r)}
              style={{ textAlign: 'left', background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '10px 12px', cursor: 'pointer', minHeight: 44 }}
            >
              <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>{r.primary}</div>
              <div className="td-mono" style={{ fontSize: 10.5, color: r.linked ? COLOR.textSubtle : COLOR.amber, marginTop: 2 }}>{r.secondary}</div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// Sticks to the top of whatever is showing, above the app's own bar, so it is
// never mistaken for the real thing. Inside the phone frame it is just a
// strip: the exit and the picker belong to the window around it.
export function ViewAsBanner({ state, label, loading, error, inFrame, phone, canPhone, onPhone, onChange, onExit }) {
  const btn = { background: 'transparent', color: COLOR.void, border: `1px solid ${COLOR.void}`, borderRadius: 3, padding: '4px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 30, display: 'inline-flex', alignItems: 'center', gap: 5 };
  return (
    <div
      role="status"
      style={{ position: 'sticky', top: 0, zIndex: 85, background: COLOR.amber, color: COLOR.void, padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }}
    >
      <Eye size={15} aria-hidden style={{ flexShrink: 0 }} />
      <span className="td-body" style={{ fontWeight: 700 }}>{loading ? `Loading ${label || 'member'}…` : bannerText(state, label)}</span>
      <span className="td-body" style={{ fontSize: 12, flex: 1, minWidth: 140 }}>
        {error || (inFrame ? 'Read-only.' : READ_ONLY_NOTICE)}
      </span>
      {!inFrame && canPhone && (
        <button type="button" className="td-focusable" onClick={onPhone} style={{ ...btn, background: phone ? COLOR.void : 'transparent', color: phone ? COLOR.amber : COLOR.void }} aria-pressed={phone}>
          <Smartphone size={13} aria-hidden /> Phone view
        </button>
      )}
      {!inFrame && (
        <>
          <button type="button" className="td-focusable" onClick={onChange} style={btn}>Switch</button>
          <button type="button" className="td-focusable" onClick={onExit} style={{ ...btn, background: COLOR.void, color: COLOR.amber }}>Exit</button>
        </>
      )}
    </div>
  );
}

// The app, in a phone-sized window. It is an iframe of this same app, so the
// narrow-screen layout is the real one (its breakpoints see 390px, not the
// width of your monitor) rather than a mock-up of it.
export function PhoneFrame({ userId }) {
  const src = `${window.location.pathname}?viewAs=${encodeURIComponent(userId)}&inFrame=1`;
  return (
    <div style={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '18px 12px 28px', background: COLOR.void, minHeight: 0 }}>
      <div style={{ width: 390, maxWidth: '100%', borderRadius: 30, padding: 10, background: '#05070A', border: `1px solid ${COLOR.lineBright}`, boxShadow: '0 12px 40px rgba(0,0,0,0.55)' }}>
        <iframe
          title="Phone view"
          src={src}
          style={{ width: '100%', height: 'min(780px, calc(100vh - 150px))', minHeight: 520, border: 'none', borderRadius: 22, background: COLOR.void, display: 'block' }}
        />
      </div>
    </div>
  );
}
