// Two notices about saving, shown over the app.
//
// SaveProblemBanner: a save (or a refresh of the team's changes) failed after
// the company's data loaded. The screen stays where it is, nothing typed is
// lost, and the banner says what didn't save and tries again.
//
// UndoToast: something was just removed. Undo puts it back. It goes away on
// its own after a few seconds, or when the next removal replaces it.
import React, { useEffect } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { saveProblemText } from './saveProblem.js';

export const UNDO_SECONDS = 8;

const button = {
  background: 'transparent',
  color: COLOR.amber,
  border: `1px solid ${COLOR.amber}`,
  borderRadius: 4,
  minHeight: 36,
  padding: '0 14px',
  fontSize: 13,
  cursor: 'pointer',
  flexShrink: 0,
};

export function SaveProblemBanner({ problem, onRetry }) {
  if (!problem) return null;
  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        background: COLOR.panel,
        borderBottom: `1px solid ${COLOR.amber}`,
        padding: '10px 16px',
      }}
    >
      <AlertTriangle size={16} color={COLOR.amber} style={{ flexShrink: 0 }} aria-hidden="true" />
      <span className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary, flex: '1 1 240px' }}>
        {saveProblemText(problem)}
      </span>
      <button type="button" className="td-focusable" onClick={onRetry} style={button}>
        Try again
      </button>
    </div>
  );
}

export function UndoToast({ offer, onDone }) {
  useEffect(() => {
    if (!offer) return undefined;
    const t = setTimeout(onDone, UNDO_SECONDS * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer && offer.id]);
  if (!offer) return null;
  return (
    <div
      role="status"
      style={{
        position: 'fixed',
        left: '50%',
        // Above the permission notice, which sits at 24px.
        bottom: 'calc(84px + var(--safe-bottom))',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        background: COLOR.panel,
        border: `1px solid ${COLOR.lineBright}`,
        borderRadius: 4,
        padding: '8px 10px 8px 16px',
        zIndex: 91,
        maxWidth: 'calc(100vw - 32px)',
      }}
    >
      <span className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary }}>{offer.message}</span>
      <button
        type="button"
        className="td-focusable"
        onClick={() => {
          offer.restore();
          onDone();
        }}
        style={{ ...button, display: 'flex', alignItems: 'center', gap: 6 }}
      >
        <RotateCcw size={13} aria-hidden="true" /> Undo
      </button>
    </div>
  );
}
