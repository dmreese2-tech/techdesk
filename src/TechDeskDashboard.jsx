import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Menu, Plus, Layers, Star } from 'lucide-react';
// Requires two extra dependencies not used elsewhere in this file:
//   npm install pdfjs-dist pdf-lib
// pdfjs-dist renders the uploaded script to a canvas so cues can be placed
// with real pixel coordinates; pdf-lib writes those placements into a new
// PDF for export. Both run entirely client-side — nothing is uploaded
// anywhere. Session data (everything below) is now persisted locally in
// this browser via IndexedDB — see the PERSISTENCE section.
// pdf.js and pdf-lib live in Script.jsx, which is the only module that
// renders or writes a PDF. They were left here by the split of the original
// monolith, unused — except for the worker line, which ran *after*
// Script.jsx set its own and quietly put the CDN path back. Last write won,
// so bundling the worker had no effect until this went.
import { loadOrgData, saveShows, acceptShowModule, savePeople, scheduleSignUp, scheduleWithdraw, viewAsSnapshot, loadAvailability, saveAvailabilityRow, deleteAvailabilityRow, saveInventory, saveCueSheets, saveSettings, subscribeToOrgChanges, deleteShowFiles } from './persistence.js';
import { supabase, setViewAsBlock } from './supabaseClient.js';
import { isSaveClash } from './rowWrites.js';
import { ViewAsPicker, ViewAsBanner, PhoneFrame } from './ViewAs.jsx';
import { clearViewAs, readPhoneFrame, maskContacts, readViewAs, stateFromSnapshot, writePhoneFrame, writeViewAs, READ_ONLY_NOTICE } from './viewAs.js';
import { CharactersPanel } from './Characters.jsx';
import { TopBar } from './TopBar.jsx';
import { ClaimBanner } from './Claim.jsx';
import { ReadOnlyGate, PermissionDeniedToast, SECTION_MODULE } from './ReadOnly.jsx';
import { NoProductions } from './NoProductions.jsx';
import { loadMyPermissions } from './permissions.js';

// ---------------------------------------------------------------------------
// PERSISTENCE — two stores, doing two different jobs.
//
// Shared production data (shows, rosters, inventory, cue sheets,
// settings) lives in Supabase — a real Postgres database, shared by every
// signed-in member of the org, with row-level security so one company's
// data is never visible to another's (see supabase/schema.sql). That's
// src/persistence.js; loadOrgData/saveShows/etc. are imported above.
//
// Per-device session state — which show THIS device is currently looking
// at, which identity THIS device is signed in as for the callboard — stays
// in IndexedDB, local to this browser only. Syncing those across every
// device would mean one person's phone dictates what show everyone else's
// screen jumps to, which is wrong. IndexedDB over localStorage for the
// same reason as before: it doesn't block the main thread and has real
// headroom if this ever needs to cache more locally (e.g. offline support).
//
// One complication shows up on both sides of this: the two taxonomies
// (departments and cast types) store a lucide-react ICON COMPONENT as part
// of each entry, and a React component reference can't be JSON-serialized
// — it would silently vanish on save, whether to IndexedDB or Postgres. So
// both are serialized as label-only maps, and rehydrated by re-attaching
// each entry's original icon (for the built-in categories) or a
// taxonomy-appropriate fallback icon (for anything a user added later) —
// the same fallback the taxonomy editors already use when creating a new
// entry, so behavior doesn't change, only where the icon comes from.
//
// It used to be six. Staff areas, band sections, inventory categories and cue
// departments were four other descriptions of the same departments; they are
// derived from `departments` now and never stored separately.
// ---------------------------------------------------------------------------
const IDB_NAME = 'techdesk-db';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;
const AUTOSAVE_DEBOUNCE_MS = 600;

function idbOpen() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB is not available in this browser/context.'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Icon-bearing taxonomy <-> plain-JSON conversion.
// Taxonomies are stored label-only because a lucide icon component is not
// JSON. A department also carries a cue prefix, a colour and whether it keeps
// stock, so an entry is written as { label, cue?, color?, stock? } — and read
// back tolerating both the bare string and the { label, color } form that older
// rows still hold, since a taxonomy that throws on old data takes the app with
// it. Everything but `label` is optional in both directions.
function serializeTaxonomy(map) {
  return Object.fromEntries(
    Object.entries(map).map(([key, entry]) => {
      if (!entry) return [key, ''];
      const extras = {};
      if (entry.cue) extras.cue = entry.cue;
      if (entry.color) extras.color = entry.color;
      if (typeof entry.stock === 'boolean') extras.stock = entry.stock;
      return [key, Object.keys(extras).length ? { label: entry.label, ...extras } : entry.label];
    })
  );
}
function deserializeTaxonomy(initialMap, fallbackIcon, labelMap) {
  const result = {};
  Object.entries(labelMap || {}).forEach(([key, stored]) => {
    const bare = typeof stored === 'string';
    const initial = initialMap[key] || {};
    const label = bare ? stored : stored?.label;
    const cue = bare ? initial.cue : stored?.cue ?? initial.cue;
    const color = bare ? initial.color : stored?.color || initial.color;
    const stock = bare ? initial.stock : stored?.stock ?? initial.stock;
    result[key] = {
      label,
      icon: initial.icon || fallbackIcon,
      ...(cue ? { cue } : {}),
      ...(color ? { color } : {}),
      ...(typeof stock === 'boolean' ? { stock } : {}),
    };
  });
  return result;
}

// Diff-and-sync a collection against Supabase: whatever's in `items` gets
// upserted, and whatever disappeared since the last successful sync gets
// deleted server-side. The ref starts at null (not yet seeded) so the very
// first run right after hydration never mistakes "we just loaded this from
// the DB" for "everything was just deleted."
// Locally-originated writes, tracked so the realtime subscription can tell the
// echo of our own save apart from a genuine edit made somewhere else. Module
// level rather than a ref: every synced collection in this window shares it.
const localWrites = { inFlight: 0, lastFinishedAt: 0 };
const SELF_ECHO_QUIET_MS = 2500;
const CLASH_NOTE = "Someone else changed this a moment ago, so you're seeing their version.";
function localWriteRecent() {
  return localWrites.inFlight > 0 || Date.now() - localWrites.lastFinishedAt < SELF_ECHO_QUIET_MS;
}

// Postgres says 42501 for a row-level security refusal; PostgREST passes the
// code straight through. Anything else is a genuine fault and keeps the old
// quiet flag, because "check your connection" is not the same message as
// "this isn't yours to edit".
function isPermissionDenial(error) {
  return error?.code === '42501' || /row-level security|permission denied/i.test(error?.message || '');
}

// Saves one list after it changes. The save itself works out which rows were
// added, changed or removed since the last load or save (rowDiff.js), so an
// untouched list writes nothing and a removed row is deleted by its id alone.
// A save that fails for any other reason (the connection, the server) calls
// onFailed and keeps the screen: the rows that didn't save stay unsaved in
// the tracker, so bumping retryToken writes them again.
function useSyncedCollection(hydrated, items, saveFn, setLastSavedAt, onFailed, onDenied, onClash, remoteSyncRef, retryToken, onSaved) {
  useEffect(() => {
    if (!hydrated) return undefined;
    // This change is the server's own answer replacing our state wholesale
    // (the realtime refetch below), not something a person did in the UI.
    // The load already took the same rows as the baseline, so a save here
    // would find nothing to write; skip it outright all the same, so a fetch
    // that came back short can never be read as "the user deleted these".
    if (remoteSyncRef?.current) return undefined;
    const timeout = setTimeout(() => {
      localWrites.inFlight += 1;
      Promise.resolve()
        .then(() => saveFn(items))
        .then(() => {
          setLastSavedAt(new Date());
          if (onSaved) onSaved();
        })
        .catch((error) => {
          if (isSaveClash(error) && onClash) {
            onClash(error);
            return;
          }
          if (isPermissionDenial(error) && onDenied) {
            onDenied(error);
            return;
          }
          onFailed(error);
        })
        .finally(() => {
          localWrites.inFlight -= 1;
          localWrites.lastFinishedAt = Date.now();
        });
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, items, retryToken]);
}

// ---------------------------------------------------------------------------
// DESIGN TOKENS
// ---------------------------------------------------------------------------
import { COLOR, FONTS } from './theme.jsx';
import { Sidebar, HouseClock, NoShowSelected, useIsNarrow } from './Shell.jsx';
import { ShowCard, GetStarted, EditShowForm, NewShowForm } from './ProductionBoard.jsx';
import { ScriptModule } from './Script.jsx';
import { ScenesModule } from './Scenes.jsx';
import { SettingsModule } from './Settings.jsx';
import { CrewModule } from './Crew.jsx';
import { ActorsModule, StaffModule, MusiciansModule } from './People.jsx';
import { SetModule } from './Set.jsx';
import { ChoreographyModule } from './Choreography.jsx';
import { ScheduleModule, ScheduleViewSwitch, myPersonIdsFor } from './Schedule.jsx';
import { AudioModule } from './Audio.jsx';
import { RunOfShowModule } from './RunOfShow.jsx';
import { InventoryModule } from './Inventory.jsx';
import { PropsModule } from './Props.jsx';
import { CostumesModule } from './Costumes.jsx';
import { LinksModule } from './Links.jsx';
import { AvailabilityModule } from './Availability.jsx';
import CrewHome from './CrewHome.jsx';
import OfflineCalls from './OfflineCalls.jsx';
import { OrgTimezoneContext } from './orgContext.js';
import { DEFAULT_TIMEZONE } from './ics.js';
import { crewBuckets, isCrewOnly, LIMITED_HIDDEN_SECTIONS, snapshotFromBuckets } from './crewHome.js';
import { clearSnapshot, loadSnapshot, saveSnapshot } from './pwa.js';
import { StubPanel } from './ui.jsx';
import { SaveProblemBanner, UndoToast } from './SaveNotices.jsx';
import { deniedText } from './saveProblem.js';
import { putBack, putBackInCueSheets, putBackInShows, removalMessage, removedFrom, removedFromCueSheets, removedFromShows } from './undoRemovals.js';


// ---------------------------------------------------------------------------
// DATA MODEL — this is the shape the rest of the app (crew, inventory, run
// sheets) will hang off of. Kept intentionally plain so it can later be
// swapped for a real API/store without touching the components below.
// ---------------------------------------------------------------------------
import { STAGES, STAGE_LABELS, STATUS_META, TODAY_STR, isStruck, showStage, stageFields, withoutShowAssignments, seedShows, INITIAL_DEPARTMENTS, INITIAL_DEPARTMENT_ORDER, seedCrew, INITIAL_CAST_TYPES, INITIAL_CAST_TYPE_ORDER, seedActors, seedStaff, seedMusicians, seedInventory, cueDepartments, stockDepartments, orderFor, positionNames, seedCueSheets, absorbLegacyCalls, seedVenues, seedLocations, seedInstruments } from './shared.jsx';




// ---------------------------------------------------------------------------
// NEW PRODUCTION FORM (inline, minimal)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// EDIT PRODUCTION FORM — the same fields as the add form, plus the three that
// used to be write-once (director, phase, status). Opens from the pencil on a
// production card.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// MEMBERS — everyone with an account who can sign in and see this company's
// data. Deliberately separate from the Crew/Actors/Musicians/Staff rosters:
// those are people you schedule, these are people who log in.
//
// Emails live in auth.users, which the client can't read directly, so this
// goes through the org_members_list() SECURITY DEFINER function, which only
// returns rows for an org the caller actually belongs to.
// ---------------------------------------------------------------------------
// Section ids, kept here so the URL hash can be validated against them. The
// sidebar builds its own list with labels and icons from the same ids.
const SECTION_IDS = [
  'dashboard', 'schedule', 'availability', 'scenes', 'characters', 'crew', 'actors', 'musicians', 'staff',
  'choreography', 'costumes', 'props', 'audio', 'inventory', 'set',
  'runofshow', 'script', 'links', 'settings',
];






































































export default function TechDeskDashboard({ orgId, onSignOut, onChangeCompany }) {
  const [editingShowId, setEditingShowId] = useState(null);
  // Which section you're on lives in the URL hash, so a refresh — or a bookmark,
  // or opening a second tab — lands you back where you were instead of dumping
  // you on the dashboard.
  const [active, setActive] = useState(() => {
    const fromHash = window.location.hash.replace('#', '');
    return SECTION_IDS.includes(fromHash) ? fromHash : 'dashboard';
  });

  useEffect(() => {
    if (window.location.hash.replace('#', '') !== active) {
      window.history.replaceState(null, '', `#${active}`);
    }
  }, [active]);

  useEffect(() => {
    const onHashChange = () => {
      const id = window.location.hash.replace('#', '');
      setActive(SECTION_IDS.includes(id) ? id : 'dashboard');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [shows, setShows] = useState(seedShows);
  const [filter, setFilter] = useState('all');
  const [showForm, setShowForm] = useState(false);
  const [crew, setCrew] = useState(seedCrew);
  const [currentUserId, setCurrentUserId] = useState(null);
  const [actors, setActors] = useState(seedActors);
  const [currentActorId, setCurrentActorId] = useState(null);
  const [staff, setStaff] = useState(seedStaff);
  const [currentStaffId, setCurrentStaffId] = useState(null);
  const [musicians, setMusicians] = useState(seedMusicians);
  const [currentMusicianId, setCurrentMusicianId] = useState(null);
  const [inventory, setInventory] = useState(seedInventory);
  const [cueSheets, setCueSheets] = useState(seedCueSheets);
  const [venues, setVenues] = useState(seedVenues);
  // Company-level job titles for crew, band and staff, so the same position
  // reads the same way on every show instead of being retyped per assignment.
  const [positions, setPositions] = useState({ crew: [], musician: [], staff: [] });
  // The company's own logo, kept as a small data URL on org_settings so it
  // travels with the company rather than the browser that uploaded it.
  const [orgLogo, setOrgLogo] = useState('');
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  // Settings are the company's vocabulary and are admin-only from Phase 4 on.
  // Without this, every non-admin's debounced settings save would 403 on
  // loop and light up the persistence warning for something they never did.
  const [realIsAdmin, setIsAdmin] = useState(null);
  // What this person may write, resolved by the database rather than
  // recomputed here — see docs/permissions.md. Null until it has been asked.
  const [realCanWrite, setCanWrite] = useState(null);
  // Directors and producers manage the roster without being admins.
  const [realCanManageRoster, setCanManageRoster] = useState(false);
  // The roster entry this account is linked to, if any. Undefined until asked,
  // null if the account isn't linked to anybody.
  const [realMe, setMe] = useState(undefined);
  // The signed-in auth user, kept so Schedule can find every roster record
  // linked to this account. `me` is a single people_view row; someone linked
  // as crew AND as cast has two, and both get called separately.
  const [realAuthUserId, setAuthUserId] = useState(null);

  // VIEW AS — an administrator looks at the app the way one member does.
  // The five values above are the SIGNED-IN account's; the ones the rest of
  // this component reads (isAdmin, canWrite, canManageRoster, me, authUserId)
  // are those, or the viewed member's while this is on. Read-only: every write
  // is refused underneath (writeGuard.js), and the autosave hooks are switched
  // off so nothing is even attempted. See supabase/32-view-as.sql.
  const [viewAs, setViewAs] = useState(() => readViewAs(orgId));
  const [viewAsState, setViewAsState] = useState(null);
  const [viewAsError, setViewAsError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [phoneView, setPhoneView] = useState(() => readPhoneFrame());
  // Until the account is known NOT to be an admin, assume the target should be
  // honoured, so no write can slip out in the moment before the answer lands.
  const viewing = !!viewAs && realIsAdmin !== false;
  const vs = viewing ? viewAsState : null;
  const isAdmin = viewing ? (vs ? vs.isAdmin : null) : realIsAdmin;
  const canWrite = viewing ? (vs ? vs.canWrite : null) : realCanWrite;
  const canManageRoster = viewing ? (vs ? vs.canManageRoster : false) : realCanManageRoster;
  const me = viewing ? (vs ? vs.me : undefined) : realMe;
  const authUserId = viewing ? (vs ? vs.authUserId : null) : realAuthUserId;
  // Set during render on purpose: it must be on before any child effect can
  // run, and assigning the same value twice does nothing.
  setViewAsBlock(viewing ? READ_ONLY_NOTICE : null);
  // Which Schedule view is on. Lifted out of ScheduleModule so the switch
  // can render above the read-only gate — see ScheduleViewSwitch.
  const [scheduleView, setScheduleView] = useState('list');
  const [deniedMessage, setDeniedMessage] = useState('');
  // On a phone the rail is a drawer over the content rather than a column
  // beside it; on a desktop it stays put and this flag is ignored.


  const isNarrow = useIsNarrow();
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('td-nav-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const toggleNavCollapsed = () => {
    setNavCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('td-nav-collapsed', next ? '1' : '0');
      } catch {
        // Private browsing: the choice just won't survive a reload.
      }
      return next;
    });
  };

  // Growing the window back past the breakpoint leaves the drawer stranded
  // open behind a rail that's now permanent, so close it.
  useEffect(() => {
    if (!isNarrow) setNavOpen(false);
  }, [isNarrow]);
  const [locations, setLocations] = useState(seedLocations);
  const [instruments, setInstruments] = useState(seedInstruments);
  const [departments, setDepartments] = useState(INITIAL_DEPARTMENTS);
  const [departmentOrder, setDepartmentOrder] = useState(INITIAL_DEPARTMENT_ORDER);
  const [castTypes, setCastTypes] = useState(INITIAL_CAST_TYPES);
  const [castTypeOrder, setCastTypeOrder] = useState(INITIAL_CAST_TYPE_ORDER);
  const [currentShowId, setCurrentShowId] = useState(null);

  // The four lists that used to be their own state are views of `departments`
  // now. Derived, not stored: there is one department list, and a module that
  // wants the cue departments asks for the departments that call cues.
  const cueDepts = useMemo(() => cueDepartments(departments, departmentOrder), [departments, departmentOrder]);
  const inventoryCategories = useMemo(() => stockDepartments(departments, departmentOrder), [departments, departmentOrder]);
  const inventoryCategoryOrder = useMemo(() => Object.keys(inventoryCategories), [inventoryCategories]);
  // The pit is one department; the chairs inside it are positions. Musicians
  // group under Band rather than under a section list of their own.
  const bandDepartments = useMemo(
    () => (departments.band ? { band: departments.band } : departments),
    [departments]
  );
  const bandDepartmentOrder = useMemo(() => orderFor(bandDepartments, departmentOrder), [bandDepartments, departmentOrder]);

  const [hydrated, setHydrated] = useState(false);
  // True for the render(s) produced by the realtime refetch replacing shows/
  // crew/actors/staff/musicians/inventory in one shot. Read by every
  // useSyncedCollection below so that a server-driven replacement can never
  // be diffed against and turned into a delete. See useSyncedCollection.
  const remoteSyncRef = useRef(false);
  // The realtime refresh, for a save that found someone else's newer edit.
  const refetchRef = useRef(null);
  // persistenceError: the company's data could not be loaded at all, so the
  // screen would show the demo seed; the offline call sheet takes over.
  // saveProblem: a save or a refresh failed after a good load. The screen
  // stays as it is, with a banner that names what didn't save and retries.
  const [persistenceError, setPersistenceError] = useState(false);
  const [saveProblem, setSaveProblem] = useState(null); // { kind: 'save' | 'refresh', what }
  const [retryToken, setRetryToken] = useState(0);
  const [undoOffer, setUndoOffer] = useState(null); // { id, message, restore }
  const [, setLastSavedAt] = useState(null);

  // Load this org's shared data from Supabase once, on mount. `currentShowId`
  // and the four `currentXId` sign-in values are deliberately NOT part of
  // this — those describe what THIS device is looking at / signed in as,
  // and syncing them across every device would mean one person's phone
  // dictates what show everyone else's screen jumps to. Those five stay in
  // IndexedDB, local to this device only, same mechanism as before.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await loadOrgData(orgId);
        if (cancelled) return;
        // Calls used to be their own table. Anything still there is folded
        // into the schedule entry it belongs to on read, so a company that has
        // not run migration 22 yet still sees its callboard — in the schedule,
        // where it now lives. Idempotent: once 22 has run, data.calls is empty
        // and this is a no-op.
        setShows(absorbLegacyCalls(data.shows, data.calls));
        setCrew(data.crew);
        setActors(data.actors);
        setStaff(data.staff);
        setMusicians(data.musicians);
        setInventory(data.inventory);
        setCueSheets(data.cueSheets);
        setVenues(data.settings.venues.length ? data.settings.venues : seedVenues);
        setLocations(data.settings.locations.length ? data.settings.locations : seedLocations);
        setInstruments(data.settings.instruments.length ? data.settings.instruments : seedInstruments);
        setPositions(data.settings.positions || { crew: [], musician: [], staff: [] });
        setOrgLogo(data.settings.logoUrl || '');
        setTimezone(data.settings.timezone || DEFAULT_TIMEZONE);
        supabase.auth.getUser().then(({ data: u }) => {
          if (!u?.user) return;
          setAuthUserId(u.user.id);
          supabase
            .from('org_members')
            .select('tier')
            .eq('org_id', orgId)
            .eq('user_id', u.user.id)
            .maybeSingle()
            .then(({ data: m }) => setIsAdmin(m?.tier === 'admin'));
          supabase
            .from('people_view')
            .select('id, name, assignments')
            .eq('org_id', orgId)
            .eq('user_id', u.user.id)
            .maybeSingle()
            .then(({ data: person }) => setMe(person || null));
        });
        supabase.rpc('can_manage_roster', { check_org_id: orgId }).then(({ data }) => setCanManageRoster(!!data));
        loadMyPermissions(orgId)
          .then(setCanWrite)
          .catch(() => {
            // If the permission tables can't be read, assume nothing and let
            // the database do the refusing. Better a greyed-out section than
            // a form that silently discards work.
            setCanWrite({ byShow: {}, inventoryCategories: new Set() });
        });
        // orderFor, not the stored order as-is: the merge added six departments
        // to companies whose department_order still lists the original seven,
        // and an order that doesn't mention a department would hide it from
        // every roster and picker in the app.
        const loadedDepartments = deserializeTaxonomy(INITIAL_DEPARTMENTS, Layers, Object.keys(data.settings.departments).length ? data.settings.departments : serializeTaxonomy(INITIAL_DEPARTMENTS));
        setDepartments(loadedDepartments);
        setDepartmentOrder(orderFor(loadedDepartments, data.settings.departmentOrder.length ? data.settings.departmentOrder : INITIAL_DEPARTMENT_ORDER));
        const loadedCastTypes = deserializeTaxonomy(INITIAL_CAST_TYPES, Star, Object.keys(data.settings.castTypes).length ? data.settings.castTypes : serializeTaxonomy(INITIAL_CAST_TYPES));
        setCastTypes(loadedCastTypes);
        setCastTypeOrder(orderFor(loadedCastTypes, data.settings.castTypeOrder.length ? data.settings.castTypeOrder : INITIAL_CAST_TYPE_ORDER));

        const local = (await idbGet('deviceState')) || {};
        // Fall back to the first production rather than none. A new account on
        // a new machine has no device state, and landing on "no show selected"
        // makes a working app look broken.
        const known = (data.shows || []).some((sh) => sh.id === local.currentShowId);
        setCurrentShowId(known ? local.currentShowId : (data.shows[0] ? data.shows[0].id : null));
        setCurrentUserId(local.currentUserId ?? null);
        setCurrentActorId(local.currentActorId ?? null);
        setCurrentStaffId(local.currentStaffId ?? null);
        setCurrentMusicianId(local.currentMusicianId ?? null);
      } catch (err) {
        if (!cancelled) setPersistenceError(true);
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  // Last-active heartbeat — the People table's "last login" column used to
  // read straight from Supabase auth, which only moves when a brand new
  // session is created. A tab left open all day renews its session from the
  // refresh token without ever creating one, so someone actively working
  // showed as "last seen" whenever they last actually signed in, days
  // earlier. This bumps a plain timestamp instead, on a schedule cheap
  // enough to just leave running: once as soon as the app is up, then every
  // few minutes for as long as the tab stays open. See
  // supabase/23-members-last-activity.sql and touch_member_activity — it
  // no-ops harmlessly (and silently) on a company that hasn't run that
  // migration yet.
  useEffect(() => {
    if (!orgId) return undefined;
    // supabase-js's rpc() builder is a thenable, not a real Promise — it has
    // .then but not .catch, and calling .catch on it throws. It also doesn't
    // reject on a database error; that comes back as { error } inside the
    // resolved value, which this silently ignores — a company that hasn't
    // run supabase/23-members-last-activity.sql yet just gets a no-op here.
    const touch = () => { supabase.rpc('touch_member_activity', { check_org_id: orgId }).then(() => {}); };
    touch();
    const interval = setInterval(touch, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [orgId]);

  // Realtime — when anyone else on the team changes shared data, refetch
  // and replace local state. Simple "go get the truth again" rather than
  // patching individual fields client-side, which is much easier to get
  // subtly wrong against nested JSONB.
  //
  // Supabase also delivers the echo of our OWN writes here, and a wholesale
  // replace on that echo silently eats any edit made between the local patch
  // and the debounced save landing: you change one field, the refetch puts
  // the pre-edit row back, and the save that follows writes the reverted
  // copy — updated_at moves, the value doesn't. So skip the refetch while a
  // local save is in flight or has just finished, and re-arm it for after
  // the quiet period so a genuine edit from another device still lands.
  useEffect(() => {
    if (!hydrated) return undefined;
    let retry;
    const refetch = () => {
      loadOrgData(orgId)
        .then((data) => {
          // Set before any of the six setX calls below, so every
          // useSyncedCollection sees it on the render this produces and
          // treats the replacement as a resync, never a delete.
          remoteSyncRef.current = true;
          setShows(absorbLegacyCalls(data.shows, data.calls));
          setCrew(data.crew);
          setActors(data.actors);
          setStaff(data.staff);
          setMusicians(data.musicians);
          setInventory(data.inventory);
          setCueSheets(data.cueSheets);
          setSaveProblem((p) => (p && p.kind === 'refresh' ? null : p));
        })
        .catch(() => setSaveProblem((p) => p || { kind: 'refresh' }));
    };
    const requestRefetch = () => {
      if (localWriteRecent()) {
        clearTimeout(retry);
        retry = setTimeout(requestRefetch, SELF_ECHO_QUIET_MS);
        return;
      }
      refetch();
    };
    // A save that found someone else's newer edit asks for the same refresh.
    refetchRef.current = requestRefetch;
    const unsubscribe = subscribeToOrgChanges(orgId, requestRefetch);
    return () => {
      clearTimeout(retry);
      refetchRef.current = null;
      unsubscribe();
    };
  }, [hydrated, orgId]);

  // Availability (migration 26). Its own state and its own load, deliberately
  // outside loadOrgData and the synced-collection machinery: it belongs to a
  // person rather than a show, every write is an explicit save from the
  // Availability screen, and a database that has not run the migration must
  // leave the rest of the app untouched. `ready: false` means "table absent".
  const [availability, setAvailability] = useState({ rows: [], ready: null });
  useEffect(() => {
    if (!hydrated) return undefined;
    // Re-read on the two screens that show it, so a stage manager sees an
    // answer that came in since they last looked, without a realtime channel.
    if (active !== 'availability' && active !== 'schedule' && availability.ready !== null) return undefined;
    let cancelled = false;
    loadAvailability(orgId)
      .then((res) => { if (!cancelled) setAvailability(res); })
      .catch(() => { if (!cancelled) setAvailability((prev) => ({ rows: prev.rows, ready: prev.ready === null ? false : prev.ready })); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, orgId, active]);

  // People who can edit nothing get the crew home (open calls, my calls,
  // availability) instead of the manager's dashboard. They can still open the
  // full app from the Me tab; that choice lasts for the browser session.
  const [fullApp, setFullApp] = useState(() => {
    try { return window.sessionStorage.getItem('td-full-app') === '1'; } catch { return false; }
  });
  const chooseFullApp = (on) => {
    setFullApp(on);
    try { window.sessionStorage.setItem('td-full-app', on ? '1' : '0'); } catch { /* private mode: lasts until reload */ }
  };
  const crewOnly = isCrewOnly({ isAdmin, canWrite, canManageRoster });
  const hiddenSections = crewOnly ? LIMITED_HIDDEN_SECTIONS : undefined;
  useEffect(() => {
    if (hiddenSections && hiddenSections.includes(active)) setActive('dashboard');
  }, [hiddenSections, active]);
  // Hydration finishes before the permission answers arrive. Without waiting,
  // crew would see the manager's dashboard for a moment and then be switched
  // to their own view. Wait for both answers, but never longer than a few
  // seconds: if one never comes, the familiar dashboard is the safe fallback.
  const [permsWaited, setPermsWaited] = useState(false);
  useEffect(() => {
    if (!hydrated) return undefined;
    const t = setTimeout(() => setPermsWaited(true), 4000);
    return () => clearTimeout(t);
  }, [hydrated]);
  const permsPending = hydrated && !permsWaited && (isAdmin === null || canWrite === null);

  // Keep a small copy of a crew member's upcoming calls on the device, so they
  // can still read them with no signal. Only for crew-only accounts, only from
  // real loaded data (never the demo seed after a failed load), and removed
  // the moment the account turns out to be something else.
  const permsKnown = isAdmin !== null && canWrite !== null;
  useEffect(() => {
    if (!hydrated || !permsKnown || persistenceError || viewing) return;
    if (!crewOnly) { clearSnapshot(); return; }
    if (!authUserId) return;
    const personIds = myPersonIdsFor({ crew, actors, staff, musicians }, authUserId);
    const { mine } = crewBuckets({ shows, personIds, todayStr: TODAY_STR });
    saveSnapshot(snapshotFromBuckets({ mine, personName: me?.name || '', userId: authUserId, orgId, nowIso: new Date().toISOString(), personIds }));
  }, [hydrated, permsKnown, persistenceError, viewing, crewOnly, authUserId, shows, crew, actors, staff, musicians, me, orgId]);
  const writesOn = hydrated && !viewing;
  // The database hides other people's contact details from this member; the
  // admin's own reads do not, so strip them here while viewing as someone.
  useEffect(() => {
    if (!viewing || !vs) return;
    setCrew((l) => maskContacts(l, 'crew', vs));
    setActors((l) => maskContacts(l, 'actor', vs));
    setStaff((l) => maskContacts(l, 'staff', vs));
    setMusicians((l) => maskContacts(l, 'musician', vs));
  }, [viewing, vs, crew, actors, staff, musicians]);

  // Ask the database what the viewed member may do. Only once the signed-in
  // account is confirmed an admin (the database refuses anyone else anyway).
  useEffect(() => {
    if (viewAs && realIsAdmin === false) { clearViewAs(); setViewAs(null); setViewAsState(null); }
  }, [viewAs, realIsAdmin]);
  useEffect(() => {
    if (!viewAs || realIsAdmin !== true || !orgId) return undefined;
    let cancelled = false;
    setViewAsState(null);
    setViewAsError('');
    viewAsSnapshot(orgId, viewAs.userId)
      .then((snap) => {
        if (cancelled) return;
        const next = stateFromSnapshot(snap);
        setViewAsState(next);
        writeViewAs({ orgId, userId: viewAs.userId, label: next.label });
      })
      .catch((err) => {
        if (cancelled) return;
        // Could not look them up (left the company, migration not run): say so
        // and drop back to the admin's own view rather than stay on a blank one.
        clearViewAs();
        setViewAs(null);
        setViewAsError(err?.message || 'That member could not be viewed.');
      });
    return () => { cancelled = true; };
    // Look the member up again only when a different one is picked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewAs?.userId, realIsAdmin, orgId]);

  function startViewAs(row) {
    const target = { orgId, userId: row.userId, label: row.label, inFrame: false };
    writeViewAs(target);
    setPickerOpen(false);
    setViewAsState(null);
    setViewAs(target);
    // They start where a member would: their own home, not the admin's section.
    chooseFullApp(false);
    setActive('dashboard');
  }
  function exitViewAs() {
    clearViewAs();
    // A reload, not a state reset: it puts back exactly what the admin had and
    // discards anything clicked while viewing, so nothing from the viewed
    // member's screen can linger in the admin's.
    window.location.reload();
  }
  function togglePhoneView() {
    const on = !phoneView;
    writePhoneFrame(on);
    setPhoneView(on);
  }
  const inFrame = !!viewAs?.inFrame;
  const viewAsBanner = viewing ? (
    <ViewAsBanner
      state={vs}
      label={viewAs.label}
      loading={!vs}
      inFrame={inFrame}
      phone={phoneView}
      canPhone={!isNarrow}
      onPhone={togglePhoneView}
      onChange={() => setPickerOpen(true)}
      onExit={exitViewAs}
    />
  ) : null;
  const withViewAs = (node) =>
    viewing || pickerOpen || viewAsError ? (
      <>
        {viewAsBanner}
        {viewAsError && !viewing && (
          <div role="alert" className="td-body" style={{ background: COLOR.card, color: COLOR.amber, fontSize: 13, padding: '8px 14px', borderBottom: `1px solid ${COLOR.line}` }}>
            {viewAsError}
          </div>
        )}
        {node}
        {pickerOpen && <ViewAsPicker orgId={orgId} onPick={startViewAs} onClose={() => setPickerOpen(false)} />}
      </>
    ) : node;

  // If the server can't be reached at all, the data on screen is the demo seed:
  // show the saved copy instead of pretending that is the company's schedule.
  const offlineCopy = useMemo(() => (persistenceError ? loadSnapshot() : null), [persistenceError]);

  async function handleSaveAvailability(row) {
    const saved = await saveAvailabilityRow(orgId, row);
    setAvailability((prev) => ({
      ready: true,
      rows: prev.rows.some((r) => r.id === saved.id) ? prev.rows.map((r) => (r.id === saved.id ? saved : r)) : [...prev.rows, saved],
    }));
    return saved;
  }
  async function handleDeleteAvailability(id) {
    await deleteAvailabilityRow(id);
    setAvailability((prev) => ({ ...prev, rows: prev.rows.filter((r) => r.id !== id) }));
  }
  // Same test migration 26 applies in the database, so the person picker only
  // appears for people it will actually work for: an admin, or anyone who can
  // write the schedule on at least one show. The database is the one that decides.
  const canManageAvailability =
    isAdmin === true || Object.values(canWrite?.byShow || {}).some((mods) => mods.has('schedule'));

  // Per-device session state (not shared) — still IndexedDB, still debounced.
  useEffect(() => {
    if (!hydrated) return undefined;
    const timeout = setTimeout(() => {
      idbSet('deviceState', { currentShowId, currentUserId, currentActorId, currentStaffId, currentMusicianId }).catch(() => {});
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [hydrated, currentShowId, currentUserId, currentActorId, currentStaffId, currentMusicianId]);

  // Shared production data — each collection syncs independently, and each
  // diffs against what it saved last time so removed rows actually get
  // deleted server-side instead of quietly sticking around forever.
  // Whether the section on screen is editable. Unknown counts as editable so
  // nothing flashes grey while the answer is still in flight; the database is
  // the one that actually refuses, and this only spares people the surprise.
  const sectionModule = SECTION_MODULE[active] || null;
  const sectionWritable = (() => {
    if (active === 'settings') return isAdmin !== false || canManageRoster;
    if (!sectionModule) return true;
    if (canWrite === null) return true;
    if (active === 'inventory') return canWrite.inventoryCategories.size > 0;
    // No show picked yet — which is where every new person starts, because the
    // selection lives on the device, not the account. Permissions are answered
    // per production, so there is no question to answer here; gating on it
    // silently locked new users, admins included, out of the whole app.
    if (!currentShowId) return true;
    return !!canWrite.byShow[currentShowId]?.has(sectionModule);
  })();

  // The guards in the database say why in plain words; deniedText shows
  // theirs and falls back to a general line for Postgres's own refusals.
  const reportDenied = React.useCallback((error) => setDeniedMessage(deniedText(error)), []);
  // Somebody else saved the same row after this screen loaded it. Their
  // version stays, this one's other changes still saved, and the screen
  // refreshes to show theirs.
  const reportClash = React.useCallback(() => {
    setDeniedMessage(CLASH_NOTE);
    refetchRef.current?.();
  }, []);
  // One banner for every save that failed. Two different lists failing name
  // neither, since the banner can only say so much.
  const saveFailed = React.useCallback(
    (what) => () => setSaveProblem((p) => (p && p.kind === 'save' && p.what !== what ? { kind: 'save', what: null } : { kind: 'save', what })),
    []
  );
  const saveWorked = React.useCallback(
    (what) => () => setSaveProblem((p) => (p && p.kind === 'save' && p.what === what ? null : p)),
    []
  );
  const failShows = useMemo(() => saveFailed('productions'), [saveFailed]);
  const failCrew = useMemo(() => saveFailed('the crew list'), [saveFailed]);
  const failActors = useMemo(() => saveFailed('the cast list'), [saveFailed]);
  const failStaff = useMemo(() => saveFailed('the staff list'), [saveFailed]);
  const failMusicians = useMemo(() => saveFailed('the musicians list'), [saveFailed]);
  const failInventory = useMemo(() => saveFailed('stock'), [saveFailed]);
  useSyncedCollection(writesOn, shows, (items) => saveShows(items, orgId), setLastSavedAt, failShows, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('productions'));
  useSyncedCollection(writesOn, crew, (items) => savePeople('crew', items, orgId), setLastSavedAt, failCrew, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('the crew list'));
  useSyncedCollection(writesOn, actors, (items) => savePeople('actor', items, orgId), setLastSavedAt, failActors, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('the cast list'));
  useSyncedCollection(writesOn, staff, (items) => savePeople('staff', items, orgId), setLastSavedAt, failStaff, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('the staff list'));
  useSyncedCollection(writesOn, musicians, (items) => savePeople('musician', items, orgId), setLastSavedAt, failMusicians, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('the musicians list'));
  useSyncedCollection(writesOn, inventory, (items) => saveInventory(items, orgId), setLastSavedAt, failInventory, reportDenied, reportClash, remoteSyncRef, retryToken, saveWorked('stock'));

  const retrySaves = React.useCallback(() => {
    if (saveProblem && saveProblem.kind === 'refresh') refetchRef.current?.();
    setSaveProblem(null);
    setRetryToken((t) => t + 1);
  }, [saveProblem]);
  // Coming back online is the usual fix, so try again then without a tap.
  useEffect(() => {
    if (!saveProblem) return undefined;
    window.addEventListener('online', retrySaves);
    return () => window.removeEventListener('online', retrySaves);
  }, [saveProblem, retrySaves]);

  // Undo for removals: see undoRemovals.js. Compares each list with how it was
  // on the last render and offers to put back what a person took out. Declared
  // before the effect below that clears remoteSyncRef, so a refresh from the
  // server (which can drop rows someone else deleted) never offers Undo.
  const listsBefore = useRef(null);
  useEffect(() => {
    const now = { shows, crew, actors, staff, musicians, inventory, cueSheets, writesOn };
    const before = listsBefore.current;
    listsBefore.current = now;
    // The load replaces the demo seed in the same render that turns writes
    // on, and leaving view-as replaces the lists too; neither is a removal.
    if (!before || !before.writesOn || !writesOn || remoteSyncRef.current) return;
    const offers = [];
    removedFromShows(before.shows, shows).forEach((r) => {
      offers.push({ message: removalMessage(r.gone, r.noun), restore: () => setShows((l) => putBackInShows(l, r)) });
    });
    removedFromCueSheets(before.cueSheets, cueSheets).forEach((r) => {
      offers.push({ message: removalMessage(r.gone, 'cue'), restore: () => setCueSheets((l) => putBackInCueSheets(l, r)) });
    });
    [
      ['crew', setCrew, 'crew member'],
      ['actors', setActors, 'cast member'],
      ['staff', setStaff, 'staff member'],
      ['musicians', setMusicians, 'musician'],
      ['inventory', setInventory, 'item'],
    ].forEach(([key, set, noun]) => {
      // Someone moved to another list (crew to staff, say) wasn't removed.
      const stillHere = new Set(['crew', 'actors', 'staff', 'musicians'].flatMap((k) => (now[k] || []).map((x) => x.id)));
      const gone = removedFrom(before[key], now[key]).filter((g) => key === 'inventory' || !stillHere.has(g.item.id));
      if (gone.length) offers.push({ message: removalMessage(gone, noun), restore: () => set((l) => putBack(l, gone)) });
    });
    if (offers.length === 0) return;
    // One change removes from one list. If somehow it touched several, one
    // Undo puts them all back.
    setUndoOffer({
      id: Date.now(),
      message: offers.length === 1 ? offers[0].message : `Removed items from ${offers.length} lists.`,
      restore: () => offers.forEach((o) => o.restore()),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shows, crew, actors, staff, musicians, inventory, cueSheets]);
  // Runs after all six hooks above on the same render (hook effects fire in
  // declaration order), so by the time this clears the flag every one of them
  // has already seen it and resynced instead of diffing. Ordinary local edits
  // never touch this ref at all — it only ever gets set by the refetch above.
  useEffect(() => {
    remoteSyncRef.current = false;
  }, [shows, crew, actors, staff, musicians, inventory, cueSheets]);

  // Cue sheets: keyed by show, replaced wholesale per show on change —
  // simpler and safe since only one department is ever editing a given
  // show's cue sheet at a time in practice.
  useEffect(() => {
    if (!writesOn) return undefined;
    const timeout = setTimeout(() => {
      // Only the shows whose cues changed since they were loaded or last
      // saved. This effect also runs on the load and on every refresh after
      // someone else's edit, and those must write nothing.
      localWrites.inFlight += 1;
      saveCueSheets(cueSheets, orgId)
        .then((written) => { if (written) setLastSavedAt(new Date()); saveWorked('the cue sheet')(); })
        .catch((error) => {
          if (isSaveClash(error)) return reportClash(error);
          if (isPermissionDenial(error)) return reportDenied(error);
          return saveFailed('the cue sheet')();
        })
        .finally(() => {
          localWrites.inFlight -= 1;
          localWrites.lastFinishedAt = Date.now();
        });
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writesOn, cueSheets, orgId, retryToken]);

  // Org settings — venues, locations, instruments, and every taxonomy —
  // one row, always upserted.
  useEffect(() => {
    if (!writesOn || isAdmin !== true) return undefined;
    const timeout = setTimeout(() => {
      saveSettings(
        {
          venues, locations, instruments, positions, logoUrl: orgLogo, timezone,
          departments: serializeTaxonomy(departments), departmentOrder,
          castTypes: serializeTaxonomy(castTypes), castTypeOrder,
        },
        orgId
      )
        .then(() => { setLastSavedAt(new Date()); saveWorked('company settings')(); })
        .catch((error) => (isPermissionDenial(error) ? reportDenied(error) : saveFailed('company settings')()));
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    retryToken,
    writesOn, isAdmin, orgId, venues, locations, instruments, positions, orgLogo, timezone,
    departments, departmentOrder, castTypes, castTypeOrder,
  ]);


  // The schedule is the source of truth, and now the only record — Calls was a
  // second table describing the same events, kept loosely in sync by matching
  // the entry's label against a template. Editing an entry is just editing the
  // show.
  function updateShowSchedule(showId, newSchedule) {
    setShows((prev) => prev.map((s) => (s.id === showId ? { ...s, schedule: newSchedule } : s)));
  }

  // Sign-ups are the one schedule write a person without a schedule grant is
  // allowed to make, so they go through a security definer RPC rather than the
  // ordinary show_items path (migration 24). The RPC returns the updated
  // entry; applying it via remoteSyncRef is what stops the autosave hook from
  // turning round and trying to re-save a row this user cannot write, which
  // would fail RLS and toast at somebody who did nothing wrong.
  //
  // Errors are rethrown rather than swallowed: the Schedule module shows them
  // inline next to the button that caused them, which the debounced autosave
  // could never do.
  function applyScheduleEntry(showId, entryData) {
    if (!entryData) return;
    remoteSyncRef.current = true;
    setShows((prev) =>
      prev.map((s) => {
        if (s.id !== showId) return s;
        const schedule = (s.schedule || []).map((e) => (e.id === entryData.id ? entryData : e));
        // The database already holds this entry; the next schedule save
        // shouldn't write it back.
        acceptShowModule(showId, 'schedule', schedule, orgId);
        return { ...s, schedule };
      })
    );
  }

  async function handleSignUp(showId, entryId, slotId, personId, from, to) {
    const updated = await scheduleSignUp(orgId, showId, entryId, slotId, personId, from, to);
    applyScheduleEntry(showId, updated);
  }

  async function handleWithdraw(showId, entryId, slotId, signupId) {
    const updated = await scheduleWithdraw(orgId, showId, entryId, slotId, signupId);
    applyScheduleEntry(showId, updated);
  }

  // The board shows the shows still in progress. Struck shows wait under
  // Past shows, where they can be brought back.
  const filtered = useMemo(() => {
    if (filter === 'all') return shows.filter((s) => !isStruck(s));
    if (filter === 'past') return shows.filter((s) => isStruck(s));
    return shows.filter((s) => showStage(s) === filter);
  }, [shows, filter]);

  const pastCount = shows.filter((s) => isStruck(s)).length;
  const filters = [
    { id: 'all', label: 'All' },
    ...STAGES.filter((p) => p !== 'struck').map((p) => ({ id: p, label: STAGE_LABELS[p] })),
    { id: 'past', label: `Past shows${pastCount ? ` (${pastCount})` : ''}` },
  ];

  // One way to change a show, for the Edit form and the card's stage buttons.
  // A show that is struck while you are working on it hands over to the next
  // show still in progress, so the menu doesn't stay on a finished show.
  function saveShow(showId, patch) {
    setShows((prev) => prev.map((s) => (s.id === showId ? { ...s, ...patch } : s)));
    if (showId === currentShowId && patch.status === 'dark') {
      const nextShow = shows.find((s) => s.id !== showId && !isStruck(s));
      if (nextShow) setCurrentShowId(nextShow.id);
    }
  }
  // Deleting a show: its files first (while the show still exists for the
  // storage rules to check), then the show itself, whose rows in the database
  // go with it. Everyone's assignments to it go too. Asked for in the Edit
  // form, which says what goes with it.
  async function deleteShow(show) {
    await deleteShowFiles(orgId, show.id);
    setShows((prev) => prev.filter((s) => s.id !== show.id));
    // The roster guard only lets an admin change every entry (35-roster-guard),
    // so for anyone else the positions stay on the people, pointing at a show
    // that no longer exists, where nothing shows them.
    if (isAdmin) {
      setCrew((l) => withoutShowAssignments(l, show.id));
      setActors((l) => withoutShowAssignments(l, show.id));
      setStaff((l) => withoutShowAssignments(l, show.id));
      setMusicians((l) => withoutShowAssignments(l, show.id));
      setInventory((l) => withoutShowAssignments(l, show.id));
    }
    setCueSheets((sheets) => {
      if (!sheets || !(show.id in sheets)) return sheets;
      const rest = { ...sheets };
      delete rest[show.id];
      return rest;
    });
    setEditingShowId(null);
    if (show.id === currentShowId) {
      const nextShow = shows.find((s) => s.id !== show.id && !isStruck(s)) || shows.find((s) => s.id !== show.id);
      setCurrentShowId(nextShow ? nextShow.id : null);
    }
  }

  const currentShow = shows.find((s) => s.id === currentShowId) || null;
  const headerConfig = {
    dashboard: { eyebrow: 'PRODUCTION BOARD', title: `${shows.filter((s) => !isStruck(s)).length} Active Productions` },
    schedule: currentShow
      ? {
          eyebrow: `SCHEDULE — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.schedule || []).length} Entr${(currentShow.schedule || []).length === 1 ? 'y' : 'ies'} on the Calendar`,
        }
      : { eyebrow: 'SCHEDULE', title: 'No Show Selected' },
    scenes: currentShow
      ? {
          eyebrow: `SCENES — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.acts || []).length} Act${(currentShow.acts || []).length === 1 ? '' : 's'}, ${(currentShow.acts || []).reduce((sum, a) => sum + (a.scenes || []).length, 0)} Scenes`,
        }
      : { eyebrow: 'SCENES', title: 'No Show Selected' },
    characters: currentShow
      ? {
          eyebrow: `CHARACTERS — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.characters || []).length} Character${(currentShow.characters || []).length === 1 ? '' : 's'}`,
        }
      : { eyebrow: 'CHARACTERS', title: 'No Show Selected' },
    crew: { eyebrow: 'CREW ROSTER', title: `${crew.length} Crew Members` },
    actors: { eyebrow: 'CAST LIST', title: `${actors.length} Cast Members` },
    musicians: { eyebrow: 'THE BAND', title: `${musicians.length} Musicians` },
    staff: { eyebrow: 'PRODUCTION STAFF', title: `${staff.length} Staff Members` },
    choreography: currentShow
      ? {
          eyebrow: `CHOREOGRAPHY — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.choreography || []).length} Number${(currentShow.choreography || []).length === 1 ? '' : 's'} Blocked`,
        }
      : { eyebrow: 'CHOREOGRAPHY', title: 'No Show Selected' },
    costumes: currentShow
      ? {
          eyebrow: `COSTUMES — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.costumes || []).length} Costume Need${(currentShow.costumes || []).length === 1 ? '' : 's'} Logged`,
        }
      : { eyebrow: 'COSTUMES', title: 'No Show Selected' },
    props: currentShow
      ? {
          eyebrow: `PROPS — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.props || []).length} Prop Need${(currentShow.props || []).length === 1 ? '' : 's'} Logged`,
        }
      : { eyebrow: 'PROPS', title: 'No Show Selected' },
    audio: currentShow
      ? {
          eyebrow: `AUDIO PROFILE — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.soundEffects || []).length} Sound Effect${(currentShow.soundEffects || []).length === 1 ? '' : 's'} Logged`,
        }
      : { eyebrow: 'AUDIO PROFILE', title: 'No Show Selected' },
    inventory: { eyebrow: 'STOCK ROOM', title: `${inventory.length} Tracked Items` },
    set: currentShow
      ? {
          eyebrow: `SET — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.setPieces || []).length} Piece${(currentShow.setPieces || []).length === 1 ? '' : 's'} on the Build List`,
        }
      : { eyebrow: 'SET', title: 'No Show Selected' },
    runofshow: currentShow
      ? {
          eyebrow: `CALLING SCRIPT — ${currentShow.title.toUpperCase()}`,
          title: `${(cueSheets[currentShowId] || []).filter((c) => !c.fired).length} Cues Remaining`,
        }
      : { eyebrow: 'CALLING SCRIPT', title: 'No Show Selected' },
    script: currentShow
      ? {
          eyebrow: `SCRIPT — ${currentShow.title.toUpperCase()}`,
          title: currentShow.script ? `${(currentShow.script.markers || []).length} Cues Placed` : 'No Script Uploaded',
        }
      : { eyebrow: 'SCRIPT', title: 'No Show Selected' },
    links: currentShow
      ? {
          eyebrow: `LINKS — ${currentShow.title.toUpperCase()}`,
          title: `${(currentShow.links || []).length} Link${(currentShow.links || []).length === 1 ? '' : 's'} on File`,
        }
      : { eyebrow: 'LINKS', title: 'No Show Selected' },
    availability: { eyebrow: 'AVAILABILITY', title: "When You Can and Can't Work" },
    settings: { eyebrow: 'SHOP SETTINGS', title: 'Board Configuration' },
  };
  const header = headerConfig[active] || headerConfig.dashboard;

  // Taken off every show. The account still works and they're still a member —
  // there is simply nothing assigned to them, so there is nothing to show.
  //
  // Three guards, and all three matter. Admins never see it, because running
  // the company is not the same as being cast in it. Anyone whose account
  // isn't linked to a roster entry never sees it either — `me === null` is
  // "we don't know who you are", not "you have no work", and treating those
  // the same would lock out every member who hasn't claimed themselves yet.
  // And it waits for the answer rather than guessing while it loads.
  const onNoProductions =
    isAdmin === false && me && (me.assignments || []).length === 0;

  if (hydrated && onNoProductions) {
    return withViewAs(<NoProductions personName={me.name} onSignOut={onSignOut} />);
  }

  if (hydrated && persistenceError && offlineCopy && offlineCopy.orgId === orgId) {
    return <OfflineCalls snapshot={offlineCopy} reason="unreachable" onRetry={() => window.location.reload()} />;
  }

  if (!hydrated || permsPending) {
    return withViewAs(
      <div style={{ minHeight: 'var(--app-min-h)', background: COLOR.void, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {FONTS}
        <div className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle, letterSpacing: '0.08em' }}>
          LOADING SAVED DATA…
        </div>
      </div>
    );
  }

  // Phone view: the app, in a 390px window, so the narrow layout is the real
  // one. Only from the outer window; the frame itself renders normally.
  if (viewing && phoneView && !inFrame && !isNarrow && vs) {
    return withViewAs(
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'var(--app-min-h)', background: COLOR.void }}>
        {FONTS}
        <PhoneFrame userId={viewAs.userId} />
      </div>
    );
  }

  if (crewOnly && !fullApp) {
    return (
      <OrgTimezoneContext.Provider value={timezone}>
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'var(--app-min-h)', background: COLOR.void }}>
        {FONTS}
        {viewAsBanner}
        {pickerOpen && <ViewAsPicker orgId={orgId} onPick={startViewAs} onClose={() => setPickerOpen(false)} />}
        <TopBar orgId={orgId} section="crew" orgLogo={orgLogo} viewingAs={viewing} />
        {!viewing && <ClaimBanner orgId={orgId} />}
        <CrewHome
          shows={shows}
          rosters={{ crew, actors, staff, musicians }}
          venues={venues}
          inventory={inventory}
          taxonomies={{ castTypes: castTypes || {}, castTypeOrder: castTypeOrder || [], departments: departments || {}, departmentOrder: departmentOrder || [] }}
          me={me}
          myUserId={authUserId}
          availability={availability.ready === false ? null : availability.rows}
          onSaveAvailability={handleSaveAvailability}
          onDeleteAvailability={handleDeleteAvailability}
          orgId={orgId}
          viewingAs={viewing}
          onSignUp={handleSignUp}
          onWithdraw={handleWithdraw}
          onOpenFullApp={() => chooseFullApp(true)}
          onSignOut={onSignOut}
          onChangeCompany={onChangeCompany}
        />
      </div>
      </OrgTimezoneContext.Provider>
    );
  }

  return (
    <OrgTimezoneContext.Provider value={timezone}>
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'var(--app-min-h)', background: COLOR.void }}>
      {FONTS}
      {viewAsBanner}
      {pickerOpen && <ViewAsPicker orgId={orgId} onPick={startViewAs} onClose={() => setPickerOpen(false)} />}
      <TopBar orgId={orgId} section={active} orgLogo={orgLogo} viewingAs={viewing} onViewAs={realIsAdmin === true && !viewing ? () => setPickerOpen(true) : undefined} />
      {crewOnly && (
        <button
          type="button"
          className="td-focusable"
          onClick={() => chooseFullApp(false)}
          style={{ background: COLOR.panel, color: COLOR.amber, border: 'none', borderBottom: `1px solid ${COLOR.line}`, minHeight: 44, fontSize: 13, cursor: 'pointer', textAlign: 'left', padding: '0 16px' }}
        >
          ← Back to crew view
        </button>
      )}
      {!viewing && <ClaimBanner orgId={orgId} />}
      <PermissionDeniedToast message={deniedMessage} kind={deniedMessage === CLASH_NOTE ? 'clash' : undefined} onDismiss={() => setDeniedMessage('')} />
      <SaveProblemBanner problem={saveProblem} onRetry={retrySaves} />
      <UndoToast offer={undoOffer} onDone={() => setUndoOffer(null)} />
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
      <Sidebar
        hiddenSections={hiddenSections}
        active={active}
        setActive={setActive}
        shows={shows}
        currentShowId={currentShowId}
        setCurrentShowId={setCurrentShowId}
        onSignOut={onSignOut}
        onChangeCompany={onChangeCompany}
        isNarrow={isNarrow}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        collapsed={navCollapsed}
        onToggleCollapse={toggleNavCollapsed}
      />

      {isNarrow && navOpen && (
        <div
          onClick={() => setNavOpen(false)}
          aria-hidden="true"
          style={{ position: 'fixed', top: 'calc(var(--safe-top) + var(--topbar-h))', left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.55)', zIndex: 55 }}
        />
      )}

      <div style={{ flex: 1, padding: isNarrow ? '16px 16px 32px' : '24px 32px', overflowY: 'auto', minWidth: 0 }} className="td-scrollbar">
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isNarrow ? 18 : 26, gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
            {isNarrow && (
              <button
                onClick={() => setNavOpen(true)}
                className="td-focusable"
                aria-label="Open menu"
                aria-expanded={navOpen}
                style={{ background: 'transparent', border: `1px solid ${COLOR.line}`, borderRadius: 3, color: COLOR.textMuted, padding: '7px 9px', cursor: 'pointer', display: 'flex', flexShrink: 0 }}
              >
                <Menu size={18} />
              </button>
            )}
            <div style={{ minWidth: 0 }}>
            <div className="td-mono" style={{ fontSize: 12, color: COLOR.blueprint, letterSpacing: '0.1em', marginBottom: 6 }}>
              {header.eyebrow}
            </div>
            <h1 className="td-display" style={{ fontSize: 28, color: COLOR.textPrimary, letterSpacing: '0.02em', margin: 0 }}>
              {header.title}
            </h1>
            </div>
          </div>
          {!isNarrow && <HouseClock />}
        </div>

        {/* Above the gate on purpose: choosing a view is reading, not editing,
            and the people who need Show My Calls are the ones without a
            schedule grant. Inside the gate this pill would be visible and dead. */}
        {active === 'schedule' && currentShow && (
          <ScheduleViewSwitch view={scheduleView} setView={setScheduleView} />
        )}

        <ReadOnlyGate writable={sectionWritable} module={sectionModule} admin={active === 'settings'}>
        {active === 'dashboard' && (
          <>
            <GetStarted
              onGo={setActive}
              hasShow={!!currentShow}
              steps={[
                { label: 'Set up the company', target: 'settings', done: venues.length > 0, note: 'Places and their addresses, storage locations, instruments, and the department, cast and cue vocabularies every picker pulls from.' },
                { label: 'Build your company rosters', target: 'crew', done: crew.length + actors.length + musicians.length + staff.length > 0, note: 'Crew, actors, musicians and staff live at company level once — you assign them to individual shows later.' },
                { label: 'Create the production', target: 'dashboard', done: shows.length > 0, note: 'New production, with its venue and opening date. Everything below hangs off the show you are working on.' },
                { label: 'Enter the scene list', target: 'scenes', done: (currentShow?.acts?.length || 0) > 0, note: 'Acts, scenes and musical numbers. Choreography, costumes, props and cues all reference this, so it comes first.' },
                { label: 'Build the character list', target: 'characters', done: (currentShow?.characters?.length || 0) > 0, note: 'The roles in the show, ticked into the scenes they appear in. Actors get cast into these, and costumes and props hang off them, so it precedes casting.' },
                { label: 'Lay out the schedule', target: 'schedule', done: (currentShow?.schedule?.length || 0) > 0, note: 'Load-in, rehearsals, tech week, performances and strike. Each entry is also its call sheet — where it is, who is called, which positions still need bodies, and what gear comes out.' },
                { label: 'Assign people to the show', target: 'crew', done: [...crew, ...actors, ...musicians, ...staff].some((p) => (p.assignments || []).some((a) => a.showId === currentShow?.id)), note: 'Cast actors into characters; crew, band and staff into positions from Settings. The audio plot and the schedule both read these.' },
                { label: 'Work the design lists', target: 'costumes', done: ((currentShow?.costumes?.length || 0) + (currentShow?.props?.length || 0) + (currentShow?.setPieces?.length || 0)) > 0, note: 'Costumes, props and set pieces — tied to actor and scene, tracked from needs-building through acquired.' },
                { label: 'Stock and pull inventory', target: 'inventory', done: inventory.length > 0, note: 'What the shop owns, what it cost, and which show has it. Tech-week overlaps between productions get flagged.' },
                { label: 'Upload the script', target: 'script', done: !!currentShow?.script, note: 'Then click the page where each cue actually falls, and export an annotated copy.' },
                { label: 'Build the run of show', target: 'runofshow', done: (cueSheets?.[currentShow?.id]?.length || 0) > 0, note: 'The calling script cue by cue, numbered per department — LX 1 and SND 1 are independent.' },
                { label: 'Check the audio plot', target: 'audio', done: false, note: 'Mic, DI and playback channels, generated from your cast and band assignments. Read it last, once the rest is in.' },
              ]}
            />

            {/* Controls */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {filters.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFilter(f.id)}
                    className="td-focusable"
                    style={{
                      background: filter === f.id ? COLOR.amber : 'transparent',
                      color: filter === f.id ? COLOR.void : COLOR.textMuted,
                      border: `1px solid ${filter === f.id ? COLOR.amber : COLOR.line}`,
                      borderRadius: 20,
                      padding: '5px 14px',
                      fontSize: 12,
                      fontFamily: "'Inter', sans-serif",
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setShowForm((v) => !v)}
                className="td-focusable"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  background: 'transparent',
                  color: COLOR.amber,
                  border: `1px solid ${COLOR.amber}`,
                  borderRadius: 3,
                  padding: '7px 14px',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <Plus size={14} /> New production
              </button>
            </div>

            {showForm && (
              <NewShowForm
                venues={venues}
                onAdd={(show) => {
                  setShows((prev) => [show, ...prev]);
                  setShowForm(false);
                }}
                onClose={() => setShowForm(false)}
              />
            )}

        {/* Grid */}
            {filtered.length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
                {filtered.map((show) => (show.id === editingShowId ? (
                  // The form takes the card's place, so it opens where it was tapped.
                  <EditShowForm
                    key={show.id}
                    show={show}
                    venues={venues}
                    onSave={(patch) => {
                      saveShow(show.id, patch);
                      setEditingShowId(null);
                    }}
                    onClose={() => setEditingShowId(null)}
                    onDelete={() => deleteShow(show)}
                    cueCount={(cueSheets[show.id] || []).length}
                  />
                ) : (
                  <ShowCard
                    key={show.id}
                    show={show}
                    isCurrent={show.id === currentShowId}
                    onEdit={() => setEditingShowId(show.id)}
                    onStage={(stage) => saveShow(show.id, stageFields(stage))}
                    onSetCurrent={() => setCurrentShowId(show.id)}
                  />
                )))}
              </div>
            ) : (
              filter === 'past'
                ? <StubPanel label="No past shows" hint="A show lands here once it is struck. Strike one from its card when the run is over." />
                : <StubPanel label="No productions at this stage" hint="No production is at this stage right now. Switch the filter above, or move a show along with the button on its card." />
            )}

            {/* Legend */}
            <div style={{ display: 'flex', gap: 20, marginTop: 28, paddingTop: 16, borderTop: `1px solid ${COLOR.line}` }}>
              {Object.entries(STATUS_META).map(([key, meta]) => (
                <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: meta.color, display: 'inline-block' }} />
                  <span className="td-mono" style={{ fontSize: 12, color: COLOR.textSubtle }}>{meta.label}</span>
                </div>
              ))}
            </div>
          </>
        )}

        {active === 'availability' && (
          <AvailabilityModule
            rows={availability.rows}
            ready={availability.ready !== false}
            rosters={{ crew, actors, staff, musicians }}
            shows={shows}
            currentShow={currentShow}
            myUserId={authUserId}
            canManage={canManageAvailability}
            onSave={handleSaveAvailability}
            onDelete={handleDeleteAvailability}
          />
        )}

        {active === 'schedule' &&
          (currentShow ? (
            <ScheduleModule
              show={currentShow}
              rosters={{ crew, actors, staff, musicians }}
              venues={venues}
              inventory={inventory}
              setInventory={setInventory}
              slotOptions={{
                // positionNames, not the raw lists: since the department merge
                // a position is { name, dept }, and every other picker in the
                // app unwraps it here. Passing the objects straight through
                // renders one as a React child and takes the page out.
                crew: positionNames(positions.crew),
                staff: positionNames(positions.staff),
                musician: positionNames(positions.musician),
                actor: (currentShow?.characters || []).map((c) => c.name),
              }}
              onScheduleChange={updateShowSchedule}
              onSignUpRequest={handleSignUp}
              onWithdrawRequest={handleWithdraw}
              view={scheduleView}
              myUserId={authUserId}
              availability={availability.ready ? availability.rows : null}
              allShows={shows}
              canEdit={sectionWritable}
              CAST_TYPES={castTypes}
              CAST_TYPE_ORDER={castTypeOrder}
              DEPARTMENTS={departments}
              DEPARTMENT_ORDER={departmentOrder}
              setShows={setShows}
            />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="schedule" />
          ))}

        {active === 'scenes' &&
          (currentShow ? (
            <ScenesModule show={currentShow} actors={actors} setShows={setShows} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="scene list" />
          ))}

        {active === 'characters' &&
          (currentShow ? (
            <CharactersPanel show={currentShow} setShows={setShows} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="character list" />
          ))}

        {active === 'crew' && (
          <CrewModule show={currentShow} shows={shows} crew={crew} setCrew={setCrew} currentUserId={currentUserId} setCurrentUserId={setCurrentUserId} DEPARTMENTS={departments} DEPARTMENT_ORDER={departmentOrder} positions={positionNames(positions.crew)} />
        )}
        {active === 'actors' && (
          <ActorsModule show={currentShow} shows={shows} actors={actors} setActors={setActors} currentUserId={currentActorId} setCurrentUserId={setCurrentActorId} CAST_TYPES={castTypes} CAST_TYPE_ORDER={castTypeOrder} characters={currentShow?.characters || []} />
        )}
        {active === 'musicians' && (
          <MusiciansModule show={currentShow} shows={shows} musicians={musicians} setMusicians={setMusicians} currentUserId={currentMusicianId} setCurrentUserId={setCurrentMusicianId} MUSIC_SECTIONS={bandDepartments} MUSIC_SECTION_ORDER={bandDepartmentOrder} positions={positionNames(positions.musician)} />
        )}
        {active === 'staff' && (
          <StaffModule show={currentShow} shows={shows} staff={staff} setStaff={setStaff} currentUserId={currentStaffId} setCurrentUserId={setCurrentStaffId} STAFF_AREAS={departments} STAFF_AREA_ORDER={departmentOrder} positions={positionNames(positions.staff)} />
        )}
        {active === 'choreography' &&
          (currentShow ? (
            <ChoreographyModule show={currentShow} actors={actors} setShows={setShows} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="choreography" />
          ))}
        {active === 'costumes' &&
          (currentShow ? (
            <CostumesModule show={currentShow} actors={actors} inventory={inventory} locations={locations} setShows={setShows} characters={currentShow?.characters || []} orgId={orgId} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="costume needs" />
          ))}
        {active === 'props' &&
          (currentShow ? (
            <PropsModule show={currentShow} actors={actors} inventory={inventory} locations={locations} setShows={setShows} characters={currentShow?.characters || []} orgId={orgId} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="prop needs" />
          ))}
        {active === 'audio' &&
          (currentShow ? (
            <AudioModule show={currentShow} actors={actors} musicians={musicians} setShows={setShows} CAST_TYPE_ORDER={castTypeOrder} MUSIC_SECTIONS={departments} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="audio profile" />
          ))}
        {active === 'inventory' && <InventoryModule show={currentShow} shows={shows} inventory={inventory} setInventory={setInventory} locations={locations} INVENTORY_CATEGORIES={inventoryCategories} INVENTORY_CATEGORY_ORDER={inventoryCategoryOrder} />}
        {active === 'set' &&
          (currentShow ? (
            <SetModule show={currentShow} inventory={inventory} setInventory={setInventory} locations={locations} setShows={setShows} INVENTORY_CATEGORIES={inventoryCategories} INVENTORY_CATEGORY_ORDER={inventoryCategoryOrder} orgId={orgId} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="build list" />
          ))}
        {active === 'runofshow' &&
          (currentShow ? (
            <RunOfShowModule show={currentShow} cueSheets={cueSheets} setCueSheets={setCueSheets} CUE_DEPTS={cueDepts} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="run of show" />
          ))}
        {active === 'script' &&
          (currentShow ? (
            <ScriptModule show={currentShow} orgId={orgId} cueSheets={cueSheets} setShows={setShows} CUE_DEPTS={cueDepts} canEdit={sectionWritable} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="script" />
          ))}
        {active === 'links' &&
          (currentShow ? (
            <LinksModule show={currentShow} setShows={setShows} />
          ) : (
            <NoShowSelected shows={shows} setCurrentShowId={setCurrentShowId} label="links" />
          ))}
        {active === 'settings' && (
          <SettingsModule
            roster={{ crew, actor: actors, staff, musician: musicians }}
            show={currentShow}
            venues={venues}
            setVenues={setVenues}
            locations={locations}
            setLocations={setLocations}
            DEPARTMENTS={departments}
            setDEPARTMENTS={setDepartments}
            DEPARTMENT_ORDER={departmentOrder}
            setDEPARTMENT_ORDER={setDepartmentOrder}
            CAST_TYPES={castTypes}
            setCAST_TYPES={setCastTypes}
            CAST_TYPE_ORDER={castTypeOrder}
            setCAST_TYPE_ORDER={setCastTypeOrder}
            orgId={orgId}
            isAdmin={isAdmin}
            positions={positions}
            setPositions={setPositions}
            orgLogo={orgLogo}
            setOrgLogo={setOrgLogo}
            timezone={timezone}
            setTimezone={setTimezone}
          />
        )}
        </ReadOnlyGate>
      </div>
      </div>
    </div>
    </OrgTimezoneContext.Provider>
  );
}
