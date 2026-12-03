// "View as" — an administrator looks at the app the way one member does.
//
// Read-only by construction: the database answers what that member may do
// (supabase/32-view-as.sql), this file turns the answer into the same shapes
// the app already keeps for the signed-in account, and src/writeGuard.js
// refuses every write while it is on. Nothing here talks to the network.

const KEY = 'td-view-as';
const PHONE_KEY = 'td-view-as-phone';

const store = () => {
  try { return window.sessionStorage; } catch { return null; }
};

// Where the target comes from. The URL wins, because that is how the phone
// frame (an iframe of this same app) is told whom to show; otherwise the tab's
// own session. Per tab and never persisted past it: closing the tab ends it,
// and a bookmark can't carry someone back into another person's view.
export function readViewAs(orgId, { search = '', storage = store() } = {}) {
  let userId = '';
  let inFrame = false;
  try {
    const q = new URLSearchParams(search || (typeof window !== 'undefined' ? window.location.search : ''));
    userId = q.get('viewAs') || '';
    inFrame = q.get('inFrame') === '1';
  } catch { /* no URL to read */ }
  if (userId) {
    const target = { orgId, userId, label: '' };
    try { storage?.setItem(KEY, JSON.stringify(target)); } catch { /* lasts until reload */ }
    return { ...target, inFrame };
  }
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const t = JSON.parse(raw);
    if (!t || !t.userId || (orgId && t.orgId && t.orgId !== orgId)) return null;
    return { orgId: t.orgId || orgId, userId: t.userId, label: t.label || '', inFrame: false };
  } catch {
    return null;
  }
}

export function writeViewAs(target, storage = store()) {
  try { storage?.setItem(KEY, JSON.stringify({ orgId: target.orgId, userId: target.userId, label: target.label || '' })); } catch { /* lasts until reload */ }
}

export function clearViewAs(storage = store()) {
  try { storage?.removeItem(KEY); storage?.removeItem(PHONE_KEY); } catch { /* nothing to clear */ }
}

export function readPhoneFrame(storage = store()) {
  try { return storage?.getItem(PHONE_KEY) === '1'; } catch { return false; }
}

export function writePhoneFrame(on, storage = store()) {
  try { storage?.setItem(PHONE_KEY, on ? '1' : '0'); } catch { /* lasts until reload */ }
}

// view_as_snapshot's JSON -> what the dashboard keeps for the signed-in account.
export function stateFromSnapshot(snap) {
  const byShow = {};
  (snap?.writableModules || []).forEach((r) => {
    if (!byShow[r.showId]) byShow[r.showId] = new Set();
    byShow[r.showId].add(r.module);
  });
  const people = snap?.people || [];
  const first = people[0];
  return {
    isAdmin: snap?.tier === 'admin',
    canWrite: { byShow, inventoryCategories: new Set(snap?.writableInventory || []) },
    canManageRoster: !!snap?.canManageRoster,
    me: first ? { id: first.id, name: first.name, assignments: first.assignments || [] } : null,
    authUserId: snap?.userId || null,
    label: first?.name || snap?.email || 'this member',
    tier: snap?.tier || '',
  };
}

const TIER_LABEL = { admin: 'Admin', staff: 'Staff', cast: 'Cast', crew: 'Crew' };
export const tierLabel = (tier) => TIER_LABEL[tier] || (tier ? tier[0].toUpperCase() + tier.slice(1) : 'Member');

// One row of the picker: the roster name if they are linked to one, else the
// sign-in email; the rest as small print.
export function describeMember(m) {
  const name = (m.person_names || '').trim();
  return {
    userId: m.user_id,
    primary: name || m.email || 'Unknown member',
    secondary: [name ? m.email : '', tierLabel(m.tier), name ? '' : 'not linked to the roster'].filter(Boolean).join(' · '),
    label: name || m.email || 'this member',
    linked: !!name,
  };
}

export function filterMembers(members, query) {
  const q = String(query || '').trim().toLowerCase();
  const rows = (members || []).map(describeMember);
  if (!q) return rows;
  return rows.filter((r) => `${r.primary} ${r.secondary}`.toLowerCase().includes(q));
}

// The banner's sentence.
export function bannerText(state, label) {
  const who = state?.label || label || 'this member';
  const tier = state?.tier ? ` (${tierLabel(state.tier)})` : '';
  return `Viewing as ${who}${tier}`;
}

export const READ_ONLY_NOTICE = 'You are viewing as another member. Nothing here is saved.';
