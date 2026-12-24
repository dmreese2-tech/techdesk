import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { PERSON_TYPES, PERSON_TYPE_ORDER, assignmentFor, rosterForType } from './shared.jsx';

// CALL GROUPS — named sets of people on a show ("Leads", "Electrics") that a
// schedule entry can call in one tap. Kept on the show as show.groups, which
// persistence already saves and loads. This used to live in Calls.jsx,
// back when calls were their own module; calls are schedule entries now.

export function CallGroupsPanel({ show, rosters, setShows }) {
  const [personType, setPersonType] = useState('actor');
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingNameId, setEditingNameId] = useState(null);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmingRemove, setConfirmingRemove] = useState(null);
  const groups = (show.groups || []).filter((g) => g.personType === personType);
  const roster = rosterForType(personType, rosters);
  const showPeople = roster.filter((p) => assignmentFor(p, show.id));

  const inputStyle = {
    background: COLOR.void,
    border: `1px solid ${COLOR.line}`,
    borderRadius: 3,
    padding: '7px 9px',
    color: COLOR.textPrimary,
    fontSize: 12.5,
  };

  function addGroup() {
    if (!newGroupName.trim()) return;
    setShows((prev) =>
      prev.map((s) => (s.id === show.id ? { ...s, groups: [...(s.groups || []), { id: `grp-${Date.now()}`, personType, name: newGroupName.trim(), memberIds: [] }] } : s))
    );
    setNewGroupName('');
    setAddingGroup(false);
  }
  function renameGroup(groupId, name) {
    setShows((prev) => prev.map((s) => (s.id === show.id ? { ...s, groups: (s.groups || []).map((g) => (g.id === groupId ? { ...g, name } : g)) } : s)));
  }
  function removeGroup(groupId) {
    setShows((prev) => prev.map((s) => (s.id === show.id ? { ...s, groups: (s.groups || []).filter((g) => g.id !== groupId) } : s)));
  }
  function toggleMember(groupId, personId) {
    setShows((prev) =>
      prev.map((s) =>
        s.id === show.id
          ? { ...s, groups: (s.groups || []).map((g) => (g.id === groupId ? { ...g, memberIds: g.memberIds.includes(personId) ? g.memberIds.filter((x) => x !== personId) : [...g.memberIds, personId] } : g)) }
          : s
      )
    );
  }

  return (
    <div style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 16, marginBottom: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          {PERSON_TYPE_ORDER.map((t) => (
            <button
              key={t}
              onClick={() => setPersonType(t)}
              className="td-focusable"
              style={{
                background: personType === t ? COLOR.amber : 'transparent',
                color: personType === t ? COLOR.void : COLOR.textMuted,
                border: `1px solid ${personType === t ? COLOR.amber : COLOR.line}`,
                borderRadius: 20,
                padding: '5px 14px',
                fontSize: 12,
                fontFamily: "'Inter', sans-serif",
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {PERSON_TYPES[t].label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setAddingGroup((v) => !v)}
          className="td-focusable"
          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'transparent', color: COLOR.amber, border: `1px solid ${COLOR.amber}`, borderRadius: 3, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
        >
          <Plus size={13} /> Add group
        </button>
      </div>

      {addingGroup && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
          <input
            className="td-focusable"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addGroup()}
            placeholder={`e.g. Leads, or ${PERSON_TYPES[personType].label} Ensemble 1`}
            style={{ ...inputStyle, flex: 1, maxWidth: 260 }}
          />
          <button onClick={addGroup} disabled={!newGroupName.trim()} className="td-focusable" style={{ background: newGroupName.trim() ? COLOR.amber : COLOR.slateDim, color: newGroupName.trim() ? COLOR.void : COLOR.textFaint, border: 'none', borderRadius: 3, padding: '7px 14px', fontSize: 12, fontWeight: 700, cursor: newGroupName.trim() ? 'pointer' : 'not-allowed' }}>
            Add
          </button>
          <button onClick={() => setAddingGroup(false)} className="td-focusable" style={{ background: 'none', border: `1px solid ${COLOR.line}`, color: COLOR.textSubtle, borderRadius: 3, padding: '7px 14px', fontSize: 12, cursor: 'pointer' }}>
            Cancel
          </button>
        </div>
      )}

      {groups.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groups.map((g) => (
            <div key={g.id} style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                {editingNameId === g.id ? (
                  <>
                    <input
                      className="td-focusable"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (renameGroup(g.id, nameDraft.trim() || g.name), setEditingNameId(null))}
                      style={inputStyle}
                    />
                    <button onClick={() => { renameGroup(g.id, nameDraft.trim() || g.name); setEditingNameId(null); }} className="td-focusable" style={{ background: COLOR.amber, color: COLOR.void, border: 'none', borderRadius: 3, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Save</button>
                  </>
                ) : (
                  <>
                    <span className="td-body" style={{ fontSize: 13.5, color: COLOR.textPrimary, fontWeight: 500, flex: 1 }}>{g.name}</span>
                    <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>{g.memberIds.length} {g.memberIds.length === 1 ? 'member' : 'members'}</span>
                    <button onClick={() => { setEditingNameId(g.id); setNameDraft(g.name); }} className="td-focusable" style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }} aria-label={`Rename ${g.name}`}>
                      <Pencil size={12} />
                    </button>
                    <button onClick={() => setConfirmingRemove(g.id)} className="td-focusable" style={{ background: 'none', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex' }} aria-label={`Remove ${g.name}`}>
                      <X size={13} />
                    </button>
                  </>
                )}
              </div>
              {confirmingRemove === g.id && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span className="td-mono" style={{ fontSize: 12, color: COLOR.red, flex: 1 }}>REMOVE {g.name.toUpperCase()}? PAST CALLS KEEP THEIR PEOPLE</span>
                  <button onClick={() => { removeGroup(g.id); setConfirmingRemove(null); }} className="td-focusable" style={{ background: COLOR.red, color: COLOR.void, border: 'none', borderRadius: 3, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>Remove</button>
                  <button onClick={() => setConfirmingRemove(null)} className="td-focusable" style={{ background: 'none', border: `1px solid ${COLOR.line}`, color: COLOR.textSubtle, borderRadius: 3, padding: '5px 10px', fontSize: 12, cursor: 'pointer' }}>Keep</button>
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {showPeople.length === 0 && <span className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle }}>No one on {show.title} yet for this roster.</span>}
                {showPeople.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleMember(g.id, p.id)}
                    className="td-focusable"
                    style={{
                      background: g.memberIds.includes(p.id) ? COLOR.amber : 'transparent',
                      color: g.memberIds.includes(p.id) ? COLOR.void : COLOR.textMuted,
                      border: `1px solid ${g.memberIds.includes(p.id) ? COLOR.amber : COLOR.line}`,
                      borderRadius: 20,
                      padding: '3px 10px',
                      fontSize: 12,
                      fontFamily: "'Inter', sans-serif",
                      cursor: 'pointer',
                    }}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle }}>No {PERSON_TYPES[personType].label.toLowerCase()} groups yet.</div>
      )}
    </div>
  );
}
