import React, { useEffect, useState } from 'react';
import { COLOR } from './theme.jsx';
import { amIAdmin, getNotificationPrefs, setNotificationPrefs } from './persistence.js';

const row = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, minHeight: 56, padding: '8px 14px',
  background: COLOR.card, border: `1px solid ${COLOR.lineBright}`, borderRadius: 4, width: '100%', boxSizing: 'border-box',
};

function Switch({ on, disabled, onChange, label }) {
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className="td-focusable" onClick={() => onChange(!on)}
      style={{ flexShrink: 0, width: 48, height: 28, borderRadius: 14, border: 'none', padding: 3, cursor: disabled ? 'default' : 'pointer', background: on ? COLOR.blueprint : COLOR.lineBright, display: 'flex', alignItems: 'center', justifyContent: on ? 'flex-end' : 'flex-start', opacity: disabled ? 0.6 : 1 }}
    >
      <span style={{ width: 22, height: 22, borderRadius: 11, background: COLOR.textPrimary, display: 'block' }} />
    </button>
  );
}

// Your reminder emails, one switch each. Read when the screen opens; a failed
// change puts the switch back where it was rather than leaving it lying about
// what will be sent.
export default function NotificationPrefs({ orgId }) {
  const [prefs, setPrefs] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    let live = true;
    getNotificationPrefs(orgId).then((p) => { if (live) setPrefs(p); }).catch(() => { if (live) setNote('Could not load your email settings.'); });
    amIAdmin(orgId).then((a) => { if (live) setAdmin(a); }).catch(() => {});
    return () => { live = false; };
  }, [orgId]);

  async function change(patch) {
    const before = prefs;
    setPrefs({ ...prefs, ...patch }); setBusy(true); setNote('');
    try { setPrefs(await setNotificationPrefs(orgId, patch)); }
    catch {
      setPrefs(before);
      setNote(navigator.onLine === false ? 'You are offline. Nothing was changed.' : 'That did not save. Nothing was changed.');
    } finally { setBusy(false); }
  }

  if (!prefs && !note) return null;
  return (
    <section aria-label="Email reminders" style={{ marginTop: 18 }}>
      <div className="td-mono" style={{ fontSize: 10.5, color: COLOR.textSubtle, letterSpacing: '0.08em', marginBottom: 8 }}>EMAIL REMINDERS</div>
      <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, lineHeight: 1.55, marginBottom: 10 }}>
        Sent to the address you sign in with. Each email has only your own calls.
      </div>
      {prefs && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={row}>
            <div>
              <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>The evening before a call</div>
              <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, lineHeight: 1.45 }}>About 5 pm, listing tomorrow's calls.</div>
            </div>
            <Switch on={prefs.eveningBefore} disabled={busy} label="Email me the evening before a call" onChange={(v) => change({ eveningBefore: v })} />
          </div>
          <div style={row}>
            <div>
              <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>Calls that need people</div>
              <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, lineHeight: 1.45 }}>Sunday evening. Leaves out calls that clash with your availability.</div>
            </div>
            <Switch on={prefs.openDigest} disabled={busy} label="Email me about calls that need people" onChange={(v) => change({ openDigest: v })} />
          </div>
          <div style={row}>
            <div>
              <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>When a call you're on changes</div>
              <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, lineHeight: 1.45 }}>If the time or place moves, or the call is cancelled. Usually within 15 minutes.</div>
            </div>
            <Switch on={prefs.callChanges} disabled={busy} label="Email me when a call I am on changes or is cancelled" onChange={(v) => change({ callChanges: v })} />
          </div>
          {admin && (
            <div style={row}>
              <div>
                <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>Short-staffed calls (admins)</div>
                <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, lineHeight: 1.45 }}>Each evening about 5 pm, calls in the next 3 days that still have open positions.</div>
              </div>
              <Switch on={prefs.managerAlerts} disabled={busy} label="Email me about short-staffed calls" onChange={(v) => change({ managerAlerts: v })} />
            </div>
          )}
        </div>
      )}
      {note && <div role="status" className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, marginTop: 10, lineHeight: 1.5 }}>{note}</div>}
    </section>
  );
}
