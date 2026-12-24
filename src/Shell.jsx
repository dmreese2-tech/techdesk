import { useEffect, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen, ArrowDown, ArrowUp, ArrowUpDown, Drama, Box, Boxes, Briefcase, Building2, CalendarCheck, CalendarDays, ChevronDown, Clapperboard, FileText, Footprints, KeyRound, LayoutGrid, Link2, ListChecks, LogOut, Mail, Music, Package, Radio, Search, Settings, Shirt, Star, Users } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { supabase } from './supabaseClient.js';
import { byName, assignmentFor, isStruck, statusMetaFor } from './shared.jsx';
import { loadPositionPermissions } from './permissions.js';
import { StubPanel } from './ui.jsx';
import techdeskMark from './assets/brand/techdesk-mark-on-dark.svg';
import { visibleNavGroups } from './navGroups.js';

// SHELL — the frame around every section: sidebar rail, show switcher, house
// clock, the members panel in Settings, and the no-show-selected gate.

// Tiers decide what someone can see. What they can *edit* comes later, from
// the positions they hold — see docs/permissions.md.
const TIER_META = {
  admin: { label: 'Admin', note: 'Everything, plus the roster and Settings.' },
  staff: { label: 'Staff', note: 'Reads the whole company. Edits what their positions allow.' },
  cast: { label: 'Cast', note: 'Reads only what concerns them. Edits nothing.' },
};

export function MembersPanel({ orgId, roster, show, sectionTitle, sectionNote, hideHeader = false }) {
  const [members, setMembers] = useState(null);
  const [claims, setClaims] = useState([]);
  const [unclaimed, setUnclaimed] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [me, setMe] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [positionPerms, setPositionPerms] = useState({});

  // Sorting and filtering are both client-side over the one RPC result —
  // a company roster tops out in the hundreds, not a page-size problem.
  const [sortKey, setSortKey] = useState('name');
  const [sortDir, setSortDir] = useState('asc');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'admin' | 'staff' | 'cast'
  const [linkedFilter, setLinkedFilter] = useState('all'); // 'all' | 'linked' | 'unlinked'

  const load = async () => {
    const { data: userData } = await supabase.auth.getUser();
    setMe(userData?.user?.id || null);
    const { data, error: err } = await supabase.rpc('org_members_list', { check_org_id: orgId });
    if (err) {
      setError(err.message);
      return;
    }
    setError('');
    setMembers(data || []);
    // Admin-only, and it fails harmlessly for everyone else.
    const { data: claimData } = await supabase.rpc('org_pending_claims', { check_org_id: orgId });
    setClaims(claimData || []);
    const { data: freeData } = await supabase.rpc('org_unclaimed_people', { check_org_id: orgId });
    setUnclaimed(freeData || []);
    // Directors and producers manage the roster without being admins, so
    // linking is gated on this and tier changes are not.
    const { data: manage } = await supabase.rpc('can_manage_roster', { check_org_id: orgId });
    setCanManage(!!manage);
    // What a position grants is what decides whether someone's access stops at
    // the productions they are assigned to. Read-only here; the panel that
    // edits these lives further up the page.
    try {
      setPositionPerms(await loadPositionPermissions(orgId));
    } catch {
      setPositionPerms({});
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  // `tier` arrives with 04-accounts-and-identity.sql; until that has run, fall
  // back to the old admin/member role so this panel still works.
  const tierOf = (m) => m.tier || (m.role === 'admin' ? 'admin' : 'staff');
  const admins = (members || []).filter((m) => tierOf(m) === 'admin');
  const iAmAdmin = !!members && members.some((m) => m.user_id === me && tierOf(m) === 'admin');

  // Three states worth telling apart, because they mean different things to an
  // admin chasing somebody: active on a date, an account that exists and has
  // never been used, and a database that has not had the last-login/activity
  // migrations run yet — where the honest answer is "we don't know", not
  // "never".
  //
  // last_sign_in_at only moves when Supabase creates a brand new session; a
  // tab left open all day renews its existing session from the refresh token
  // without ever touching it, so it can read days stale for someone who has
  // been in the app the whole time. last_active_at is the fix — the client
  // heartbeats it to now() every few minutes while the app is actually open
  // (see touch_member_activity in supabase/23-members-last-activity.sql) — so
  // it's preferred whenever it's present, with last_sign_in_at as the
  // fallback for a company that hasn't run that migration yet, or for a
  // member whose app hasn't reloaded since it did.
  const lastLoginOf = (m) => {
    if (!('last_sign_in_at' in (m || {}))) {
      return { label: '—', tone: 'unknown', note: 'Last activity is not being reported yet. Run supabase/20-members-last-login.sql and supabase/23-members-last-activity.sql.' };
    }
    const active = m.last_active_at ? new Date(m.last_active_at) : null;
    const signedIn = m.last_sign_in_at ? new Date(m.last_sign_in_at) : null;
    const when = active && (!signedIn || active >= signedIn) ? active : signedIn;
    if (!when) {
      return { label: 'Never', tone: 'never', note: 'This account exists but has never been signed into. The invite may not have landed.' };
    }
    const days = Math.floor((Date.now() - when.getTime()) / 86400000);
    const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    const verb = when === active ? 'Last active' : 'Last signed in';
    return { label: when.toLocaleDateString(), tone: 'seen', note: `${verb} ${ago}, at ${when.toLocaleString()}.` };
  };

  // The roster person an account is linked to, if any.
  const personFor = (m) => (m.person_id ? ((roster || {})[m.person_kind] || []).find((p) => p.id === m.person_id) : null) || null;

  // Crew carry `role`, everyone else `roleTitle` — the same field under two
  // names, because the rosters grew separately.
  const titleOf = (a) => (a ? a.roleTitle || a.role || '' : '');

  // What they are doing on the production currently open. A company-wide
  // position is still shown against the show they hold it on, because that is
  // the job; the scope column is what says how far it reaches.
  const positionFor = (m) => {
    const person = personFor(m);
    if (!person) return '';
    const here = show ? assignmentFor(person, show.id) : null;
    if (here) return titleOf(here);
    const any = (person.assignments || []).map(titleOf).filter(Boolean);
    return any.length ? any[0] : '';
  };

  // How far someone's write access reaches. Admins bypass the whole
  // calculation. Otherwise a position marked company-wide holds on every
  // production, present and future; everything else stops at the shows they
  // are actually assigned to. See docs/permissions.md.
  //
  // This reports CONFIGURED access, never assumed access. POSITION_DEFAULTS
  // suggests what a props master usually gets, but a suggestion nobody applied
  // grants nothing, and a column that showed the suggestion would be telling
  // you the opposite of what the database will do.
  const accessFor = (m) => {
    if (tierOf(m) === 'admin') return { label: 'Whole company', tone: 'wide', note: 'Admins write everything, on every production.' };
    const person = personFor(m);
    if (!person) return { label: '—', tone: 'none', note: 'No roster person is linked, so no position grants them anything yet.' };

    const held = (person.assignments || []).map(titleOf).filter(Boolean);
    if (held.length === 0) return { label: '—', tone: 'none', note: 'Linked, but holding no position on any production yet.' };

    const grantOf = (title) => positionPerms[`${m.person_kind}:${title}`];
    // Same test the position permissions panel uses for READ ONLY: a row that
    // exists but grants nothing is the same as no row at all.
    const grants = (g) => !!g && ((g.modules || []).length > 0 || (g.inventoryCategories || []).length > 0);

    const wide = held.find((title) => grantOf(title)?.companyWide);
    if (wide) return { label: 'Whole company', tone: 'wide', note: `${wide} is marked company-wide, so it holds on every production without an assignment.` };

    const granted = held.filter((title) => grants(grantOf(title)));
    if (granted.length === 0) {
      return {
        label: 'Read only',
        tone: 'none',
        note: `Nothing is configured for ${held.join(', ')} under "What each position can edit", so they write nothing anywhere. The suggested defaults are a starting point until somebody applies them.`,
      };
    }

    if (!show) return { label: '—', tone: 'none', note: `${granted.join(', ')} carries grants. Open a production to see whether their access reaches it.` };
    if (assignmentFor(person, show.id)) {
      return { label: 'This show', tone: 'show', note: `${granted.join(', ')} grants on ${show.title}, and on any other production they are assigned to — nowhere else.` };
    }
    return { label: '—', tone: 'none', note: `Not on ${show.title}, so ${granted.join(', ')} grants nothing here.` };
  };

  // Sorting and filtering both work off this enriched copy, so a column that
  // is really a derived value — Position, Access, Last login — sorts on the
  // same thing the cell renders instead of recomputing it a second way.
  const enriched = (members || []).map((m) => ({
    ...m,
    _position: positionFor(m),
    _access: accessFor(m),
    _lastLogin: lastLoginOf(m),
  }));

  const ACCESS_RANK = { wide: 0, show: 1, none: 2, unknown: 2 };
  const TYPE_RANK = { admin: 0, staff: 1, cast: 2 };
  const SORTERS = {
    name: (a, b) => byName(a.person_name || a.email, b.person_name || b.email),
    position: (a, b) => (a._position || '').localeCompare(b._position || ''),
    access: (a, b) => (ACCESS_RANK[a._access.tone] ?? 9) - (ACCESS_RANK[b._access.tone] ?? 9),
    email: (a, b) => (a.email || '').localeCompare(b.email || ''),
    joined: (a, b) => new Date(a.joined_at || 0) - new Date(b.joined_at || 0),
    lastLogin: (a, b) => new Date(a.last_active_at || a.last_sign_in_at || 0) - new Date(b.last_active_at || b.last_sign_in_at || 0),
    type: (a, b) => (TYPE_RANK[tierOf(a)] ?? 9) - (TYPE_RANK[tierOf(b)] ?? 9),
  };

  const q = query.trim().toLowerCase();
  const filtered = enriched.filter((m) => {
    if (typeFilter !== 'all' && tierOf(m) !== typeFilter) return false;
    if (linkedFilter === 'linked' && !m.person_id) return false;
    if (linkedFilter === 'unlinked' && m.person_id) return false;
    if (!q) return true;
    return (m.person_name || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q);
  });

  const visibleMembers = [...filtered].sort((a, b) => {
    const cmp = (SORTERS[sortKey] || SORTERS.name)(a, b);
    return sortDir === 'desc' ? -cmp : cmp;
  });

  const toggleSort = (key) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const changeTier = async (member, tier) => {
    setBusyId(member.user_id);
    const { error: err } = await supabase.from('org_members').update({ tier }).eq('org_id', orgId).eq('user_id', member.user_id);
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    load();
  };

  const decideClaim = async (claim, approve) => {
    setBusyId(claim.id);
    const { error: err } = await supabase.rpc('decide_person_claim', { claim_id: claim.id, approve });
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    load();
  };

  // Waiting for someone to claim themselves is the right default for a cast of
  // forty. It is the wrong one for the four people sitting in the room with
  // you, so an admin can just say who is who.
  const linkTo = async (member, personId) => {
    if (!personId) return;
    setBusyId(member.user_id);
    const { error: err } = await supabase
      .from('people')
      .update({ user_id: member.user_id })
      .eq('org_id', orgId)
      .eq('id', personId);
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    load();
  };

  const unlink = async (member) => {
    setBusyId(member.user_id);
    const { error: err } = await supabase.from('people').update({ user_id: null }).eq('org_id', orgId).eq('user_id', member.user_id);
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    load();
  };

  const removeMember = async (member) => {
    setBusyId(member.user_id);
    const { error: err } = await supabase.from('org_members').delete().eq('org_id', orgId).eq('user_id', member.user_id);
    setBusyId(null);
    if (err) {
      setError(err.message);
      return;
    }
    load();
  };

  return (
    <div>
      {!hideHeader && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Users size={14} color={COLOR.textMuted} strokeWidth={1.75} />
            <span className="td-display" style={sectionTitle}>People</span>
          </div>
          <div className="td-body" style={sectionNote}>
            Accounts, and which roster person each one is. The rosters under Crew, Actors, Musicians and Staff are a different list — those are people you schedule, not people who sign in.
          </div>
        </>
      )}

      {error && (
        <div className="td-body" style={{ ...sectionNote, color: COLOR.amber }}>{error}</div>
      )}

      {/* Claims waiting on an admin. Approving one is what actually attaches an
          account to a person on the roster, so it sits above the list. */}
      {canManage && claims.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.amber, letterSpacing: '0.08em', marginBottom: 6 }}>
            {claims.length} IDENTITY {claims.length === 1 ? 'CLAIM' : 'CLAIMS'} WAITING
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 720 }}>
            {claims.map((c) => (
              <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, background: COLOR.card, border: `1px solid ${COLOR.amber}`, borderRadius: 3, padding: '8px 10px' }}>
                <span className="td-body" style={{ flex: 1, fontSize: 12.5, color: COLOR.textPrimary }}>
                  {c.email} says they are <strong>{c.person_name}</strong>
                  <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}> {String(c.person_kind || '').toUpperCase()}</span>
                </span>
                {c.user_id === me && !iAmAdmin ? (
                  <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>YOUR OWN CLAIM: AN ADMIN CONFIRMS IT</span>
                ) : (
                <button
                  className="td-focusable"
                  disabled={busyId === c.id}
                  onClick={() => decideClaim(c, true)}
                  style={{ background: COLOR.amber, border: 'none', borderRadius: 3, color: COLOR.void, fontSize: 12, padding: '5px 12px', cursor: 'pointer' }}
                >
                  Confirm
                </button>
                )}
                <button
                  className="td-focusable"
                  disabled={busyId === c.id}
                  onClick={() => decideClaim(c, false)}
                  style={{ background: 'transparent', border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textMuted, fontSize: 12, padding: '5px 12px', cursor: 'pointer' }}
                >
                  Reject
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {members === null ? (
        <div className="td-body" style={sectionNote}>Loading…</div>
      ) : members.length === 0 ? (
        <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle }}>Nobody has an account yet.</div>
      ) : (
        <>
          {/* Search plus the two filters that actually come up: who's an
              admin/staff/cast, and who still needs linking to the roster. */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 260 }}>
              <Search size={12} color={COLOR.textFaint} strokeWidth={1.75} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or email…"
                aria-label="Search people"
                className="td-focusable"
                style={{ width: '100%', background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12, padding: '6px 8px 6px 26px' }}
              />
            </div>
            <select
              className="td-focusable"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by account type"
              style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12, padding: '6px 8px' }}
            >
              <option value="all">All types</option>
              <option value="admin">Admin</option>
              <option value="staff">Staff</option>
              <option value="cast">Cast</option>
            </select>
            <select
              className="td-focusable"
              value={linkedFilter}
              onChange={(e) => setLinkedFilter(e.target.value)}
              aria-label="Filter by roster link"
              style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12, padding: '6px 8px' }}
            >
              <option value="all">Linked or not</option>
              <option value="linked">Linked only</option>
              <option value="unlinked">Not linked</option>
            </select>
            {(query || typeFilter !== 'all' || linkedFilter !== 'all') && (
              <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>
                {visibleMembers.length} of {members.length}
              </span>
            )}
          </div>

          {visibleMembers.length === 0 ? (
            <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle }}>Nobody matches these filters.</div>
          ) : (
            // A table, because this is five facts about each of the same kind of
            // thing and the eye wants to read down a column — "who has not been
            // linked yet" is a glance, not a hunt through stacked cards.
            <div style={{ overflowX: 'auto', border: `1px solid ${COLOR.line}`, borderRadius: 4, maxWidth: 1280 }}>
              <table style={{ width: '100%', minWidth: 830, borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {[
                      ['Name', 'name'], ['Position', 'position'], ['Access', 'access'], ['Email', 'email'],
                      ['Joined', 'joined'], ['Last active', 'lastLogin'], ['Type', 'type'], ['', null],
                    ].map(([h, key], i) => (
                      <th
                        key={h || `a${i}`}
                        className="td-mono"
                        style={{
                          textAlign: i === 7 ? 'right' : 'left',
                          fontSize: 12,
                          fontWeight: 400,
                          color: COLOR.textSubtle,
                          letterSpacing: '0.08em',
                          padding: '9px 10px',
                          borderBottom: `1px solid ${COLOR.line}`,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {key ? (
                          <button
                            type="button"
                            className="td-focusable"
                            onClick={() => toggleSort(key)}
                            aria-label={`Sort by ${h}`}
                            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3, color: sortKey === key ? COLOR.textMuted : COLOR.textFaint, font: 'inherit', letterSpacing: 'inherit' }}
                          >
                            {h.toUpperCase()}
                            {sortKey === key ? (
                              sortDir === 'asc' ? <ArrowUp size={10} strokeWidth={2} /> : <ArrowDown size={10} strokeWidth={2} />
                            ) : (
                              <ArrowUpDown size={10} strokeWidth={1.75} style={{ opacity: 0.5 }} />
                            )}
                          </button>
                        ) : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleMembers.map((m, rowIndex) => {
                    const isMe = m.user_id === me;
                    const tier = tierOf(m);
                    const lastAdmin = tier === 'admin' && admins.length === 1;
                    const position = m._position;
                    const access = m._access;
                    const lastLogin = m._lastLogin;
                    const cell = {
                  padding: '9px 10px',
                  borderTop: rowIndex === 0 ? 'none' : `1px solid ${COLOR.line}`,
                  verticalAlign: 'middle',
                };
                return (
                  <tr key={m.user_id} style={{ opacity: busyId === m.user_id ? 0.55 : 1 }}>
                    <td style={{ ...cell, maxWidth: 118 }}>
                      {m.person_name ? (
                        <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textPrimary, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.person_name}>
                          {m.person_name}
                        </span>
                      ) : (
                        // Not an error — the claim flow needed an email field
                        // only Crew had, so whole rooms of people sat here.
                        // It is a row that wants an action, not a fault.
                        <span className="td-mono" style={{ fontSize: 12, color: COLOR.amberDim }} title="No roster person is attached to this account yet. Until one is, their positions grant nothing.">
                          NOT LINKED
                        </span>
                      )}
                      {isMe && <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}> YOU</span>}
                    </td>

                    <td style={{ ...cell, maxWidth: 140 }}>
                      {position ? (
                        <span className="td-body" style={{ fontSize: 12, color: COLOR.textMuted, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={position}>
                          {position}
                        </span>
                      ) : (
                        <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }} title={m.person_id ? 'Linked, but holding no position on any production yet.' : 'No roster person is linked to this account.'}>—</span>
                      )}
                    </td>

                    <td style={{ ...cell, maxWidth: 118 }}>
                      <span
                        className="td-mono"
                        title={access.note}
                        style={{
                          fontSize: 12,
                          letterSpacing: '0.06em',
                          color: access.tone === 'wide' ? COLOR.blueprint : access.tone === 'show' ? COLOR.textMuted : COLOR.textFaint,
                          border: `1px solid ${access.tone === 'wide' ? COLOR.blueprint : COLOR.line}`,
                          borderRadius: 20,
                          padding: '3px 8px',
                          display: 'inline-block',
                          maxWidth: '100%',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {access.label.toUpperCase()}
                      </span>
                    </td>

                    <td style={{ ...cell, maxWidth: 168 }}>
                      <span className="td-body" style={{ fontSize: 12, color: COLOR.textMuted, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.email}>
                        {m.email}
                      </span>
                    </td>

                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                      <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>
                        {m.joined_at ? new Date(m.joined_at).toLocaleDateString() : '—'}
                      </span>
                    </td>

                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                      <span
                        className="td-mono"
                        title={lastLogin.note}
                        style={{ fontSize: 12, color: lastLogin.tone === 'never' ? COLOR.amberDim : COLOR.textFaint }}
                      >
                        {lastLogin.label}
                      </span>
                    </td>

                    <td style={{ ...cell, whiteSpace: 'nowrap' }}>
                      {iAmAdmin ? (
                        <select
                          className="td-focusable"
                          value={tier}
                          disabled={busyId === m.user_id || lastAdmin}
                          onChange={(e) => changeTier(m, e.target.value)}
                          title={lastAdmin ? 'The last admin cannot be demoted — promote someone else first.' : TIER_META[tier]?.note}
                          aria-label={`Account type for ${m.email}`}
                          style={{ background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12, padding: '4px 6px' }}
                        >
                          <option value="admin">Admin</option>
                          <option value="staff">Staff</option>
                          <option value="cast">Cast</option>
                        </select>
                      ) : (
                        <span className="td-mono" style={{ fontSize: 12, color: COLOR.textMuted }}>
                          {TIER_META[tier]?.label.toUpperCase() || tier.toUpperCase()}
                        </span>
                      )}
                    </td>

                    <td style={{ ...cell, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {/* Linking your own account would let you pick your own position,
                            so the database leaves that to an admin (35-roster-guard.sql). */}
                        {canManage && !m.person_id && (iAmAdmin || !isMe) && (
                          <select
                            className="td-focusable"
                            value=""
                            disabled={busyId === m.user_id || unclaimed.length === 0}
                            onChange={(e) => linkTo(m, e.target.value)}
                            title="Attach this account to someone on the Crew, Actors, Musicians or Staff roster. Until then their positions grant nothing."
                            aria-label={`Link ${m.email} to a roster person`}
                            style={{ background: COLOR.void, border: `1px solid ${COLOR.amberDim}`, borderRadius: 3, color: COLOR.textMuted, fontSize: 12, padding: '4px 6px', maxWidth: 140 }}
                          >
                            <option value="">{unclaimed.length ? 'Link to roster…' : 'Nobody unlinked'}</option>
                            {unclaimed.map((p) => (
                              <option key={p.id} value={p.id}>{p.name} — {p.kind}</option>
                            ))}
                          </select>
                        )}
                        {canManage && m.person_id && (
                          <button
                            className="td-focusable"
                            disabled={busyId === m.user_id}
                            onClick={() => unlink(m)}
                            title={`Detach this account from ${m.person_name}. They stay on the roster and keep their account.`}
                            style={{ background: 'transparent', border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textSubtle, fontSize: 12, padding: '4px 9px', cursor: 'pointer' }}
                          >
                            Unlink
                          </button>
                        )}
                        {iAmAdmin && !isMe && (
                          <button
                            className="td-focusable"
                            disabled={busyId === m.user_id || lastAdmin}
                            onClick={() => removeMember(m)}
                            title={lastAdmin ? 'The last admin cannot be removed.' : `Remove ${m.email} from this company. Their roster entry stays.`}
                            style={{ background: 'transparent', border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textSubtle, fontSize: 12, padding: '4px 9px', cursor: busyId === m.user_id || lastAdmin ? 'not-allowed' : 'pointer' }}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
            </div>
          )}
        </>
      )}

      {members !== null && admins.length === 1 && (
        <div className="td-body" style={{ ...sectionNote, color: COLOR.textSubtle, marginTop: 12, maxWidth: 720 }}>
          The last admin can't be demoted or removed — promote someone else first.
        </div>
      )}
      <div className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginTop: 10, maxWidth: 720, lineHeight: 1.55 }}>
        <strong style={{ color: COLOR.textMuted }}>Admin</strong> {TIER_META.admin.note}{' '}
        <strong style={{ color: COLOR.textMuted }}>Staff</strong> {TIER_META.staff.note}{' '}
        <strong style={{ color: COLOR.textMuted }}>Cast</strong> {TIER_META.cast.note}
      </div>
    </div>
  );
}
// ---------------------------------------------------------------------------
// MY ACCOUNT — self-service password and email changes for whoever is signed
// in right now, regardless of tier. Everyone gets one of these, admin or not,
// so it lives outside the admin-only read-only treatment the rest of Settings
// gets. There's a separate "Forgot password?" flow on the sign-in screen
// (Auth.jsx) for someone who is locked out entirely — this one is for
// somebody who can already get in and wants to change something.
// ---------------------------------------------------------------------------
export function MyAccountPanel({ sectionTitle, sectionNote, hideHeader = false }) {
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [busy, setBusy] = useState(null); // null | 'password' | 'email'
  const [passwordMsg, setPasswordMsg] = useState(null); // { text, tone }
  const [emailMsg, setEmailMsg] = useState(null);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getUser().then(({ data }) => {
      if (!cancelled) setEmail(data?.user?.email || '');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Both changes below re-check the current password first, via a real
  // sign-in call, rather than trusting whatever session happens to be sitting
  // open — the difference between "you can change your own password" and
  // "anyone at your laptop while you're getting coffee can."
  async function reauth(password) {
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    if (err) throw new Error('Current password is incorrect.');
  }

  async function changePassword(e) {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword.length < 6) {
      setPasswordMsg({ text: 'New password needs to be at least 6 characters.', tone: 'error' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ text: 'Those two passwords don\u2019t match.', tone: 'error' });
      return;
    }
    setBusy('password');
    try {
      await reauth(currentPassword);
      const { error: err } = await supabase.auth.updateUser({ password: newPassword });
      if (err) throw err;
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({ text: 'Password updated.', tone: 'ok' });
    } catch (err) {
      setPasswordMsg({ text: err.message || 'Could not update the password.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  async function changeEmail(e) {
    e.preventDefault();
    setEmailMsg(null);
    const next = newEmail.trim();
    if (!next || next.toLowerCase() === email.toLowerCase()) {
      setEmailMsg({ text: 'Enter a different email address.', tone: 'error' });
      return;
    }
    setBusy('email');
    try {
      await reauth(emailPassword);
      // Supabase sends a confirmation link before this actually takes effect
      // — with "Secure email change" on, one to each address, so a stolen
      // session alone can't quietly hijack the account by changing its email.
      const { error: err } = await supabase.auth.updateUser({ email: next });
      if (err) throw err;
      setEmailPassword('');
      setEmailMsg({ text: `Confirmation link sent to ${next} (and to ${email}, if your org has secure email change on). Nothing changes until you click it.`, tone: 'ok' });
    } catch (err) {
      setEmailMsg({ text: err.message || 'Could not start the email change.', tone: 'error' });
    } finally {
      setBusy(null);
    }
  }

  const fieldStyle = { background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textPrimary, fontSize: 12.5, padding: '7px 9px', width: '100%', maxWidth: 280 };
  const labelStyle = { fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.04em', marginBottom: 3 };
  const msgStyle = (tone) => ({ fontSize: 12, marginTop: 6, color: tone === 'error' ? '#C4553E' : COLOR.textMuted, maxWidth: 420, lineHeight: 1.4 });

  return (
    <div>
      {!hideHeader && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <KeyRound size={14} color={COLOR.textMuted} strokeWidth={1.75} />
            <span className="td-display" style={sectionTitle}>My account</span>
          </div>
          <div className="td-body" style={sectionNote}>
            Your own sign-in — not gated by tier, because everyone needs to be able to get back into their own account.
          </div>
        </>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 24, maxWidth: 900 }}>
        <form onSubmit={changePassword}>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 5 }}>
            <KeyRound size={11} strokeWidth={1.75} /> CHANGE PASSWORD
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div>
              <div style={labelStyle}>Current password</div>
              <input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} style={fieldStyle} />
            </div>
            <div>
              <div style={labelStyle}>New password</div>
              <input type="password" required minLength={6} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} style={fieldStyle} />
            </div>
            <div>
              <div style={labelStyle}>Confirm new password</div>
              <input type="password" required minLength={6} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} style={fieldStyle} />
            </div>
            <button type="submit" disabled={busy === 'password'} className="td-focusable" style={{ alignSelf: 'flex-start', background: COLOR.amber, border: 'none', borderRadius: 3, color: COLOR.void, fontSize: 12, fontWeight: 700, padding: '7px 14px', cursor: 'pointer', opacity: busy === 'password' ? 0.6 : 1 }}>
              {busy === 'password' ? 'Updating…' : 'Update password'}
            </button>
            {passwordMsg && <div style={msgStyle(passwordMsg.tone)}>{passwordMsg.text}</div>}
          </div>
        </form>

        <form onSubmit={changeEmail}>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Mail size={11} strokeWidth={1.75} /> CHANGE EMAIL
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div>
              <div style={labelStyle}>Current email</div>
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, padding: '7px 0' }}>{email || '…'}</div>
            </div>
            <div>
              <div style={labelStyle}>New email</div>
              <input type="email" required autoComplete="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} style={fieldStyle} />
            </div>
            <div>
              <div style={labelStyle}>Current password, to confirm it's you</div>
              <input type="password" required autoComplete="current-password" value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} style={fieldStyle} />
            </div>
            <button type="submit" disabled={busy === 'email'} className="td-focusable" style={{ alignSelf: 'flex-start', background: COLOR.amber, border: 'none', borderRadius: 3, color: COLOR.void, fontSize: 12, fontWeight: 700, padding: '7px 14px', cursor: 'pointer', opacity: busy === 'email' ? 0.6 : 1 }}>
              {busy === 'email' ? 'Sending…' : 'Send confirmation'}
            </button>
            {emailMsg && <div style={msgStyle(emailMsg.tone)}>{emailMsg.text}</div>}
          </div>
        </form>
      </div>
    </div>
  );
}
// ---------------------------------------------------------------------------
// SIDEBAR
// ---------------------------------------------------------------------------
export function ShowSwitcher({ shows, currentShowId, setCurrentShowId }) {
  const [open, setOpen] = useState(false);
  const current = shows.find((s) => s.id === currentShowId);
  const meta = current ? statusMetaFor(current) : null;
  // Struck shows live under Past shows on the Dashboard. The one you are on
  // stays in the list so you can see where you are.
  const listed = shows.filter((s) => !isStruck(s) || s.id === currentShowId);

  return (
    <div style={{ position: 'relative', marginBottom: 16 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="td-focusable"
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: COLOR.card,
          border: `1px solid ${COLOR.lineBright}`,
          borderRadius: 4,
          padding: '10px 10px',
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em', marginBottom: 3 }}>WORKING ON</div>
          {current ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: meta.color, flexShrink: 0 }} />
              <span className="td-display" style={{ fontSize: 13, color: COLOR.textPrimary, letterSpacing: '0.02em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {current.title}
              </span>
            </div>
          ) : (
            <span className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle }}>None selected</span>
          )}
        </div>
        <ChevronDown size={14} color={COLOR.textFaint} style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            marginTop: 4,
            background: COLOR.card,
            border: `1px solid ${COLOR.lineBright}`,
            borderRadius: 4,
            padding: 6,
            zIndex: 10,
            boxShadow: '0 8px 20px rgba(0,0,0,0.4)',
          }}
        >
          {listed.map((s) => {
            const m = statusMetaFor(s);
            const isSel = s.id === currentShowId;
            return (
              <button
                key={s.id}
                onClick={() => { setCurrentShowId(s.id); setOpen(false); }}
                className="td-focusable"
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: isSel ? COLOR.panel : 'transparent',
                  border: 'none',
                  borderRadius: 3,
                  padding: '8px 8px',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: m.color, flexShrink: 0 }} />
                <span className="td-body" style={{ fontSize: 12.5, color: isSel ? COLOR.amber : COLOR.textPrimary, flex: 1 }}>{s.title}</span>
                <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>{s.venue}</span>
              </button>
            );
          })}
          <div style={{ borderTop: `1px solid ${COLOR.line}`, marginTop: 4, paddingTop: 4 }}>
            <button
              onClick={() => { setCurrentShowId(null); setOpen(false); }}
              className="td-focusable"
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: !currentShowId ? COLOR.panel : 'transparent',
                border: 'none',
                borderRadius: 3,
                padding: '8px 8px',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: COLOR.slate, flexShrink: 0 }} />
              <span className="td-body" style={{ fontSize: 12.5, color: !currentShowId ? COLOR.amber : COLOR.textMuted, flex: 1 }}>None — baseline / company-wide</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
// ---------------------------------------------------------------------------
// NARROW VIEWPORT — phones and most tablets in portrait. Below this the rail
// stops being a permanent column and becomes a drawer over the content, since
// 200px of permanent navigation on a 390px screen leaves nothing for the work.
// ---------------------------------------------------------------------------
export const NARROW_BREAKPOINT = 900;

export function useIsNarrow() {
  const query = `(max-width: ${NARROW_BREAKPOINT}px)`;
  const [narrow, setNarrow] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(query).matches));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (e) => setNarrow(e.matches);
    setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return narrow;
}

export function Sidebar({ active, setActive, shows, currentShowId, setCurrentShowId, onSignOut, onChangeCompany, isNarrow, open, onClose, collapsed, onToggleCollapse, hiddenSections }) {
  // Bottom-of-rail actions: leaving this company, and leaving the app entirely.
  const footerButton = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '9px 10px',
    borderRadius: 3,
    border: 'none',
    background: 'transparent',
    color: COLOR.textMuted,
    cursor: 'pointer',
    textAlign: 'left',
    borderLeft: '2px solid transparent',
    width: '100%',
    overflow: 'hidden',
    justifyContent: collapsed && !isNarrow ? 'center' : 'flex-start',
  };
  const NAV_ITEMS = {
    dashboard: { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
    schedule: { id: 'schedule', label: 'Schedule', icon: CalendarDays },
    availability: { id: 'availability', label: 'Availability', icon: CalendarCheck },
    scenes: { id: 'scenes', label: 'Scenes', icon: Clapperboard },
    characters: { id: 'characters', label: 'Characters', icon: Drama },
    crew: { id: 'crew', label: 'Crew', icon: Users },
    actors: { id: 'actors', label: 'Actors', icon: Star },
    musicians: { id: 'musicians', label: 'Musicians', icon: Music },
    staff: { id: 'staff', label: 'Staff', icon: Briefcase },
    choreography: { id: 'choreography', label: 'Choreography', icon: Footprints },
    costumes: { id: 'costumes', label: 'Costumes', icon: Shirt },
    props: { id: 'props', label: 'Props', icon: Package },
    audio: { id: 'audio', label: 'Audio', icon: Radio },
    inventory: { id: 'inventory', label: 'Inventory', icon: Boxes },
    set: { id: 'set', label: 'Set', icon: Box },
    runofshow: { id: 'runofshow', label: 'Run of Show', icon: ListChecks },
    script: { id: 'script', label: 'Script', icon: FileText },
    links: { id: 'links', label: 'Links', icon: Link2 },
    settings: { id: 'settings', label: 'Settings', icon: Settings },
  };
  const groups = visibleNavGroups(hiddenSections);
  return (
    <div
      style={{
        width: !isNarrow && collapsed ? 56 : 200,
        background: COLOR.panel,
        borderRight: `1px solid ${COLOR.line}`,
        padding: !isNarrow && collapsed ? '20px 6px' : '20px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        flexShrink: 0,
        ...(isNarrow
          ? {
              position: 'fixed',
              top: 'calc(var(--safe-top) + var(--topbar-h))',
              bottom: 0,
              paddingBottom: 'calc(20px + var(--safe-bottom))',
              left: 0,
              zIndex: 60,
              overflowY: 'auto',
              transform: open ? 'translateX(0)' : 'translateX(-100%)',
              transition: 'transform 0.2s ease',
              boxShadow: open ? '0 0 24px rgba(0,0,0,0.5)' : 'none',
            }
          : {}),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: collapsed && !isNarrow ? 'center' : 'space-between', padding: '0 6px 16px', gap: 6 }}>
        {(!collapsed || isNarrow) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px' }}>
            <img src={techdeskMark} alt="" width={21} height={20} style={{ display: 'block', flexShrink: 0 }} />
            <div className="td-display" style={{ color: COLOR.textPrimary, fontSize: 16, letterSpacing: '0.08em' }}>
              TechDesk
            </div>
          </div>
        )}
        {!isNarrow && (
          <button
            onClick={onToggleCollapse}
            className="td-focusable"
            title={collapsed ? 'Expand menu' : 'Collapse menu to icons'}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu to icons'}
            style={{ background: 'transparent', border: 'none', color: COLOR.textSubtle, cursor: 'pointer', display: 'flex', padding: 4 }}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        )}
      </div>
      {(!collapsed || isNarrow) && <ShowSwitcher shows={shows} currentShowId={currentShowId} setCurrentShowId={setCurrentShowId} />}
      <nav aria-label="Sections" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {groups.map((group, gi) => (
        <div key={group.label} role="group" aria-label={group.label} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {collapsed && !isNarrow ? (
            gi > 0 && <div aria-hidden="true" style={{ borderTop: `1px solid ${COLOR.line}`, margin: '6px 8px' }} />
          ) : (
            <div className="td-mono" style={{ color: COLOR.textSubtle, fontSize: 12, letterSpacing: '0.06em', textTransform: 'uppercase', padding: gi > 0 ? '12px 10px 4px' : '6px 10px 4px' }}>
              {group.label}
            </div>
          )}
      {group.ids.map((id) => {
        const item = NAV_ITEMS[id];
        const Icon = item.icon;
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            onClick={() => { setActive(item.id); if (onClose) onClose(); }}
            className="td-focusable"
            title={collapsed && !isNarrow ? item.label : undefined}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: collapsed && !isNarrow ? 'center' : 'flex-start',
              gap: 10,
              overflow: 'hidden',
              padding: collapsed && !isNarrow ? '9px 0' : '9px 10px',
              borderRadius: 3,
              border: 'none',
              background: isActive ? COLOR.card : 'transparent',
              color: isActive ? COLOR.amber : COLOR.textMuted,
              cursor: 'pointer',
              textAlign: 'left',
              borderLeft: isActive ? `2px solid ${COLOR.amber}` : '2px solid transparent',
            }}
          >
            <Icon size={15} strokeWidth={1.75} style={{ flexShrink: 0 }} />
            {(!collapsed || isNarrow) && (
              <span className="td-body" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{item.label}</span>
            )}
          </button>
        );
        })}
        </div>
      ))}
      </nav>

        <div style={{ flex: 1 }} />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 10, borderTop: `1px solid ${COLOR.line}` }}>
          <button onClick={() => { if (onClose) onClose(); onChangeCompany(); }} className="td-focusable" title={collapsed && !isNarrow ? 'Change company' : undefined} style={footerButton}>
            <Building2 size={15} strokeWidth={1.75} style={{ flexShrink: 0 }} />
            {(!collapsed || isNarrow) && <span className="td-body" style={{ fontSize: 13 }}>Change company</span>}
          </button>
          <button onClick={onSignOut} className="td-focusable" title={collapsed && !isNarrow ? 'Sign out' : undefined} style={footerButton}>
            <LogOut size={15} strokeWidth={1.75} style={{ flexShrink: 0 }} />
            {(!collapsed || isNarrow) && <span className="td-body" style={{ fontSize: 13 }}>Sign out</span>}
          </button>
        </div>
    </div>
  );
}
// ---------------------------------------------------------------------------
// CLOCK
// ---------------------------------------------------------------------------
export function HouseClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const time = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const date = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <div style={{ textAlign: 'right' }}>
      <div className="td-mono" style={{ fontSize: 18, color: COLOR.textPrimary, letterSpacing: '0.03em' }}>{time}</div>
      <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.05em' }}>{date.toUpperCase()}</div>
    </div>
  );
}
// ---------------------------------------------------------------------------
// MAIN APP
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// SHOW GATE — the front door. Open the app, pick what you're working on,
// then every module downstream already knows.
// ---------------------------------------------------------------------------
export function NoShowSelected({ shows, setCurrentShowId, label }) {
  const listed = shows.filter((s) => !isStruck(s));
  return (
    <div>
      <StubPanel label={`Select a show to view its ${label}`} hint="Pick a production from the switcher at the top of the sidebar, or create one on the Dashboard. Everything except the company rosters and Settings is scoped to one show. Struck shows are under Past shows on the Dashboard." />
      {listed.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16, maxWidth: 420 }}>
          {listed.map((s) => {
            const meta = statusMetaFor(s);
            return (
              <button
                key={s.id}
                onClick={() => setCurrentShowId(s.id)}
                className="td-focusable"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: COLOR.card,
                  border: `1px solid ${COLOR.line}`,
                  borderRadius: 4,
                  padding: '10px 14px',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <span className="td-body" style={{ fontSize: 13, color: COLOR.textPrimary }}>{s.title}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={meta.cls} style={{ width: 7, height: 7, borderRadius: '50%', background: meta.color, display: 'inline-block' }} />
                  <span className="td-mono" style={{ fontSize: 12, color: meta.color }}>{meta.label.toUpperCase()}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
