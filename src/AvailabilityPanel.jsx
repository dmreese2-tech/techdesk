import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { assignmentsFor, attachedPersonIds, isFullyCovered, ROSTER_KEYS } from './shared.jsx';
import { describeRow, formatRange, rollupForEntry, suggestFor } from './availability.js';

// ---------------------------------------------------------------------------
// AVAILABILITY PANEL — what a stage manager sees under one call.
//
// Two questions, in the order they get asked on a Sunday night:
//   1. Of the people already on this call (ticked or signed up), who has told
//      us they cannot make it, who has said they are free, and who has not
//      answered?
//   2. For each position still short, who should I ask — people who said they
//      are free first, then people who have not said, never people who have
//      told us they cannot.
//
// It reads availability rows only; it never writes. Rows are visible to the
// people who can manage the schedule (see migration 26), so for anyone else
// this component is not rendered at all.
// ---------------------------------------------------------------------------

const PERSON_TYPE_TO_ROSTER = { crew: 'crew', actor: 'actors', musician: 'musicians', staff: 'staff' };
const MAX_SUGGESTIONS = 6;

function findPerson(rosters, id) {
  for (const key of ROSTER_KEYS) {
    const hit = (rosters[key] || []).find((p) => p.id === id);
    if (hit) return hit;
  }
  return null;
}

const dot = (color) => <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: color, display: 'inline-block', flexShrink: 0 }} />;

export function AvailabilityPanel({ entry, show, rosters, availability }) {
  const [open, setOpen] = useState(false);

  const attached = useMemo(
    () => [...attachedPersonIds(entry)].map((id) => findPerson(rosters, id)).filter(Boolean),
    [entry, rosters]
  );
  const roll = useMemo(() => rollupForEntry(availability, entry, attached), [availability, entry, attached]);

  const shortSlots = (entry.slots || []).filter((s) => !isFullyCovered(entry, s));
  const asks = useMemo(
    () =>
      shortSlots.map((slot) => {
        const roster = (rosters[PERSON_TYPE_TO_ROSTER[slot.personType]] || []).filter(
          (p) => assignmentsFor(p, show.id).length > 0
        );
        const taken = new Set((slot.signups || []).map((s) => s.personId));
        return { slot, list: suggestFor(availability, entry, roster, taken) };
      }),
    [shortSlots, rosters, show.id, availability, entry]
  );

  if (attached.length === 0 && shortSlots.length === 0) return null;

  const summary = [
    roll.conflict.length > 0 && { text: `${roll.conflict.length} conflict${roll.conflict.length === 1 ? '' : 's'}`, color: COLOR.red },
    roll.clear.length > 0 && { text: `${roll.clear.length} free`, color: COLOR.signal },
    roll.unknown.length > 0 && { text: `${roll.unknown.length} not answered`, color: COLOR.textSubtle },
  ].filter(Boolean);

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${COLOR.line}` }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="td-focusable td-view-control"
        style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', padding: '4px 0', cursor: 'pointer', width: '100%', textAlign: 'left', flexWrap: 'wrap' }}
      >
        <ChevronRight size={12} color={COLOR.textSubtle} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' }} />
        <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.04em' }}>AVAILABILITY</span>
        {summary.length === 0 && <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>no one on this call yet</span>}
        {summary.map((s) => (
          <span key={s.text} className="td-mono" style={{ fontSize: 12, color: s.color }}>{s.text}</span>
        ))}
      </button>

      {open && (
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {roll.conflict.length > 0 && (
            <div>
              <div className="td-mono" style={{ fontSize: 12, color: COLOR.red, letterSpacing: '0.04em', marginBottom: 4 }}>CAN'T MAKE IT</div>
              {roll.conflict.map(({ person, conflicts, wholeCall }) => (
                <div key={person.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', padding: '2px 0' }}>
                  {dot(COLOR.red)}
                  <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary }}>{person.name}</span>
                  <span className="td-mono" style={{ fontSize: 12, color: COLOR.textMuted }}>
                    {wholeCall ? 'whole call' : 'part of the call'} · {conflicts.map((c) => describeRow(c.row)).join('; ')}
                  </span>
                  {conflicts.some((c) => c.row.reason) && (
                    <span className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle }}>
                      “{conflicts.map((c) => c.row.reason).filter(Boolean).join('; ')}”
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {roll.clear.length > 0 && (
            <div>
              <div className="td-mono" style={{ fontSize: 12, color: COLOR.signal, letterSpacing: '0.04em', marginBottom: 4 }}>SAID THEY'RE FREE</div>
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted }}>{roll.clear.map((x) => x.person.name).join(', ')}</div>
            </div>
          )}

          {roll.unknown.length > 0 && (
            <div>
              <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.04em', marginBottom: 4 }}>HAVEN'T ANSWERED</div>
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted }}>{roll.unknown.map((x) => x.person.name).join(', ')}</div>
            </div>
          )}

          {asks.length > 0 && (
            <div>
              <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.04em', marginBottom: 4 }}>WHO TO ASK FOR OPEN POSITIONS</div>
              {asks.map(({ slot, list }) => (
                <div key={slot.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', padding: '2px 0' }}>
                  <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, minWidth: 110 }}>{slot.role || 'Unnamed position'}</span>
                  {list.length === 0 ? (
                    <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>no one on the production is free for it</span>
                  ) : (
                    <>
                      {list.slice(0, MAX_SUGGESTIONS).map(({ person, status }) => (
                        <span key={person.id} className="td-mono" style={{ fontSize: 12, color: status === 'clear' ? COLOR.signal : COLOR.textMuted, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {dot(status === 'clear' ? COLOR.signal : COLOR.textFaint)}{person.name}
                        </span>
                      ))}
                      {list.length > MAX_SUGGESTIONS && (
                        <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>+{list.length - MAX_SUGGESTIONS} more</span>
                      )}
                    </>
                  )}
                </div>
              ))}
              <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 4 }}>
                Blue means they said they're free; grey means no answer yet. People with a conflict are left out.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
