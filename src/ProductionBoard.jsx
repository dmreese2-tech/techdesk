import { useEffect, useRef, useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { STAGES, STAGE_LABELS, daysUntil, formatShortDate, nextMilestone, nextStage, showContentsSummary, showStage, showTooBigToDelete, stageFields, statusMetaFor, strikeDueSince, venueNames } from './shared.jsx';
import { pastOpeningLabel } from './boardWords.js';

// PRODUCTION BOARD — the dashboard cards, the add and edit production forms,
// and the Get started checklist.

// ---------------------------------------------------------------------------
// PHASE RULE — a tick-strip like a stage-measure, not decoration: it encodes
// where each production actually sits in the build calendar.
// ---------------------------------------------------------------------------
export function PhaseRule({ stage }) {
  const activeIndex = STAGES.indexOf(stage);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, marginTop: 14 }}>
      {STAGES.map((p, i) => (
        <div key={p} style={{ flex: 1 }}>
          <div
            style={{
              height: 3,
              background: i <= activeIndex ? COLOR.amber : COLOR.line,
              borderRadius: 1,
            }}
          />
          <div
            className="td-mono"
            style={{
              fontSize: 12,
              marginTop: 4,
              color: i === activeIndex ? COLOR.amber : COLOR.textFaint,
              letterSpacing: '0.05em',
            }}
          >
            {STAGE_LABELS[p].slice(0, 3).toUpperCase()}
          </div>
        </div>
      ))}
    </div>
  );
}
// ---------------------------------------------------------------------------
// SHOW CARD
// ---------------------------------------------------------------------------
// The card's own way through the stages: one button to the next stage, and
// once the schedule is over, a question whether to strike the show. Striking
// asks first, because it takes the show off the board.
const STRIKE_LATER_KEY = (id) => `td-strike-later-${id}`;

function readStrikeLater(id) {
  try {
    return window.localStorage.getItem(STRIKE_LATER_KEY(id)) || '';
  } catch {
    return '';
  }
}

function StageControls({ show, stage, onStage }) {
  const [confirming, setConfirming] = useState(false);
  const [laterFor, setLaterFor] = useState(() => readStrikeLater(show.id));
  const dueSince = strikeDueSince(show);
  const asking = !!dueSince && laterFor !== dueSince;
  const next = nextStage(stage);

  const later = () => {
    try {
      window.localStorage.setItem(STRIKE_LATER_KEY(show.id), dueSince);
    } catch {
      // Private browsing — the question just comes back next visit.
    }
    setLaterFor(dueSince);
  };

  const small = {
    background: 'transparent',
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    color: COLOR.textMuted,
    fontSize: 12,
    fontWeight: 600,
    padding: '7px 12px',
    minHeight: 36,
    cursor: 'pointer',
  };
  const strikeBtn = { ...small, border: `1px solid ${COLOR.amber}`, color: COLOR.amber };

  if (confirming) {
    return (
      <div role="group" aria-label="Strike this show" style={{ marginTop: 12, padding: '10px 12px', border: `1px solid ${COLOR.amberDim}`, borderRadius: 3 }}>
        <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, marginBottom: 8 }}>
          Strike {show.title}? It moves to Past shows, and you can bring it back from there.
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="td-focusable" style={strikeBtn} onClick={() => { setConfirming(false); onStage('struck'); }}>Strike</button>
          <button className="td-focusable" style={small} onClick={() => setConfirming(false)}>Keep</button>
        </div>
      </div>
    );
  }

  if (stage === 'struck') {
    return (
      <div style={{ marginTop: 12 }}>
        <button className="td-focusable" style={small} onClick={() => onStage('run')}>Bring back</button>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      {asking && (
        <div style={{ marginBottom: 10, padding: '10px 12px', border: `1px solid ${COLOR.amberDim}`, borderRadius: 3 }}>
          <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, marginBottom: 8 }}>
            {(show.schedule || []).length > 0
              ? `Everything on the schedule finished ${formatShortDate(dueSince)}. Strike the show?`
              : `It opened ${formatShortDate(dueSince)} and has nothing on the schedule. Strike the show?`}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="td-focusable" style={strikeBtn} onClick={() => setConfirming(true)}>Strike</button>
            <button className="td-focusable" style={small} onClick={later}>Not yet</button>
          </div>
        </div>
      )}
      {next && !asking && (
        <button
          className="td-focusable"
          style={next === 'struck' ? strikeBtn : small}
          onClick={() => (next === 'struck' ? setConfirming(true) : onStage(next))}
        >
          {next === 'struck' ? 'Strike show' : `Move to ${STAGE_LABELS[next]}`}
        </button>
      )}
    </div>
  );
}

export function ShowCard({ show, isCurrent, onSetCurrent, onEdit, onStage }) {
  const stage = showStage(show);
  const meta = statusMetaFor(show);
  const dtOpen = daysUntil(show.openDate);
  const [hover, setHover] = useState(false);
  const schedule = show.schedule || [];
  const next = nextMilestone(schedule);

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        background: hover ? COLOR.cardHover : COLOR.card,
        border: `1px solid ${isCurrent ? COLOR.amber : COLOR.line}`,
        borderRadius: 4,
        padding: '18px 18px 16px',
        transition: 'background 0.15s ease',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.blueprint, letterSpacing: '0.08em', marginBottom: 4 }}>
            {show.venue.toUpperCase()}
          </div>
          <h3 className="td-display" style={{ fontSize: 20, fontWeight: 600, color: COLOR.textPrimary, letterSpacing: '0.02em', margin: 0 }}>
            {show.title}
          </h3>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
          {onEdit && (
            <button
              className="td-focusable"
              onClick={onEdit}
              title="Edit production"
              aria-label="Edit production"
              style={{ background: 'none', border: 'none', padding: 0, margin: '-10px 2px -10px -10px', minWidth: 36, minHeight: 36, cursor: 'pointer', color: COLOR.textSubtle, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Pencil size={15} />
            </button>
          )}
          <span
            className={meta.cls}
            style={{
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: meta.color,
              display: 'inline-block',
            }}
          />
          <span className="td-mono" style={{ fontSize: 12, color: meta.color, letterSpacing: '0.05em' }}>
            {meta.label.toUpperCase()}
          </span>
        </div>
      </div>

      <div className="td-body" style={{ fontSize: 13, color: COLOR.textMuted, marginTop: 10 }}>
        Directed by {show.director}
      </div>

      <PhaseRule stage={stage} />
      {onStage && <StageControls show={show} stage={stage} onStage={onStage} />}

      <div style={{ marginTop: 14 }}>
        <span className="td-mono" style={{ fontSize: 12, color: next ? COLOR.amber : COLOR.textFaint, letterSpacing: '0.04em' }}>
          {next ? `NEXT: ${next.label.toUpperCase()} · ${formatShortDate(next.date)}` : schedule.length > 0 ? 'SCHEDULE COMPLETE' : 'NO SCHEDULE YET'}
        </span>
      </div>

      <div
        style={{
          marginTop: 16,
          paddingTop: 14,
          borderTop: `1px solid ${COLOR.line}`,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
        }}
      >
        <div>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, marginBottom: 3 }}>TODAY'S CALL</div>
          <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary }}>{show.crewCallToday}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="td-mono" style={{ fontSize: 22, color: dtOpen >= 0 && dtOpen <= 7 ? COLOR.amber : COLOR.textPrimary, lineHeight: 1 }}>
            {dtOpen > 0 ? dtOpen : dtOpen === 0 ? 'OPENS' : '—'}
          </div>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em' }}>
            {dtOpen > 0 ? 'DAYS TO OPEN' : dtOpen === 0 ? 'TONIGHT' : pastOpeningLabel(show.status)}
          </div>
        </div>
      </div>

      <button
        onClick={onSetCurrent}
        disabled={isCurrent}
        className="td-focusable"
        style={{
          marginTop: 14,
          width: '100%',
          background: isCurrent ? 'transparent' : COLOR.panel,
          color: isCurrent ? COLOR.amber : COLOR.textMuted,
          border: `1px solid ${isCurrent ? COLOR.amberDim : COLOR.line}`,
          borderRadius: 3,
          padding: '7px 0',
          fontSize: 12,
          fontFamily: "'Inter', sans-serif",
          fontWeight: 600,
          letterSpacing: '0.02em',
          cursor: isCurrent ? 'default' : 'pointer',
        }}
      >
        {isCurrent ? "You're working on this" : 'Work on this show'}
      </button>
    </div>
  );
}
// ---------------------------------------------------------------------------
// GET STARTED — the order a show actually gets built in. Each step leans on
// the ones above it: scenes before anything that references a scene, schedule
// before calls, cast before the audio plot. Steps tick themselves off from
// real data rather than from a checkbox someone has to remember to tick.
// ---------------------------------------------------------------------------
export function GetStarted({ steps, onGo, hasShow }) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('td-getstarted-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('td-getstarted-collapsed', next ? '1' : '0');
      } catch {
        // Private browsing — collapsing just won't be remembered.
      }
      return next;
    });
  };

  const doneCount = steps.filter((s) => s.done).length;

  return (
    <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '16px 18px', marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
        <div>
          <div className="td-display" style={{ fontSize: 14, color: COLOR.textPrimary, letterSpacing: '0.05em' }}>Get started</div>
          <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 4 }}>
            Build a show in this order and nothing has to be redone.
            {hasShow ? '' : ' Create a production below to unlock the show-specific steps.'}
          </div>
        </div>
        <button
          onClick={toggle}
          className="td-focusable"
          style={{ background: 'transparent', border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textMuted, fontSize: 12, padding: '5px 10px', cursor: 'pointer', whiteSpace: 'nowrap' }}
        >
          {doneCount}/{steps.length} · {collapsed ? 'Show' : 'Hide'}
        </button>
      </div>

      {!collapsed && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 14 }}>
          {steps.map((step, i) => (
            <button
              key={step.label}
              onClick={() => onGo(step.target)}
              className="td-focusable"
              style={{ display: 'flex', alignItems: 'flex-start', gap: 12, background: 'transparent', border: 'none', borderRadius: 3, padding: '8px', cursor: 'pointer', textAlign: 'left' }}
            >
              <span className="td-mono" style={{ width: 22, flexShrink: 0, fontSize: 12, color: step.done ? COLOR.green : COLOR.textFaint, paddingTop: 2 }}>
                {step.done ? '✓' : String(i + 1).padStart(2, '0')}
              </span>
              <span style={{ flex: 1 }}>
                <span className="td-body" style={{ display: 'block', fontSize: 13, color: step.done ? COLOR.textMuted : COLOR.textPrimary }}>{step.label}</span>
                <span className="td-body" style={{ display: 'block', fontSize: 12, color: COLOR.textSubtle, marginTop: 2 }}>{step.note}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
// Deleting a show can't be undone, so it asks first, says what goes with it,
// points to Strike for a show that is only finished, and wants the show's
// name typed before the button works.
function DeleteShow({ show, cueCount, onDelete }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const matches = typed.trim().toLowerCase() === String(show.title || '').trim().toLowerCase() && typed.trim() !== '';

  if (open && showTooBigToDelete(show, cueCount)) {
    return (
      <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, padding: '8px 4px' }}>
        {show.title} has more than 1000 cues or items, which is more than the app deletes at once. Strike it instead, or ask for it to be deleted in the database.
      </div>
    );
  }

  if (!open) {
    return (
      <button
        className="td-focusable"
        onClick={() => setOpen(true)}
        style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', border: 'none', color: COLOR.textSubtle, fontSize: 12, fontWeight: 600, padding: '8px 4px', minHeight: 36, cursor: 'pointer' }}
      >
        <Trash2 size={14} /> Delete show
      </button>
    );
  }

  return (
    <div role="group" aria-label="Delete this show" style={{ marginTop: 14, padding: '12px 14px', border: `1px solid ${COLOR.red}`, borderRadius: 3 }}>
      <div className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary, marginBottom: 6 }}>
        Delete {show.title} for good? {showContentsSummary(show, cueCount)} People and inventory stay, without their positions on this show. This can't be undone.
      </div>
      <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, marginBottom: 10 }}>
        If the show is only over, strike it instead. It moves to Past shows and keeps everything.
      </div>
      <label className="td-mono" htmlFor={`delete-${show.id}`} style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 5, display: 'block' }}>
        TYPE THE SHOW'S NAME TO DELETE IT
      </label>
      <input
        id={`delete-${show.id}`}
        className="td-focusable"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        autoComplete="off"
        style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '8px 10px', color: COLOR.textPrimary, fontSize: 13, width: '100%', marginBottom: 10 }}
      />
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          className="td-focusable"
          disabled={!matches || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onDelete();
            } finally {
              setBusy(false);
            }
          }}
          style={{ background: matches ? COLOR.red : 'transparent', color: matches ? COLOR.void : COLOR.textFaint, border: `1px solid ${matches ? COLOR.red : COLOR.line}`, borderRadius: 3, padding: '8px 14px', minHeight: 36, fontSize: 12, fontWeight: 600, cursor: matches && !busy ? 'pointer' : 'not-allowed' }}
        >
          {busy ? 'Deleting…' : 'Delete show'}
        </button>
        <button
          className="td-focusable"
          onClick={() => { setOpen(false); setTyped(''); }}
          style={{ background: 'transparent', color: COLOR.textMuted, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '8px 14px', minHeight: 36, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
        >
          Keep it
        </button>
      </div>
    </div>
  );
}

export function EditShowForm({ show, venues, onSave, onClose, onDelete, cueCount = 0 }) {
  // Places carry addresses now; a production still stores just the name.
  const venueOptions = venueNames(venues);
  const [title, setTitle] = useState(show.title || '');
  const [venue, setVenue] = useState(show.venue || venueNames(venues)[0] || 'Mainstage');
  const [director, setDirector] = useState(show.director === 'Unassigned' ? '' : show.director || '');
  const [stage, setStage] = useState(showStage(show));
  const [openDate, setOpenDate] = useState(show.openDate || '');

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '8px 10px',
    color: COLOR.textPrimary,
    fontSize: 13,
    width: '100%',
  };
  const labelStyle = { fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 5, display: 'block' };

  // The form opens where the card was. On a phone the cards are one long
  // column, so bring it into view or the tap looks like it did nothing.
  const boxRef = useRef(null);
  useEffect(() => {
    const el = boxRef.current;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [show.id]);

  return (
    <div ref={boxRef} style={{ gridColumn: '1 / -1', scrollMarginTop: 'calc(var(--topbar-h, 44px) + var(--safe-top, 0px) + 12px)', background: COLOR.card, border: `1px solid ${COLOR.lineBright}`, borderRadius: 4, padding: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div className="td-display" style={{ fontSize: 14, color: COLOR.textPrimary, letterSpacing: '0.05em' }}>Edit production</div>
        <button onClick={onClose} className="td-focusable" style={{ background: 'none', border: 'none', cursor: 'pointer', color: COLOR.textSubtle, minWidth: 36, minHeight: 36, margin: -10, display: 'flex', alignItems: 'center', justifyContent: 'center' }} aria-label="Close">
          <X size={16} />
        </button>
      </div>

      <div className="td-form-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <label className="td-mono" style={labelStyle}>TITLE</label>
          <input className="td-focusable" style={inputStyle} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label className="td-mono" style={labelStyle}>VENUE</label>
          <select className="td-focusable" style={inputStyle} value={venue} onChange={(e) => setVenue(e.target.value)}>
            {(venueOptions.includes(venue) ? venueOptions : [venue, ...venueOptions]).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="td-mono" style={labelStyle}>OPENS</label>
          <input className="td-focusable" type="date" style={inputStyle} value={openDate} onChange={(e) => setOpenDate(e.target.value)} />
        </div>
      </div>

      <div className="td-form-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 2fr', gap: 12 }}>
        <div>
          <label className="td-mono" style={labelStyle}>DIRECTOR</label>
          <input className="td-focusable" style={inputStyle} value={director} onChange={(e) => setDirector(e.target.value)} placeholder="Unassigned" />
        </div>
        <div>
          <label className="td-mono" style={labelStyle}>STAGE</label>
          <select className="td-focusable" style={inputStyle} value={stage} onChange={(e) => setStage(e.target.value)}>
            {STAGES.map((p) => (
              <option key={p} value={p}>{STAGE_LABELS[p]}</option>
            ))}
          </select>
        </div>
      </div>

      <button
        className="td-focusable"
        disabled={!title.trim()}
        onClick={() => {
          onSave({
            title: title.trim(),
            venue,
            director: director.trim() || 'Unassigned',
            ...stageFields(stage),
            openDate,
          });
        }}
        style={{
          marginTop: 14,
          background: title.trim() ? COLOR.amber : COLOR.slateDim,
          color: title.trim() ? COLOR.void : COLOR.textFaint,
          border: 'none',
          borderRadius: 3,
          padding: '9px 16px',
          fontSize: 12,
          fontWeight: 600,
          letterSpacing: '0.03em',
          cursor: title.trim() ? 'pointer' : 'not-allowed',
        }}
      >
        Save changes
      </button>
      {onDelete && (
        <div style={{ marginTop: 10, borderTop: `1px solid ${COLOR.line}`, paddingTop: 6 }}>
          <DeleteShow show={show} cueCount={cueCount} onDelete={onDelete} />
        </div>
      )}
    </div>
  );
}
export function NewShowForm({ venues, onAdd, onClose }) {
  const venueOptions = venueNames(venues);
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState(venueNames(venues)[0] || 'Mainstage');
  const [openDate, setOpenDate] = useState('2026-09-01');

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '8px 10px',
    color: COLOR.textPrimary,
    fontSize: 13,
    width: '100%',
  };
  const labelStyle = { fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 5, display: 'block' };

  return (
    <div style={{ background: COLOR.card, border: `1px solid ${COLOR.lineBright}`, borderRadius: 4, padding: 18, marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <div className="td-display" style={{ fontSize: 14, color: COLOR.textPrimary, letterSpacing: '0.05em' }}>Add production</div>
        <button onClick={onClose} className="td-focusable" style={{ background: 'none', border: 'none', cursor: 'pointer', color: COLOR.textSubtle, minWidth: 36, minHeight: 36, margin: -10, display: 'flex', alignItems: 'center', justifyContent: 'center' }} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <div className="td-form-grid" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
        <div>
          <label className="td-mono" style={labelStyle}>TITLE</label>
          <input className="td-focusable" style={inputStyle} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Show title" />
        </div>
        <div>
          <label className="td-mono" style={labelStyle}>VENUE</label>
          <select className="td-focusable" style={inputStyle} value={venue} onChange={(e) => setVenue(e.target.value)}>
            {venueOptions.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="td-mono" style={labelStyle}>OPENS</label>
          <input className="td-focusable" type="date" style={inputStyle} value={openDate} onChange={(e) => setOpenDate(e.target.value)} />
        </div>
      </div>

      <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 12 }}>
        Load-in, rehearsals, and strike get built out in the Schedule section once this show is on the board.
      </div>

      <button
        className="td-focusable"
        disabled={!title.trim()}
        onClick={() => {
          onAdd({
            id: `s${Date.now()}`,
            title: title.trim(),
            venue,
            director: 'Unassigned',
            phase: 'design',
            status: 'standby',
            openDate,
            crewCallToday: '—',
            headcountToday: 0,
            schedule: [],
          });
        }}
        style={{
          marginTop: 14,
          background: title.trim() ? COLOR.amber : COLOR.slateDim,
          color: title.trim() ? COLOR.void : COLOR.textFaint,
          border: 'none',
          borderRadius: 3,
          padding: '9px 16px',
          fontSize: 12,
          fontWeight: 600,
          letterSpacing: '0.03em',
          cursor: title.trim() ? 'pointer' : 'not-allowed',
        }}
      >
        Add to board
      </button>
    </div>
  );
}
