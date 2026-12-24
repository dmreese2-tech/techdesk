import React, { useEffect, useState } from 'react';
import { COMMON_TIMEZONES, nowInZone } from './ics.js';
import { Briefcase, Building2, Check, Image as ImageIcon, KeyRound, Layers, MapPin, Pencil, Plus, RotateCcw, Star, Upload, Users, X } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { supabase } from './supabaseClient.js';
import { MembersPanel, MyAccountPanel } from './Shell.jsx';
import { PositionsPanel } from './Positions.jsx';
import { PositionPermissionsPanel } from './PositionPermissions.jsx';
import { CollapsibleSection } from './ui.jsx';
import { byName, hasAddress, sortKeysByLabel, stockDepartments, venueAddressLine, venueList, venueMapsUrl } from './shared.jsx';

// SETTINGS — venues, storage locations, positions, and the two taxonomies that
// feed the pickers elsewhere: departments and cast types.

// ---------------------------------------------------------------------------
// SETTINGS MODULE
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// TAXONOMY EDITOR — a single editable category list. Departments have their own
// editor below, with the extra fields they carry; this one is for cast types.
// Existing entries keep their original icon; new entries get a shared
// fallback icon since there's no icon picker here.
// ---------------------------------------------------------------------------
export function TaxonomyEditor({ title, note, map, order, setMap, setOrder, defaultIcon, colors = false, bare = false }) {
  const [newLabel, setNewLabel] = useState('');
  const [editingKey, setEditingKey] = useState(null);
  const [labelDraft, setLabelDraft] = useState('');

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '5px 8px',
    color: COLOR.textPrimary,
    fontSize: 12,
  };

  function slugify(label) {
    const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
    let key = base;
    let n = 1;
    while (map[key]) key = `${base}_${++n}`;
    return key;
  }
  function addEntry() {
    if (!newLabel.trim()) return;
    const key = slugify(newLabel);
    const entry = { label: newLabel.trim(), icon: defaultIcon };
    setMap((prev) => ({ ...prev, [key]: entry }));
    setOrder((prev) => sortKeysByLabel({ ...map, [key]: entry }, [...prev, key]));
    setNewLabel('');
  }
  function saveLabel(key) {
    const label = labelDraft.trim();
    if (!label) return;
    setMap((prev) => ({ ...prev, [key]: { ...prev[key], label } }));
    setOrder((prev) => sortKeysByLabel({ ...map, [key]: { ...map[key], label } }, prev));
    setEditingKey(null);
  }
  function removeEntry(key) {
    setMap((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setOrder((prev) => prev.filter((k) => k !== key));
  }

  return (
    <div style={bare ? undefined : { border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '12px 14px' }}>
      {!bare && (
        <div className="td-mono" style={{ fontSize: 10, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: note ? 4 : 10 }}>
          {title.toUpperCase()}
        </div>
      )}
      {!bare && note && <div className="td-body" style={{ fontSize: 10.5, color: COLOR.textSubtle, marginBottom: 10, lineHeight: 1.4 }}>{note}</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
        {sortKeysByLabel(map, order.filter((key) => map[key])).map((key) => {
          const entry = map[key];
          const Icon = entry.icon || defaultIcon;
          return (
            <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              {colors ? (
                // The swatch is the control. A native colour input is ugly but
                // it is also the one every OS already knows how to drive, and
                // this is a setting people touch once a season.
                <label
                  title={`Colour for ${entry.label} on the script`}
                  style={{ position: 'relative', width: 14, height: 14, borderRadius: 3, flexShrink: 0, cursor: 'pointer', background: entry.color || COLOR.slateDim, border: `1px solid ${COLOR.line}` }}
                >
                  <input
                    type="color"
                    value={entry.color || '#E8A33D'}
                    onChange={(e) => setMap((prev) => ({ ...prev, [key]: { ...prev[key], color: e.target.value } }))}
                    style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                  />
                </label>
              ) : (
                <Icon size={12.5} color={COLOR.textMuted} strokeWidth={1.75} />
              )}
              {editingKey === key ? (
                <>
                  <input
                    className="td-focusable"
                    autoFocus
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveLabel(key)}
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button onClick={() => saveLabel(key)} className="td-focusable" style={{ background: 'none', border: 'none', color: COLOR.amber, cursor: 'pointer', display: 'flex' }} aria-label="Save">
                    <Check size={13} />
                  </button>
                </>
              ) : (
                <>
                  <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, flex: 1 }}>{entry.label}</span>
                  <button
                    onClick={() => { setEditingKey(key); setLabelDraft(entry.label); }}
                    className="td-focusable"
                    style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }}
                    aria-label={`Rename ${entry.label}`}
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    onClick={() => removeEntry(key)}
                    className="td-focusable"
                    style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }}
                    aria-label={`Remove ${entry.label}`}
                  >
                    <X size={12} />
                  </button>
                </>
              )}
            </div>
          );
        })}
        {order.filter((key) => map[key]).length === 0 && (
          <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle }}>Nothing here yet.</div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          className="td-focusable"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addEntry()}
          placeholder="Add new..."
          style={{ ...inputStyle, flex: 1 }}
        />
        <button
          onClick={addEntry}
          disabled={!newLabel.trim()}
          className="td-focusable"
          style={{
            background: 'none',
            border: `1px solid ${newLabel.trim() ? COLOR.amber : COLOR.line}`,
            color: newLabel.trim() ? COLOR.amber : COLOR.textFaint,
            borderRadius: 3,
            padding: '5px 9px',
            cursor: newLabel.trim() ? 'pointer' : 'not-allowed',
            display: 'flex',
          }}
          aria-label={`Add to ${title}`}
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}
// ---------------------------------------------------------------------------
// DEPARTMENTS EDITOR — the one list that replaced four.
//
// Crew rosters, staff areas, inventory categories and cue departments were four
// editors describing the same departments, and keeping them in step was a
// clerical job nobody signed up for. This is the single list, with the two
// things that used to be implied by *which* list you were in now stated
// explicitly on the department itself:
//
//   CUE    — the prefix its cues carry. Blank means it doesn't call cues, and
//            it stays out of every cue picker. This is what used to be
//            "is it in the cue departments list".
//   STOCK  — whether it keeps inventory. This is what used to be "is it in the
//            inventory categories list".
//
// The colour is the department's, not the cue's — it was only ever on cue
// departments because they were the only ones that drew anything, and a
// department that starts calling cues next season shouldn't need one picked in
// a hurry.
// ---------------------------------------------------------------------------
export function DepartmentsEditor({ map, order, setMap, setOrder, defaultIcon }) {
  const [newLabel, setNewLabel] = useState('');
  const [editingKey, setEditingKey] = useState(null);
  const [labelDraft, setLabelDraft] = useState('');

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '5px 8px',
    color: COLOR.textPrimary,
    fontSize: 12,
  };

  function slugify(label) {
    const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'department';
    let key = base;
    let n = 1;
    while (map[key]) key = `${base}_${++n}`;
    return key;
  }
  function addEntry() {
    if (!newLabel.trim()) return;
    const key = slugify(newLabel);
    // New departments start calling nothing and keeping nothing. Both are one
    // click away, and both are answers only the company can give.
    const entry = { label: newLabel.trim(), icon: defaultIcon, color: '#9AA5B1', stock: false };
    setMap((prev) => ({ ...prev, [key]: entry }));
    setOrder((prev) => sortKeysByLabel({ ...map, [key]: entry }, [...prev, key]));
    setNewLabel('');
  }
  function patch(key, fields) {
    setMap((prev) => ({ ...prev, [key]: { ...prev[key], ...fields } }));
  }
  function saveLabel(key) {
    const label = labelDraft.trim();
    if (!label) return;
    patch(key, { label });
    setOrder((prev) => sortKeysByLabel({ ...map, [key]: { ...map[key], label } }, prev));
    setEditingKey(null);
  }
  function setCue(key, raw) {
    const cue = raw.trim().toUpperCase();
    setMap((prev) => {
      const next = { ...prev[key] };
      // Deleted rather than blanked: `cue` present is what makes a department
      // call cues, so an empty string would leave it in the picker under a
      // nameless prefix.
      if (cue) next.cue = cue;
      else delete next.cue;
      return { ...prev, [key]: next };
    });
  }
  function removeEntry(key) {
    setMap((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setOrder((prev) => prev.filter((k) => k !== key));
  }

  // Alphabetical. There is no way to hand-order departments, so insertion
  // order was arbitrary — and thirteen of them in arbitrary order is a hunt.
  const visible = sortKeysByLabel(map, order.filter((key) => map[key]));
  const headerCell = { fontSize: 9.5, color: COLOR.textSubtle, letterSpacing: '0.08em' };
  // 14px gaps, not 8: the focus ring is drawn outside the control and would
  // otherwise land on the neighbour. The trailing 30px column separates the
  // remove button from the stock toggle — "change a flag" and "delete a
  // department" should not be a 8px slip apart.
  // Widths are the whole control now that box-sizing is border-box, so the cue
  // column has to hold its own padding: 74px leaves ~56px of text, enough for
  // SCENE, which is the longest prefix anyone has used.
  const GRID = 'minmax(0, 14px) minmax(0, 1fr) 74px 62px 30px';
  const GAP = 14;
  // Renaming swaps a text node for an input. Without a floor the whole row
  // grew as you clicked into it and everything below jumped.
  const ROW_MIN_H = 30;

  return (
    <div style={{ border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '12px 14px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: GRID, gap: GAP, alignItems: 'center', marginBottom: 10 }}>
        <span />
        <span className="td-mono" style={headerCell}>DEPARTMENT</span>
        <span className="td-mono" style={{ ...headerCell, textAlign: 'center' }} title="The prefix this department's cues carry. Blank if it doesn't call cues.">CUE</span>
        <span className="td-mono" style={headerCell} title="Whether this department keeps stock in the inventory.">STOCK</span>
        <span />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 12 }}>
        {visible.map((key) => {
          const entry = map[key];
          const Icon = entry.icon || defaultIcon;
          return (
            <div key={key} style={{ display: 'grid', gridTemplateColumns: GRID, gap: GAP, alignItems: 'center', minHeight: ROW_MIN_H }}>
              {/* The swatch is the control. A native colour input is ugly but it
                  is also the one every OS already knows how to drive, and this
                  is a setting people touch once a season. */}
              <label
                title={`Colour for ${entry.label} on the script`}
                style={{ position: 'relative', width: 14, height: 14, borderRadius: 3, cursor: 'pointer', background: entry.color || COLOR.slateDim, border: `1px solid ${COLOR.line}` }}
              >
                <input
                  type="color"
                  value={entry.color || '#9AA5B1'}
                  onChange={(e) => patch(key, { color: e.target.value })}
                  style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                />
              </label>

              {editingKey === key ? (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                  <input
                    className="td-focusable"
                    autoFocus
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveLabel(key)}
                    style={{ ...inputStyle, flex: 1, minWidth: 0 }}
                  />
                  <button onClick={() => saveLabel(key)} className="td-focusable" style={{ background: 'none', border: 'none', color: COLOR.amber, cursor: 'pointer', display: 'flex' }} aria-label="Save">
                    <Check size={13} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => { setEditingKey(key); setLabelDraft(entry.label); }}
                  className="td-focusable"
                  title={`Rename ${entry.label}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 7, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', minWidth: 0 }}
                >
                  <Icon size={12.5} color={COLOR.textMuted} strokeWidth={1.75} />
                  <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.label}</span>
                  <Pencil size={10} color={COLOR.textFaint} />
                </button>
              )}

              <input
                className="td-focusable td-mono"
                value={entry.cue || ''}
                onChange={(e) => setCue(key, e.target.value)}
                placeholder="—"
                maxLength={6}
                aria-label={`Cue prefix for ${entry.label}`}
                title={entry.cue ? `Cues read "${entry.cue} 12"` : `${entry.label} doesn't call cues`}
                style={{ ...inputStyle, width: '100%', textAlign: 'center', letterSpacing: '0.06em', color: entry.cue ? COLOR.textPrimary : COLOR.textFaint }}
              />

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: entry.stock ? COLOR.textMuted : COLOR.textFaint, cursor: 'pointer' }} title={`Does ${entry.label} keep stock?`}>
                <input
                  className="td-focusable"
                  type="checkbox"
                  checked={!!entry.stock}
                  onChange={(e) => patch(key, { stock: e.target.checked })}
                  aria-label={`${entry.label} keeps stock`}
                  style={{ margin: 0 }}
                />
                {entry.stock ? 'Yes' : 'No'}
              </label>

              <button
                onClick={() => removeEntry(key)}
                className="td-focusable"
                style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }}
                aria-label={`Remove ${entry.label}`}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        {visible.length === 0 && (
          <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle }}>No departments yet.</div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          className="td-focusable"
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addEntry()}
          placeholder="Add a department..."
          style={{ ...inputStyle, flex: 1 }}
        />
        <button
          onClick={addEntry}
          disabled={!newLabel.trim()}
          className="td-focusable"
          style={{
            background: 'none',
            border: `1px solid ${newLabel.trim() ? COLOR.amber : COLOR.line}`,
            color: newLabel.trim() ? COLOR.amber : COLOR.textFaint,
            borderRadius: 3,
            padding: '5px 9px',
            cursor: newLabel.trim() ? 'pointer' : 'not-allowed',
            display: 'flex',
          }}
          aria-label="Add department"
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// COMPANY LOGO
//
// Stored as a small data URL on org_settings, not in a storage bucket: it's one
// tiny image per company, everyone who can read the settings can already see
// the company name, and this way it arrives with the rest of the settings in
// the same round trip the app already makes.
//
// Whatever gets picked is redrawn onto a canvas at bar size before it's saved,
// so a 4 MB photo from someone's phone becomes a few kilobytes and the row
// stays small enough to sync without anyone noticing.
// ---------------------------------------------------------------------------
const LOGO_MAX_H = 64;   // twice the 22px it renders at, for sharp screens
const LOGO_MAX_W = 260;
const LOGO_MAX_BYTES = 160 * 1024;

function shrinkToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("That file couldn't be read."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That doesn't look like an image file."));
      img.onload = () => {
        const scale = Math.min(LOGO_MAX_H / img.height, LOGO_MAX_W / img.width, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        // PNG first so a logo with a transparent background stays transparent;
        // fall back to JPEG on white only if the PNG is too heavy to store.
        let url = canvas.toDataURL('image/png');
        if (url.length > LOGO_MAX_BYTES) {
          ctx.globalCompositeOperation = 'destination-over';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          url = canvas.toDataURL('image/jpeg', 0.85);
        }
        if (url.length > LOGO_MAX_BYTES) {
          reject(new Error('That image is too detailed to store. Try a simpler or smaller one.'));
          return;
        }
        resolve(url);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// `heading` off renders just the control, for embedding as a card inside the
// Company section — which is where a logo belongs, being company identity
// rather than a setting in its own right.
export function CompanyLogoPanel({ orgLogo, setOrgLogo, sectionTitle, sectionNote, heading = true, canEdit = true }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = React.useRef(null);

  async function onPick(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';   // so picking the same file twice still fires
    if (!file) return;
    setError('');
    if (!/^image\//.test(file.type)) {
      setError("That doesn't look like an image file.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError('That file is over 8 MB. Pick something smaller.');
      return;
    }
    setBusy(true);
    try {
      setOrgLogo(await shrinkToDataUrl(file));
    } catch (e) {
      setError(e.message || "That image couldn't be used.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {heading && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <ImageIcon size={14} color={COLOR.textMuted} strokeWidth={1.75} />
            <span className="td-display" style={sectionTitle}>Company Logo</span>
          </div>
          <div className="td-body" style={sectionNote}>
            Appears in the top bar just before the company name, next to the TechDesk mark — it sits alongside the app logo rather than replacing it. A wide image with a transparent background reads best.
          </div>
        </>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: 132,
            height: 52,
            padding: '0 12px',
            background: COLOR.void,
            border: `1px solid ${COLOR.line}`,
            borderRadius: 4,
          }}
        >
          {orgLogo ? (
            <img src={orgLogo} alt="Company logo" style={{ maxHeight: 36, maxWidth: 180, width: 'auto', display: 'block' }} />
          ) : (
            <span className="td-mono" style={{ fontSize: 10.5, color: COLOR.textSubtle, letterSpacing: '0.08em' }}>NO LOGO</span>
          )}
        </div>

        <input ref={inputRef} type="file" accept="image/*" onChange={onPick} style={{ display: 'none' }} />
        {canEdit && <button
          onClick={() => inputRef.current && inputRef.current.click()}
          disabled={busy}
          className="td-focusable"
          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', color: COLOR.textPrimary, border: `1px solid ${COLOR.lineBright}`, borderRadius: 3, padding: '7px 14px', fontSize: 12, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}
        >
          <Upload size={13} /> {busy ? 'Working…' : orgLogo ? 'Replace logo' : 'Upload logo'}
        </button>}
        {canEdit && orgLogo && (
          <button
            onClick={() => { setOrgLogo(''); setError(''); }}
            className="td-focusable"
            style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', color: COLOR.textMuted, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '7px 14px', fontSize: 12, cursor: 'pointer' }}
          >
            <X size={13} /> Remove
          </button>
        )}
      </div>

      {error && (
        <div className="td-body" style={{ fontSize: 12, color: COLOR.amber, marginTop: 10 }}>{error}</div>
      )}
    </div>
  );
}

// A labelled card. Company is three of these side by side.
function SettingCard({ label, children }) {
  return (
    <div style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '11px 13px' }}>
      <div className="td-mono" style={{ fontSize: 9.5, color: COLOR.textSubtle, letterSpacing: '0.08em', marginBottom: 8 }}>
        {label.toUpperCase()}
      </div>
      {children}
    </div>
  );
}

// A list of removable chips with an add field. Venues and locations were two
// copies of this markup distinguished only by their notes, which is what made
// them look like two subjects instead of one.
function ChipEditor({ label, note, items, onRemove, value, setValue, onAdd, placeholder }) {
  const sorted = [...(items || [])].sort(byName);
  return (
    <div>
      {label && (
        <div className="td-mono" style={{ fontSize: 9.5, color: COLOR.textSubtle, letterSpacing: '0.08em', marginBottom: 3 }}>
          {label.toUpperCase()}
        </div>
      )}
      <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle, marginBottom: 9 }}>{note}</div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        {sorted.length === 0 && (
          <span className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle }}>None yet.</span>
        )}
        {sorted.map((item) => (
          <span
            key={item}
            className="td-mono"
            style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, color: COLOR.textPrimary, border: `1px solid ${COLOR.line}`, borderRadius: 20, padding: '5px 8px 5px 12px' }}
          >
            {item}
            <button
              onClick={() => onRemove(item)}
              className="td-focusable"
              style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }}
              aria-label={`Remove ${item}`}
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <input
          className="td-focusable"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onAdd()}
          placeholder={placeholder}
          style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '8px 10px', color: COLOR.textPrimary, fontSize: 13, flex: 1, maxWidth: 280 }}
        />
        <button
          onClick={onAdd}
          disabled={!value.trim()}
          className="td-focusable"
          style={{ background: value.trim() ? COLOR.amber : COLOR.slateDim, color: value.trim() ? COLOR.void : COLOR.textFaint, border: 'none', borderRadius: 3, padding: '8px 16px', fontSize: 12, fontWeight: 600, cursor: value.trim() ? 'pointer' : 'not-allowed' }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PLACES EDITOR — venues with addresses.
//
// A place used to be a bare string, which was fine while the only question was
// "which stage". Once a schedule entry can name a place, the question becomes
// "where do I drive to at 7am", and a name alone does not answer it.
//
// The NAME is still the key: `shows.venue` and every schedule entry store it
// as text, so nothing already written has to be rewritten. The cost is that
// renaming a place orphans the rows pointing at the old name, which is why the
// rename below is a deliberate two-step with a warning rather than a text box
// that quietly saves.
// ---------------------------------------------------------------------------
function PlacesEditor({ venues, setVenues, note }) {
  const [expandedName, setExpandedName] = useState(null);
  const [newName, setNewName] = useState('');

  const places = venueList(venues).sort((a, b) => byName(a.name, b.name));

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '7px 9px',
    color: COLOR.textPrimary,
    fontSize: 12.5,
    width: '100%',
  };
  const fieldLabel = { fontSize: 9, color: COLOR.textSubtle, letterSpacing: '0.06em', marginBottom: 4, display: 'block' };

  function addPlace() {
    const name = newName.trim();
    if (!name) return;
    if (places.some((p) => p.name.toLowerCase() === name.toLowerCase())) return;
    setVenues([...venueList(venues), { name, address1: '', address2: '', city: '', state: '', zip: '', notes: '' }]);
    setNewName('');
    setExpandedName(name);
  }
  function updatePlace(name, field, value) {
    setVenues(venueList(venues).map((p) => (p.name === name ? { ...p, [field]: value } : p)));
  }
  function removePlace(name) {
    setVenues(venueList(venues).filter((p) => p.name !== name));
    if (expandedName === name) setExpandedName(null);
  }

  return (
    <div>
      <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle, marginBottom: 10 }}>{note}</div>

      {places.length === 0 && (
        <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle, marginBottom: 10 }}>None yet.</div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        {places.map((place) => {
          const open = expandedName === place.name;
          const line = venueAddressLine(place);
          const maps = venueMapsUrl(place);
          return (
            <div key={place.name} style={{ border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  onClick={() => setExpandedName(open ? null : place.name)}
                  className="td-focusable"
                  aria-expanded={open}
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 160, textAlign: 'left' }}
                >
                  <MapPin size={12} color={hasAddress(place) ? COLOR.blueprint : COLOR.textFaint} strokeWidth={1.75} />
                  <span className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary, fontWeight: 500 }}>{place.name}</span>
                  {!hasAddress(place) && (
                    <span className="td-mono" style={{ fontSize: 9, color: COLOR.textSubtle, letterSpacing: '0.04em' }}>NO ADDRESS</span>
                  )}
                </button>
                {line && !open && (
                  <span className="td-body" style={{ fontSize: 11, color: COLOR.textSubtle, flexBasis: '100%' }}>{line}</span>
                )}
                <button
                  onClick={() => removePlace(place.name)}
                  className="td-focusable"
                  style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }}
                  aria-label={`Remove ${place.name}`}
                >
                  <X size={13} />
                </button>
              </div>

              {open && (
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8 }}>
                    <div>
                      <label className="td-mono" style={fieldLabel}>STREET</label>
                      <input className="td-focusable" style={inputStyle} value={place.address1} onChange={(e) => updatePlace(place.name, 'address1', e.target.value)} placeholder="1 Theater Square" />
                    </div>
                    <div>
                      <label className="td-mono" style={fieldLabel}>SUITE / FLOOR / DOOR</label>
                      <input className="td-focusable" style={inputStyle} value={place.address2} onChange={(e) => updatePlace(place.name, 'address2', e.target.value)} placeholder="Stage door, rear" />
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 0.8fr 1fr', gap: 8 }}>
                    <div>
                      <label className="td-mono" style={fieldLabel}>CITY</label>
                      <input className="td-focusable" style={inputStyle} value={place.city} onChange={(e) => updatePlace(place.name, 'city', e.target.value)} />
                    </div>
                    <div>
                      <label className="td-mono" style={fieldLabel}>STATE</label>
                      <input className="td-focusable" style={inputStyle} value={place.state} onChange={(e) => updatePlace(place.name, 'state', e.target.value)} />
                    </div>
                    <div>
                      <label className="td-mono" style={fieldLabel}>ZIP</label>
                      <input className="td-focusable" style={inputStyle} value={place.zip} onChange={(e) => updatePlace(place.name, 'zip', e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <label className="td-mono" style={fieldLabel}>GETTING IN — PARKING, LOAD-IN DOOR, DOOR CODE</label>
                    <textarea
                      className="td-focusable"
                      style={{ ...inputStyle, minHeight: 48, resize: 'vertical', fontFamily: "'Inter', sans-serif" }}
                      value={place.notes}
                      onChange={(e) => updatePlace(place.name, 'notes', e.target.value)}
                      placeholder="Load-in via the alley door on the north side. Cast parking in the rear lot."
                    />
                    <div className="td-body" style={{ fontSize: 10.5, color: COLOR.textSubtle, marginTop: 4 }}>
                      Shown on every schedule entry at this place.
                    </div>
                  </div>
                  {maps && (
                    <a href={maps} target="_blank" rel="noreferrer" className="td-focusable" style={{ fontSize: 11.5, color: COLOR.blueprint, fontFamily: "'Inter', sans-serif" }}>
                      Check this address on a map
                    </a>
                  )}
                  <div className="td-body" style={{ fontSize: 10.5, color: COLOR.textSubtle, lineHeight: 1.5 }}>
                    A place is referred to by its name, so renaming one is not offered here — productions and schedule
                    entries pointing at the old name would stop resolving. Add the new name, repoint what uses it, then
                    remove the old one.
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <input
          className="td-focusable"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addPlace()}
          placeholder="e.g. Courtyard Stage"
          style={{ ...inputStyle, flex: 1, maxWidth: 280, fontSize: 13, padding: '8px 10px' }}
        />
        <button
          onClick={addPlace}
          disabled={!newName.trim()}
          className="td-focusable"
          style={{ background: newName.trim() ? COLOR.amber : COLOR.slateDim, color: newName.trim() ? COLOR.void : COLOR.textFaint, border: 'none', borderRadius: 3, padding: '8px 16px', fontSize: 12, fontWeight: 600, cursor: newName.trim() ? 'pointer' : 'not-allowed' }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

export function SettingsModule({
  positions,
  setPositions,
  roster, show,
  orgLogo, setOrgLogo,
  timezone, setTimezone,
  venues, setVenues, locations, setLocations,
  DEPARTMENTS, setDEPARTMENTS, DEPARTMENT_ORDER, setDEPARTMENT_ORDER,
  CAST_TYPES, setCAST_TYPES, CAST_TYPE_ORDER, setCAST_TYPE_ORDER,
  orgId, isAdmin,
}) {
  const [newLocation, setNewLocation] = useState('');

  const [orgName, setOrgName] = useState('your company');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteTier, setInviteTier] = useState('cast');
  const [rotating, setRotating] = useState(false);

  // Which top-level sections are expanded. Remembered per browser, not per
  // company or account — this is about how one person likes to scroll this
  // page, not a setting anyone else should see or that should follow them to
  // a different machine. Starts fully open, same as the page always has, so
  // nothing changes for anyone until they collapse something themselves.
  const OPEN_SECTIONS_KEY = 'techdesk_settings_open_sections_v1';
  const [openSections, setOpenSections] = useState(() => {
    const defaults = { company: true, departments: true, positions: true, account: true, people: true };
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_SECTIONS_KEY));
      return saved && typeof saved === 'object' ? { ...defaults, ...saved } : defaults;
    } catch {
      return defaults;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_SECTIONS_KEY, JSON.stringify(openSections));
    } catch {
      // Private browsing or a full quota — the page still works, it just
      // forgets what was collapsed the next time it loads.
    }
  }, [openSections]);
  const toggleSection = (key) => setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  async function rotateCode() {
    setRotating(true);
    const { data } = await supabase.rpc('rotate_invite_code', { check_org_id: orgId });
    setRotating(false);
    if (data) setInviteCode(data);
  }

  async function saveInviteTier(tier) {
    setInviteTier(tier);
    await supabase.from('orgs').update({ invite_tier: tier }).eq('id', orgId);
  }

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('orgs')
      .select('name, invite_tier')
      .eq('id', orgId)
      .single()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setOrgName(data.name);
        setInviteTier(data.invite_tier || 'cast');
      });
    // Only admins can read the code (38-invite-codes-and-image-reads.sql).
    // Everyone else gets null and is told who to ask.
    supabase.rpc('org_invite_code', { check_org_id: orgId }).then(({ data }) => {
      if (!cancelled) setInviteCode(typeof data === 'string' ? data : '');
    });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  function addLocation() {
    const l = newLocation.trim();
    if (!l || locations.includes(l)) return;
    setLocations((prev) => [...prev, l].sort(byName));
    setNewLocation('');
  }
  function removeLocation(l) {
    setLocations((prev) => prev.filter((x) => x !== l));
  }

  const sectionTitle = { fontSize: 13, color: COLOR.textMuted, letterSpacing: '0.05em', marginBottom: 4 };
  // Prose caps; card grids do not. A sentence 1800px wide is unreadable — the
  // eye loses the line coming back — but a row of cards has no such limit, so
  // the two are capped separately rather than the whole page being pinned to
  // the width of its longest paragraph.
  const PROSE = 720;
  const sectionNote = { fontSize: 12.5, color: COLOR.textSubtle, marginBottom: 14, maxWidth: PROSE };

  const sectionHeader = (Icon, title, note) => (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <Icon size={14} color={COLOR.textMuted} strokeWidth={1.75} />
        <span className="td-display" style={sectionTitle}>{title}</span>
      </div>
      <div className="td-body" style={sectionNote}>{note}</div>
    </>
  );

  // Read-only is applied per section rather than as one wrapper around the
  // middle of the page, so Company can sit at the top and People can sit
  // between two admin-only sections without either being greyed out.
  const adminOnly = isAdmin === false ? { pointerEvents: 'none', opacity: 0.6 } : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 32, width: '100%' }}>
      {isAdmin === false && (
        <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, background: COLOR.card, border: `1px solid ${COLOR.line}`, borderLeft: `3px solid ${COLOR.blueprint}`, borderRadius: 4, padding: '10px 14px', maxWidth: PROSE }}>
          You can link accounts to the roster below. The company's vocabulary — departments, places, positions and what each one may edit — is admin-only, so the rest of this page is read-only for you.
        </div>
      )}

      {/* COMPANY — first, because the invite code is the thing you hand to a new
          person, and it used to be the last item on a long page. The logo lives
          here too: it is company identity, not a setting of its own. */}
      <CollapsibleSection
        icon={Building2}
        title="Company"
        note="Who you are and how people get in."
        open={openSections.company}
        onToggle={() => toggleSection('company')}
        proseWidth={PROSE}
      >
        {/* Tracks flex rather than sitting at a fixed max, so a narrow window
            packs three cards instead of stranding one; the cap is on the grid,
            which stops four cards stretching to 500px each on a shop monitor.
            1656 = five cards at 320 plus their gutters. */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, alignItems: 'start', maxWidth: 1656, marginBottom: 14 }}>
          <SettingCard label="Logo">
            <div style={adminOnly}>
              <CompanyLogoPanel orgLogo={orgLogo} setOrgLogo={setOrgLogo} heading={false} canEdit={isAdmin !== false} />
            </div>
            <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, marginTop: 9 }}>{orgName}</div>
          </SettingCard>

          <SettingCard label="Time zone">
            <div style={adminOnly}>
              <select
                aria-label="Company time zone"
                className="td-focusable"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                style={{ width: '100%', minHeight: 40, background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 13, padding: '0 8px', fontFamily: "'Inter', sans-serif" }}
              >
                {(COMMON_TIMEZONES.some((z) => z.id === timezone) ? COMMON_TIMEZONES : [{ id: timezone, label: timezone }, ...COMMON_TIMEZONES]).map((z) => (
                  <option key={z.id} value={z.id}>{z.label}</option>
                ))}
              </select>
            </div>
            <div className="td-body" style={{ fontSize: 11.5, color: COLOR.textSubtle, marginTop: 7, lineHeight: 1.5 }}>
              Where your calls happen. It's {nowInZone(timezone, Date.now()) || 'unknown'} there now. Calendar files and reminders use it, so 6:00 PM on a call means 6:00 PM here.
            </div>
          </SettingCard>

          <SettingCard label="Invite code">
            {isAdmin === false ? (
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, lineHeight: 1.5 }}>
                Only admins can see the invite code. Ask an admin of <strong>{orgName}</strong> to share it.
              </div>
            ) : (
            <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <code style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '6px 10px', color: COLOR.textPrimary, fontSize: 12.5, letterSpacing: '0.08em', fontFamily: "'IBM Plex Mono', monospace" }}>
                {inviteCode || '————'}
              </code>
              <button
                onClick={() => navigator.clipboard && inviteCode && navigator.clipboard.writeText(inviteCode)}
                className="td-focusable"
                title="Copy the code"
                style={{ background: 'transparent', color: COLOR.textSubtle, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '5px 9px', fontSize: 11, cursor: 'pointer' }}
              >
                Copy
              </button>
              {isAdmin !== false && (
                <button
                  onClick={rotateCode}
                  disabled={rotating}
                  className="td-focusable"
                  title="Issue a new code. Anyone still holding the old one can no longer join."
                  style={{ display: 'flex', alignItems: 'center', gap: 5, background: 'transparent', color: COLOR.textMuted, border: `1px solid ${COLOR.lineBright}`, borderRadius: 3, padding: '5px 9px', fontSize: 11, cursor: rotating ? 'default' : 'pointer' }}
                >
                  <RotateCcw size={12} /> {rotating ? 'Rotating…' : 'Rotate'}
                </button>
              )}
            </div>
            <div className="td-body" style={{ fontSize: 11, color: COLOR.textSubtle, marginTop: 8, lineHeight: 1.45 }}>
              Give this to teammates so they can join <strong>{orgName}</strong> from "Join existing". Rotating it stops
              the old one working immediately, which is the point of having one. Only admins can see it.
            </div>
            </>
            )}
          </SettingCard>

          <SettingCard label="Joins as">
            {isAdmin === false ? (
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted }}>
                {inviteTier === 'staff' ? 'Staff' : 'Cast'}
              </div>
            ) : (
              <>
                <select
                  className="td-focusable"
                  value={inviteTier}
                  onChange={(e) => saveInviteTier(e.target.value)}
                  style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12, padding: '5px 8px', width: '100%', maxWidth: '100%' }}
                >
                  <option value="cast">Cast</option>
                  <option value="staff">Staff</option>
                </select>
                {/* The explanation was inside the option label, where a card
                    this narrow cut it in half. */}
                <div className="td-body" style={{ fontSize: 11, color: COLOR.textSubtle, marginTop: 7, lineHeight: 1.45 }}>
                  {inviteTier === 'staff' ? 'Reads the whole company.' : 'Reads only what concerns them.'}
                </div>
              </>
            )}
          </SettingCard>

          {/* Places and Locations both sit in Company because that is what they
              describe: the rooms this company works in. They are two cards, not
              one, because they answer different questions — where people are
              called to, and where the gear lives — and the pickers that read
              them never overlap. Places carry addresses because a schedule
              entry names one and somebody has to drive there. */}
          <SettingCard label="Places">
            <div style={adminOnly}>
              <PlacesEditor
                venues={venues}
                setVenues={setVenues}
                note="Where you work — stages, rehearsal rooms, the shop. Offered when a production is added to the board and on every schedule entry. Open one to give it an address and directions."
              />
            </div>
          </SettingCard>

          <SettingCard label="Locations">
            <div style={adminOnly}>
              <ChipEditor
                note="Where things are kept. Inventory and set pieces pick from this."
                items={locations}
                onRemove={removeLocation}
                value={newLocation}
                setValue={setNewLocation}
                onAdd={addLocation}
                placeholder="e.g. Paint Loft"
              />
            </div>
          </SettingCard>
        </div>
      </CollapsibleSection>

      {/* DEPARTMENTS — no longer inside a "Categories & taxonomies" wrapper.
          That heading was a home for four lists that kept drifting apart; with
          departments as the spine it would be a category of one. */}
      <CollapsibleSection
        icon={Layers}
        title="Departments"
        note="One list, four jobs. A department decides who's on the roster, whether it calls cues, and whether it keeps stock."
        open={openSections.departments}
        onToggle={() => toggleSection('departments')}
        proseWidth={PROSE}
      >
        <div style={{ ...adminOnly, maxWidth: 840 }}>
          <DepartmentsEditor
            map={DEPARTMENTS}
            order={DEPARTMENT_ORDER}
            setMap={setDEPARTMENTS}
            setOrder={setDEPARTMENT_ORDER}
            defaultIcon={Layers}
          />
        </div>
      </CollapsibleSection>

      {/* POSITIONS — a job title, the department it sits in, and what it may
          edit. The same subject three ways, so it is one panel. */}
      <CollapsibleSection
        icon={Briefcase}
        title="Positions"
        note="The job titles you pick from when putting someone on a show, and the department each one belongs to, plus what each one may edit."
        open={openSections.positions}
        onToggle={() => toggleSection('positions')}
        proseWidth={PROSE}
      >
        <div style={adminOnly}>
          <PositionsPanel
            hideHeader
            positions={positions}
            setPositions={setPositions}
            departments={DEPARTMENTS}
            departmentOrder={DEPARTMENT_ORDER}
            castEditor={
              <TaxonomyEditor
                bare
                title="Cast positions"
                map={CAST_TYPES}
                order={CAST_TYPE_ORDER}
                setMap={setCAST_TYPES}
                setOrder={setCAST_TYPE_ORDER}
                defaultIcon={Star}
              />
            }
          >
            <PositionPermissionsPanel
              orgId={orgId}
              positions={positions}
              inventoryCategories={stockDepartments(DEPARTMENTS)}
              departments={DEPARTMENTS}
              sectionTitle={sectionTitle}
              sectionNote={sectionNote}
            />
          </PositionsPanel>
        </div>
      </CollapsibleSection>

      {/* MY ACCOUNT — outside the read-only treatment too: your own
          sign-in is not something admin status gates. */}
      <CollapsibleSection
        icon={KeyRound}
        title="My account"
        note="Your own sign-in — not gated by tier, because everyone needs to be able to get back into their own account."
        open={openSections.account}
        onToggle={() => toggleSection('account')}
        proseWidth={PROSE}
      >
        <MyAccountPanel hideHeader sectionTitle={sectionTitle} sectionNote={sectionNote} />
      </CollapsibleSection>

      {/* PEOPLE — outside the read-only treatment, because linking an account
          to a roster person is not admin-only. */}
      <CollapsibleSection
        icon={Users}
        title="People"
        note="Accounts, and which roster person each one is. The rosters under Crew, Actors, Musicians and Staff are a different list — those are people you schedule, not people who sign in."
        open={openSections.people}
        onToggle={() => toggleSection('people')}
        proseWidth={PROSE}
      >
        <MembersPanel hideHeader orgId={orgId} roster={roster} show={show} sectionTitle={sectionTitle} sectionNote={sectionNote} />
      </CollapsibleSection>
    </div>
  );
}
