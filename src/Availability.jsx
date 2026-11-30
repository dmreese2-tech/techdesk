import React, { useMemo, useState } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { TODAY_STR, attachedPersonIds, formatShortDate, formatTime12h } from './shared.jsx';
import { buildMonthGrid, dateKey, myPersonIdsFor } from './Schedule.jsx';
import { StubPanel } from './ui.jsx';
import { WEEKDAY_SHORT, dayState, describeRow, statusForCall, validateRow } from './availability.js';

// ---------------------------------------------------------------------------
// AVAILABILITY — "when can't I work, and when am I free?"
//
// This belongs to a PERSON, not to a show: a Tuesday-evening conflict is true
// for every production the company runs, so this section is company-wide and
// does not need a show picked. Everyone edits their own; people who can manage
// the schedule can edit anyone's (the database decides — see migration 26).
//
// Two kinds of entry. A CONFLICT says "I can't". FREE says "I have looked at
// these dates and I'm good" — without it, silence cannot be told apart from
// free, and silence is the thing a stage manager has to chase.
//
// Built for a phone in a dark wing: big tap targets, the whole month on one
// screen, and a one-tap "no conflicts for this show".
// ---------------------------------------------------------------------------

const ROSTER_LABEL = { crew: 'Crew', actors: 'Cast', musicians: 'Band', staff: 'Staff' };

const inputStyle = {
  background: COLOR.void,
  border: `1px solid ${COLOR.line}`,
  borderRadius: 3,
  padding: '10px 12px',
  minHeight: 44,
  color: COLOR.textPrimary,
  fontSize: 14,
  width: '100%',
  fontFamily: "'Inter', sans-serif",
};
const labelStyle = { fontSize: 11, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 5, display: 'block' };
const primaryBtn = { background: COLOR.amber, color: COLOR.void, border: 'none', borderRadius: 3, padding: '0 16px', minHeight: 44, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: "'Inter', sans-serif" };
const ghostBtn = { background: 'transparent', color: COLOR.textMuted, border: `1px solid ${COLOR.lineBright}`, borderRadius: 3, padding: '0 14px', minHeight: 44, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: "'Inter', sans-serif" };

const KIND = {
  unavailable: { label: 'CONFLICT', color: COLOR.red },
  available: { label: 'FREE', color: COLOR.signal },
};

function emptyForm(date) {
  return { id: null, kind: 'unavailable', startDate: date, endDate: date, allDay: true, startTime: '18:00', endTime: '22:00', weekdays: [], reason: '' };
}
function formFromRow(r) {
  return {
    id: r.id, kind: r.kind, startDate: r.startDate, endDate: r.endDate, allDay: !r.startTime,
    startTime: r.startTime || '18:00', endTime: r.endTime || '22:00', weekdays: r.weekdays || [], reason: r.reason || '',
  };
}

// ---------------------------------------------------------------------------
export function AvailabilityModule({ rows, ready, rosters, shows, currentShow, myUserId, canManage, onSave, onDelete }) {
  const everyone = useMemo(
    () =>
      Object.keys(ROSTER_LABEL).flatMap((k) =>
        (rosters[k] || []).map((p) => ({ id: p.id, name: p.name, kind: ROSTER_LABEL[k] }))
      ).sort((a, b) => a.name.localeCompare(b.name)),
    [rosters]
  );
  const myIds = useMemo(() => myPersonIdsFor(rosters, myUserId), [rosters, myUserId]);
  const myId = [...myIds][0] || '';

  const [pickedId, setPickedId] = useState('');
  const personId = canManage ? (pickedId || myId || everyone[0]?.id || '') : myId;
  const person = everyone.find((p) => p.id === personId);
  const onBehalf = !!person && personId !== myId;

  const today = new Date(TODAY_STR + 'T00:00:00');
  const [cursor, setCursor] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [selected, setSelected] = useState(TODAY_STR);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState(null);
  const [showPast, setShowPast] = useState(false);

  const mine = useMemo(() => (rows || []).filter((r) => r.personId === personId), [rows, personId]);

  // Every call this person is on, on any show, keyed by date.
  const calls = useMemo(() => {
    const out = [];
    (shows || []).forEach((show) =>
      (show.schedule || []).forEach((entry) => {
        if (entry.date && attachedPersonIds(entry).has(personId)) out.push({ show, entry });
      })
    );
    return out;
  }, [shows, personId]);
  const callsByDate = useMemo(() => {
    const m = {};
    calls.forEach((c) => { (m[c.entry.date] = m[c.entry.date] || []).push(c); });
    return m;
  }, [calls]);

  // Upcoming calls that collide with something they entered.
  const clashes = useMemo(
    () =>
      calls
        .filter((c) => c.entry.date >= TODAY_STR)
        .map((c) => ({ ...c, s: statusForCall(rows, personId, c.entry) }))
        .filter((c) => c.s.status === 'conflict')
        .sort((a, b) => (a.entry.date + (a.entry.time || '')).localeCompare(b.entry.date + (b.entry.time || ''))),
    [calls, rows, personId]
  );

  if (!ready) {
    return (
      <StubPanel
        label="Availability isn't switched on yet"
        hint="This company's database is missing the availability table. An admin needs to run supabase/26-person-availability.sql in the Supabase SQL editor, then reload."
      />
    );
  }
  if (!person) {
    return (
      <StubPanel
        label="Your account isn't linked to a roster record"
        hint="Availability belongs to a person on the roster. Ask your technical director to link your sign-in to your name under Settings, then it will appear here."
      />
    );
  }

  const weeks = buildMonthGrid(cursor.y, cursor.m);
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const shiftMonth = (d) => setCursor(({ y, m }) => { const n = new Date(y, m + d, 1); return { y: n.getFullYear(), m: n.getMonth() }; });

  const open = (patch) => { setError(''); setForm({ ...emptyForm(selected), ...patch }); };

  async function submit() {
    const row = {
      id: form.id, personId, kind: form.kind, startDate: form.startDate, endDate: form.endDate,
      startTime: form.allDay ? '' : form.startTime, endTime: form.allDay ? '' : form.endTime,
      weekdays: form.weekdays.length > 0 ? form.weekdays : null, reason: form.reason,
    };
    const problem = validateRow(row);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      await onSave(row);
      setForm(null);
    } catch (e) {
      setError(e?.message || 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    setBusy(true); setError('');
    try { await onDelete(id); setConfirmId(null); }
    catch (e) { setError(e?.message || 'That could not be removed.'); }
    finally { setBusy(false); }
  }

  // "I have no conflicts for this show": one tap, every date the show touches.
  const showDates = (currentShow?.schedule || []).map((e) => e.date).filter(Boolean).sort();
  async function freeForShow() {
    if (showDates.length === 0) return;
    setBusy(true); setError('');
    try {
      await onSave({ personId, kind: 'available', startDate: showDates[0], endDate: showDates[showDates.length - 1], startTime: '', endTime: '', weekdays: null, reason: '' });
    } catch (e) { setError(e?.message || 'That could not be saved.'); }
    finally { setBusy(false); }
  }

  const sorted = [...mine].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const upcoming = sorted.filter((r) => r.endDate >= TODAY_STR);
  const past = sorted.filter((r) => r.endDate < TODAY_STR);
  const dayInfo = dayState(rows, personId, selected);
  const dayCalls = callsByDate[selected] || [];

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="td-body" style={{ fontSize: 13, color: COLOR.textMuted, lineHeight: 1.55, marginBottom: 16 }}>
        Tell the company when you <strong style={{ color: COLOR.textPrimary, fontWeight: 600 }}>can't</strong> work, and when you've checked and you're <strong style={{ color: COLOR.textPrimary, fontWeight: 600 }}>free</strong>. This follows you across every production.
        Only you and the people who build the schedule can see these entries.
      </div>

      {canManage && (
        <div style={{ marginBottom: 14 }}>
          <label className="td-mono" style={labelStyle} htmlFor="avail-person">PERSON</label>
          <select id="avail-person" className="td-focusable" style={inputStyle} value={personId} onChange={(e) => { setPickedId(e.target.value); setForm(null); }}>
            {everyone.map((p) => (
              <option key={p.id} value={p.id}>{p.name} — {p.kind}{p.id === myId ? ' (me)' : ''}</option>
            ))}
          </select>
        </div>
      )}
      {onBehalf && (
        <div className="td-body" role="status" style={{ fontSize: 12.5, color: COLOR.amber, border: `1px solid ${COLOR.amberDim}`, borderRadius: 3, padding: '8px 12px', marginBottom: 14 }}>
          You're editing {person.name}'s availability on their behalf.
        </div>
      )}

      {clashes.length > 0 && (
        <div role="alert" style={{ border: `1px solid ${COLOR.red}`, borderLeft: `3px solid ${COLOR.red}`, borderRadius: 3, padding: '10px 12px', marginBottom: 16, background: COLOR.card }}>
          <div className="td-mono" style={{ fontSize: 11, color: COLOR.red, letterSpacing: '0.04em', marginBottom: 6 }}>
            {clashes.length} UPCOMING CALL{clashes.length === 1 ? '' : 'S'} CLASH{clashes.length === 1 ? 'ES' : ''} WITH A CONFLICT
          </div>
          {clashes.slice(0, 6).map(({ show, entry, s }) => (
            <div key={`${show.id}:${entry.id}`} className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary, padding: '2px 0' }}>
              {formatShortDate(entry.date)} {formatTime12h(entry.time)} · {entry.label || 'Call'} <span style={{ color: COLOR.textSubtle }}>({show.title}){s.wholeCall ? '' : ' — part of the call'}</span>
            </div>
          ))}
          <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 6 }}>
            {onBehalf ? 'Talk to them, or' : 'Let your stage manager know, or'} change the entry below if it's no longer true.
          </div>
        </div>
      )}

      {/* Month */}
      <div style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 12, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
          <button type="button" className="td-focusable" aria-label="Previous month" onClick={() => shiftMonth(-1)} style={{ ...ghostBtn, padding: 0, width: 44, justifyContent: 'center' }}><ChevronLeft size={16} /></button>
          <div style={{ textAlign: 'center' }}>
            <div className="td-display" style={{ fontSize: 15, color: COLOR.textPrimary, letterSpacing: '0.04em' }}>{monthLabel}</div>
            <button type="button" className="td-focusable" onClick={() => { setCursor({ y: today.getFullYear(), m: today.getMonth() }); setSelected(TODAY_STR); }} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', padding: 4 }}>Today</button>
          </div>
          <button type="button" className="td-focusable" aria-label="Next month" onClick={() => shiftMonth(1)} style={{ ...ghostBtn, padding: 0, width: 44, justifyContent: 'center' }}><ChevronRight size={16} /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}>
          {WEEKDAY_SHORT.map((d) => (
            <div key={d} className="td-mono" style={{ fontSize: 10, color: COLOR.textSubtle, textAlign: 'center', padding: '2px 0' }}>{d.toUpperCase()}</div>
          ))}
          {weeks.flat().map((d, i) => {
            if (!d) return <div key={i} />;
            const key = dateKey(d);
            const { state } = dayState(rows, personId, key);
            const hasCall = (callsByDate[key] || []).length > 0;
            const isSel = key === selected;
            const tint = state === 'unavailable' ? 'rgba(196,85,62,0.28)' : state === 'partial' ? 'rgba(196,85,62,0.12)' : state === 'available' ? 'rgba(0,168,232,0.16)' : 'transparent';
            const glyph = state === 'unavailable' ? '✕' : state === 'partial' ? '◐' : state === 'available' ? '✓' : '';
            const desc = { unavailable: 'unavailable', partial: 'partly unavailable', available: 'free', '': 'nothing entered' }[state];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelected(key)}
                aria-pressed={isSel}
                aria-label={`${formatShortDate(key)}: ${desc}${hasCall ? ', you have a call' : ''}`}
                className="td-focusable"
                style={{
                  minHeight: 46, borderRadius: 3, cursor: 'pointer', padding: '4px 2px', position: 'relative',
                  background: tint, color: key === TODAY_STR ? COLOR.amber : COLOR.textPrimary,
                  border: `1px solid ${isSel ? COLOR.amber : state === 'partial' ? COLOR.red : COLOR.line}`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
                }}
              >
                <span className="td-mono" style={{ fontSize: 13 }}>{d.getDate()}</span>
                <span aria-hidden style={{ fontSize: 10, lineHeight: '10px', height: 10, color: state === 'available' ? COLOR.signal : COLOR.red }}>{glyph}</span>
                {hasCall && <span aria-hidden style={{ position: 'absolute', top: 3, right: 3, width: 6, height: 6, borderRadius: '50%', background: COLOR.amber }} />}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10 }} className="td-mono">
          <span style={{ fontSize: 11, color: COLOR.red }}>✕ can't</span>
          <span style={{ fontSize: 11, color: COLOR.red }}>◐ part of the day</span>
          <span style={{ fontSize: 11, color: COLOR.signal }}>✓ free</span>
          <span style={{ fontSize: 11, color: COLOR.amber }}>● a call</span>
        </div>
      </div>

      {/* The selected day */}
      <div style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 12, marginBottom: 16 }}>
        <div className="td-display" style={{ fontSize: 14, color: COLOR.textPrimary, letterSpacing: '0.03em', marginBottom: 6 }}>
          {WEEKDAY_SHORT[new Date(selected + 'T00:00:00').getDay()]} {formatShortDate(selected)}
        </div>
        {dayInfo.rows.length === 0 && dayCalls.length === 0 && (
          <div className="td-body" style={{ fontSize: 13, color: COLOR.textSubtle, marginBottom: 8 }}>Nothing entered, and no calls.</div>
        )}
        {dayInfo.rows.map((r) => (
          <div key={r.id} className="td-body" style={{ fontSize: 13, color: COLOR.textMuted, padding: '2px 0' }}>
            <span className="td-mono" style={{ fontSize: 11, color: KIND[r.kind].color, marginRight: 8 }}>{KIND[r.kind].label}</span>
            {r.startTime ? `${formatTime12h(r.startTime)} – ${formatTime12h(r.endTime)}` : 'All day'}{r.reason ? ` · ${r.reason}` : ''}
          </div>
        ))}
        {dayCalls.map(({ show, entry }) => (
          <div key={`${show.id}:${entry.id}`} className="td-body" style={{ fontSize: 13, color: COLOR.textMuted, padding: '2px 0' }}>
            <span className="td-mono" style={{ fontSize: 11, color: COLOR.amber, marginRight: 8 }}>CALL</span>
            {formatTime12h(entry.time)} · {entry.label || 'Call'} <span style={{ color: COLOR.textSubtle }}>({show.title})</span>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button type="button" className="td-focusable" style={{ ...ghostBtn, color: COLOR.red, borderColor: COLOR.red }} onClick={() => open({ kind: 'unavailable', startDate: selected, endDate: selected })}>
            <X size={14} /> Can't work this day
          </button>
          <button type="button" className="td-focusable" style={{ ...ghostBtn, color: COLOR.signal, borderColor: COLOR.signal }} onClick={() => open({ kind: 'available', startDate: selected, endDate: selected })}>
            <CalendarCheck size={14} /> I'm free this day
          </button>
        </div>
      </div>

      {/* Actions */}
      {!form && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <button type="button" className="td-focusable" style={primaryBtn} onClick={() => open({})}>
            <Plus size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Add a conflict or free time
          </button>
          {currentShow && showDates.length > 0 && (
            <button type="button" className="td-focusable" style={ghostBtn} disabled={busy} onClick={freeForShow}>
              <CalendarCheck size={14} /> No conflicts for {currentShow.title}
            </button>
          )}
        </div>
      )}
      {error && !form && <div role="alert" className="td-body" style={{ fontSize: 13, color: COLOR.red, marginBottom: 12 }}>{error}</div>}

      {/* Form */}
      {form && (
        <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.lineBright}`, borderRadius: 4, padding: 14, marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }} role="group" aria-label="What this entry says">
            {['unavailable', 'available'].map((k) => (
              <button
                key={k} type="button" className="td-focusable" aria-pressed={form.kind === k}
                onClick={() => setForm({ ...form, kind: k })}
                style={{ ...ghostBtn, flex: 1, justifyContent: 'center', color: form.kind === k ? COLOR.void : KIND[k].color, background: form.kind === k ? KIND[k].color : 'transparent', borderColor: KIND[k].color }}
              >
                {k === 'unavailable' ? "I can't work" : "I'm free"}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ flex: '1 1 150px' }}>
              <label className="td-mono" style={labelStyle} htmlFor="av-from">FROM DATE</label>
              <input id="av-from" className="td-focusable" type="date" style={inputStyle} value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: form.endDate < e.target.value ? e.target.value : form.endDate })} />
            </div>
            <div style={{ flex: '1 1 150px' }}>
              <label className="td-mono" style={labelStyle} htmlFor="av-to">TO DATE</label>
              <input id="av-to" className="td-focusable" type="date" style={inputStyle} value={form.endDate} min={form.startDate}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
          </div>
          <label className="td-body" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: COLOR.textMuted, minHeight: 44, cursor: 'pointer' }}>
            <input type="checkbox" className="td-focusable" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} style={{ width: 20, height: 20 }} />
            All day
          </label>
          {!form.allDay && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <div style={{ flex: '1 1 130px' }}>
                <label className="td-mono" style={labelStyle} htmlFor="av-t1">FROM</label>
                <input id="av-t1" className="td-focusable" type="time" style={inputStyle} value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
              </div>
              <div style={{ flex: '1 1 130px' }}>
                <label className="td-mono" style={labelStyle} htmlFor="av-t2">UNTIL</label>
                <input id="av-t2" className="td-focusable" type="time" style={inputStyle} value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
              </div>
            </div>
          )}
          <div style={{ marginBottom: 12 }}>
            <div className="td-mono" style={labelStyle} id="av-days">ONLY ON THESE DAYS (LEAVE BLANK FOR EVERY DAY)</div>
            <div role="group" aria-labelledby="av-days" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {WEEKDAY_SHORT.map((d, i) => {
                const on = form.weekdays.includes(i);
                return (
                  <button key={d} type="button" className="td-focusable" aria-pressed={on}
                    onClick={() => setForm({ ...form, weekdays: on ? form.weekdays.filter((x) => x !== i) : [...form.weekdays, i].sort() })}
                    style={{ minWidth: 46, minHeight: 44, borderRadius: 3, cursor: 'pointer', fontSize: 12, fontFamily: "'IBM Plex Mono', monospace",
                      background: on ? COLOR.amber : 'transparent', color: on ? COLOR.void : COLOR.textMuted, border: `1px solid ${on ? COLOR.amber : COLOR.lineBright}` }}>
                    {d}
                  </button>
                );
              })}
            </div>
          </div>
          {form.kind === 'unavailable' && (
            <div style={{ marginBottom: 12 }}>
              <label className="td-mono" style={labelStyle} htmlFor="av-reason">REASON (OPTIONAL)</label>
              <input id="av-reason" className="td-focusable" style={inputStyle} maxLength={500} value={form.reason}
                placeholder="Only you and the schedule managers see this" onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
          )}
          {error && <div role="alert" className="td-body" style={{ fontSize: 13, color: COLOR.red, marginBottom: 10 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="td-focusable" style={primaryBtn} disabled={busy} onClick={submit}>{busy ? 'Saving…' : form.id ? 'Save changes' : 'Save'}</button>
            <button type="button" className="td-focusable" style={ghostBtn} onClick={() => { setForm(null); setError(''); }}>Cancel</button>
          </div>
        </div>
      )}

      {/* List */}
      <div className="td-mono" style={{ fontSize: 11, color: COLOR.textSubtle, letterSpacing: '0.06em', marginBottom: 8 }}>
        {person.name.toUpperCase()}'S ENTRIES
      </div>
      {upcoming.length === 0 && (
        <div className="td-body" style={{ fontSize: 13, color: COLOR.textSubtle, marginBottom: 12 }}>
          Nothing entered yet. If you have no conflicts, say so — it saves your stage manager chasing you.
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {[...upcoming, ...(showPast ? past : [])].map((r) => (
          <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, background: COLOR.card, border: `1px solid ${COLOR.line}`, borderLeft: `3px solid ${KIND[r.kind].color}`, borderRadius: 3, padding: '8px 10px', opacity: r.endDate < TODAY_STR ? 0.6 : 1 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span className="td-mono" style={{ fontSize: 11, color: KIND[r.kind].color }}>{KIND[r.kind].label}</span>
                <span className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary }}>{describeRow(r)}</span>
              </div>
              {r.reason && <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, marginTop: 2 }}>{r.reason}</div>}
            </div>
            {confirmId === r.id ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button type="button" className="td-focusable" disabled={busy} onClick={() => remove(r.id)} style={{ ...ghostBtn, color: COLOR.red, borderColor: COLOR.red, minHeight: 40 }}>Remove</button>
                <button type="button" className="td-focusable" onClick={() => setConfirmId(null)} style={{ ...ghostBtn, minHeight: 40 }}>Keep</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 2 }}>
                <button type="button" className="td-focusable" aria-label={`Edit entry: ${describeRow(r)}`} onClick={() => { setError(''); setForm(formFromRow(r)); }} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Pencil size={15} /></button>
                <button type="button" className="td-focusable" aria-label={`Remove entry: ${describeRow(r)}`} onClick={() => setConfirmId(r.id)} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={15} /></button>
              </div>
            )}
          </div>
        ))}
      </div>
      {past.length > 0 && (
        <button type="button" className="td-focusable" onClick={() => setShowPast((v) => !v)} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12.5, cursor: 'pointer', textDecoration: 'underline', padding: '12px 0' }}>
          {showPast ? 'Hide' : 'Show'} {past.length} past entr{past.length === 1 ? 'y' : 'ies'}
        </button>
      )}
    </div>
  );
}
