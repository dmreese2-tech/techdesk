import React from 'react';
import { Download } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { installGuide, useInstall } from './pwa.js';

// One place that says how to put Tech Desk on this device. A one-tap button
// when the browser offers it, and numbered steps for the device in the
// person's hand either way: Safari never offers a button, and Chrome only does
// when it feels like it.
export default function InstallGuide({ compact = false }) {
  const install = useInstall();
  const guide = installGuide({
    ua: typeof navigator === 'undefined' ? '' : navigator.userAgent || '',
    touch: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints || 0,
    standalone: install.standalone,
  });
  if (guide.kind === 'installed') return null;

  return (
    <section aria-label="Install the app">
      <div className="td-mono" style={{ fontSize: 10.5, color: COLOR.blueprint, letterSpacing: '0.08em', marginBottom: 6 }}>INSTALL THE APP</div>
      {install.canPrompt && guide.kind !== 'inapp' && (
        <button
          type="button"
          className="td-focusable"
          onClick={install.prompt}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 48, padding: '0 16px', marginBottom: 10, background: COLOR.amber, color: COLOR.void, border: 'none', borderRadius: 3, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: "'Inter', sans-serif" }}
        >
          <Download size={15} aria-hidden /> Install Tech Desk
        </button>
      )}
      <div className="td-body" style={{ fontSize: compact ? 12.5 : 13, color: COLOR.textPrimary, marginBottom: 6 }}>{guide.title}</div>
      <ol style={{ margin: 0, paddingLeft: 20, color: COLOR.textMuted, fontSize: compact ? 12.5 : 13, lineHeight: 1.6, fontFamily: "'Inter', sans-serif" }}>
        {guide.steps.map((s) => <li key={s} style={{ marginBottom: 4 }}>{s}</li>)}
      </ol>
      <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 8, lineHeight: 1.5 }}>
        Installed, it opens full-screen like any other app, and your upcoming calls stay readable with no signal.
      </div>
    </section>
  );
}
