import React, { useMemo, useState } from 'react';
import { CalendarCheck, CalendarDays, Download, Hand, LayoutGrid, LogOut, UserCircle } from 'lucide-react';
import { COLOR } from './theme.jsx';
import { TODAY_STR, formatShortDate, formatTime12h } from './shared.jsx';
import CalendarSubscribe from './CalendarSubscribe.jsx';
import { ScheduleEntryCard, myPersonIdsFor, myRolesForEntry } from './Schedule.jsx';
import { AvailabilityModule } from './Availability.jsx';
import { StubPanel } from './ui.jsx';
import { crewBuckets, shouldNudgeInstall, whenLabel } from './crewHome.js';
import { dismissNudge, nudgeDismissed, useInstall } from './pwa.js';

// ---------------------------------------------------------------------------
// CREW HOME — what someone who runs no part of the schedule sees on their phone.
//
// Four tabs, bottom of the screen where a thumb reaches:
//
//   Open calls    short-handed calls across every show, soonest first
//   My calls      what you are on, across every show
//   Availability  your conflicts, and the days you're free
//   Me            who the app thinks you are, and the way out
//
// Nothing here is new data: the cards are the same call sheets the Schedule
// uses, and sign-up goes through the same RPC. What changes is the question
// being asked — "what's coming, what's short" rather than "which show?".
// Everyone who can edit something still gets the full dashboard, and anyone
// here can open it from the Me tab.
// ---------------------------------------------------------------------------

const TABS = [
  { id: 'open', label: 'Open calls', icon: Hand },
  { id: 'mine', label: 'My calls', icon: CalendarDays },
  { id: 'availability', label: 'Availability', icon: CalendarCheck },
  { id: 'me', label: 'Me', icon: UserCircle },
];

const TAB_BAR_HEIGHT = 60;

const meBtn = {
  display: 'flex', alignItems: 'center', gap: 10, minHeight: 48, padding: '0 14px',
  background: COLOR.card, color: COLOR.textPrimary, border: `1px solid ${COLOR.lineBright}`,
  borderRadius: 4, fontSize: 14, cursor: 'pointer', fontFamily: "'Inter', sans-serif", textAlign: 'left',
};

function TabBar({ tab, setTab, openCount }) {
  return (
    <nav
      aria-label="Crew navigation"
      style={{
        position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 50,
        background: COLOR.panel, borderTop: `1px solid ${COLOR.line}`,
        display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {TABS.map(({ id, label, icon: Icon }) => {
        const on = tab === id;
        return (
          <button
            key={id}
            type="button"
            className="td-focusable"
            aria-current={on ? 'page' : undefined}
            onClick={() => setTab(id)}
            style={{
              minHeight: TAB_BAR_HEIGHT, background: 'transparent', border: 'none', cursor: 'pointer',
              color: on ? COLOR.amber : COLOR.textMuted, position: 'relative',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
              borderTop: `2px solid ${on ? COLOR.amber : 'transparent'}`,
            }}
          >
            <Icon size={20} aria-hidden />
            <span className="td-body" style={{ fontSize: 12 }}>{label}</span>
            {id === 'open' && openCount > 0 && (
              <span
                className="td-mono"
                aria-label={`${openCount} open`}
                style={{ position: 'absolute', top: 6, left: '50%', marginLeft: 10, minWidth: 18, height: 18, borderRadius: 9, padding: '0 5px', background: COLOR.signal, color: COLOR.void, fontSize: 11, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {openCount > 99 ? '99+' : openCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

// The one thing worth seeing on every tab: when you are next needed.
function NextUp({ next, onOpen }) {
  if (!next) return null;
  const { entry, show } = next;
  const when = whenLabel(entry.date, TODAY_STR);
  return (
    <button
      type="button"
      className="td-focusable"
      onClick={onOpen}
      aria-label={`Next call: ${entry.label || 'Call'}, ${formatShortDate(entry.date)} ${formatTime12h(entry.time)}, ${show.title}. Open my calls.`}
      style={{ display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', background: COLOR.card, border: `1px solid ${COLOR.line}`, borderLeft: `3px solid ${COLOR.amber}`, borderRadius: 4, padding: '10px 12px', marginBottom: 16, minHeight: 44 }}
    >
      <div className="td-mono" style={{ fontSize: 11, color: COLOR.amber, letterSpacing: '0.06em', marginBottom: 3 }}>
        NEXT UP{when ? ` · ${when.toUpperCase()}` : ''}
      </div>
      <div className="td-body" style={{ fontSize: 14, color: COLOR.textPrimary }}>
        {formatShortDate(entry.date)} {formatTime12h(entry.time)} · {entry.label || 'Call'}
      </div>
      <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle }}>{show.title}</div>
    </button>
  );
}

export default function CrewHome({
  shows, rosters, venues, inventory, taxonomies, me, myUserId,
  availability, onSaveAvailability, onDeleteAvailability, orgId,
  onSignUp, onWithdraw, onOpenFullApp, onSignOut, onChangeCompany,
}) {
  const personIds = useMemo(() => myPersonIdsFor(rosters, myUserId), [rosters, myUserId]);
  const { mine, open, next } = useMemo(() => crewBuckets({ shows, personIds, todayStr: TODAY_STR }), [shows, personIds]);
  const [tab, setTab] = useState('open');
  const [error, setError] = useState('');
  const install = useInstall();
  const [nudgeGone, setNudgeGone] = useState(() => nudgeDismissed());
  const showNudge = shouldNudgeInstall({
    standalone: install.standalone,
    narrow: typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 900px)').matches : false,
    dismissed: nudgeGone,
    canPrompt: install.canPrompt,
    ios: install.ios,
  });

  // A sign-up can fail for ordinary reasons (the last place just went); say so
  // in words, above the list, instead of swallowing it.
  const guarded = (fn) => async (...args) => {
    setError('');
    try { await fn(...args); } catch (e) { setError(e?.message || 'That could not be saved. Try again.'); }
  };

  const cardFor = (item, interactive) => {
    const { show, entry } = item;
    return (
      <ScheduleEntryCard
        key={`${show.id}:${entry.id}`}
        entry={entry}
        show={show}
        rosters={rosters}
        venues={venues}
        inventory={inventory}
        taxonomies={taxonomies}
        youAre={myRolesForEntry(entry, rosters, show, personIds)}
        actingIds={personIds}
        canManage={false}
        canTakeRoll={false}
        availability={availability}
        allShows={shows}
        onSignUp={interactive && personIds.size > 0 ? guarded((...a) => onSignUp(show.id, ...a)) : undefined}
        onWithdraw={guarded((...a) => onWithdraw(show.id, ...a))}
      />
    );
  };

  const heading = (text) => (
    <h1 className="td-display" style={{ fontSize: 20, color: COLOR.textPrimary, letterSpacing: '0.04em', margin: '0 0 12px' }}>{text}</h1>
  );
  const errorBar = error && (
    <div role="alert" className="td-body" style={{ fontSize: 13, color: COLOR.red, border: `1px solid ${COLOR.red}`, borderRadius: 3, padding: '8px 12px', marginBottom: 12 }}>{error}</div>
  );
  const unlinked = personIds.size === 0 && (
    <div role="status" className="td-body" style={{ fontSize: 13, color: COLOR.amber, border: `1px solid ${COLOR.amberDim}`, borderRadius: 3, padding: '8px 12px', marginBottom: 14, lineHeight: 1.5 }}>
      Your sign-in isn't linked to a name on the roster yet, so we can't tell which calls are yours or sign you up. Ask whoever runs the schedule to link it.
    </div>
  );

  return (
    <div style={{ padding: `16px 16px ${TAB_BAR_HEIGHT + 28}px`, maxWidth: 760, margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
      {tab !== 'me' && tab !== 'availability' && <NextUp next={next} onOpen={() => setTab('mine')} />}

      {tab === 'open' && (
        <section aria-label="Open calls">
          {showNudge && (
            <div role="region" aria-label="Install the app" style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderLeft: `3px solid ${COLOR.signal}`, borderRadius: 4, padding: '12px 14px', marginBottom: 16 }}>
              <div className="td-body" style={{ fontSize: 13.5, color: COLOR.textPrimary, lineHeight: 1.5, marginBottom: 10 }}>
                Install TechDesk to open it like an app and see your calls with no signal.
                {!install.canPrompt && install.ios && <span style={{ color: COLOR.textMuted }}> Tap the Share button in Safari, then “Add to Home Screen”.</span>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {install.canPrompt && (
                  <button type="button" className="td-focusable" onClick={install.prompt} style={{ ...meBtn, minHeight: 44, background: COLOR.amber, color: COLOR.void, border: 'none', fontWeight: 600 }}>
                    <Download size={16} aria-hidden /> Install
                  </button>
                )}
                <button type="button" className="td-focusable" onClick={() => { dismissNudge(); setNudgeGone(true); }} style={{ ...meBtn, minHeight: 44 }}>Not now</button>
              </div>
            </div>
          )}
          {heading('Open calls')}
          {unlinked}
          {errorBar}
          {open.length === 0 ? (
            <StubPanel
              label="Nothing is short-handed right now"
              hint="When a call needs more people and is open for sign-ups, it shows up here, soonest first. Check your own calls, or set your availability so you're the first one asked."
            />
          ) : (
            <>
              <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textMuted, marginBottom: 12, lineHeight: 1.55 }}>
                {open.length} call{open.length === 1 ? ' is' : 's are'} short-handed. Say which stretch you can cover — two half-days fill one position as well as one full day.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{open.map((i) => cardFor(i, true))}</div>
            </>
          )}
        </section>
      )}

      {tab === 'mine' && (
        <section aria-label="My calls">
          {heading('My calls')}
          {unlinked}
          {errorBar}
          {mine.length === 0 ? (
            <StubPanel
              label="You have nothing coming up"
              hint="Calls you're ticked for, or have signed up for, appear here across every production. Open calls shows what's short-handed."
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{mine.map((i) => cardFor(i, true))}</div>
          )}
        </section>
      )}

      {tab === 'availability' && (
        <section aria-label="Availability">
          {heading('Availability')}
          <AvailabilityModule
            rows={availability || []}
            ready={availability !== null}
            rosters={rosters}
            shows={shows}
            currentShow={next?.show || open[0]?.show || shows[0] || null}
            myUserId={myUserId}
            canManage={false}
            onSave={onSaveAvailability}
            onDelete={onDeleteAvailability}
          />
        </section>
      )}

      {tab === 'me' && (
        <section aria-label="Me">
          {heading('Me')}
          <div style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: 14, marginBottom: 14 }}>
            <div className="td-body" style={{ fontSize: 16, color: COLOR.textPrimary }}>{me?.name || 'Not linked to the roster'}</div>
            <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, marginTop: 4, lineHeight: 1.5 }}>
              {me?.name
                ? `${mine.length} call${mine.length === 1 ? '' : 's'} coming up.`
                : "Ask whoever runs the schedule to link your sign-in to your name."}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button type="button" className="td-focusable" onClick={onOpenFullApp} style={meBtn}>
              <LayoutGrid size={16} aria-hidden /> Open the full app
              <span className="td-body" style={{ fontSize: 12, color: COLOR.textSubtle, marginLeft: 'auto' }}>scripts, cast, links…</span>
            </button>
            {onChangeCompany && (
              <button type="button" className="td-focusable" onClick={onChangeCompany} style={meBtn}>Switch company</button>
            )}
            <button type="button" className="td-focusable" onClick={onSignOut} style={{ ...meBtn, color: COLOR.red, borderColor: COLOR.red }}>
              <LogOut size={16} aria-hidden /> Sign out
            </button>
          </div>
          {orgId && me?.name && <CalendarSubscribe orgId={orgId} />}
          {!install.standalone && (
            <div style={{ marginTop: 18 }}>
              {install.canPrompt ? (
                <button type="button" className="td-focusable" onClick={install.prompt} style={{ ...meBtn, borderColor: COLOR.amber, color: COLOR.amber }}>
                  <Download size={16} aria-hidden /> Install TechDesk on this phone
                </button>
              ) : (
                <div className="td-body" style={{ fontSize: 12.5, color: COLOR.textSubtle, lineHeight: 1.55 }}>
                  {install.ios
                    ? 'To install: tap the Share button in Safari, then “Add to Home Screen”.'
                    : "To install: open your browser's menu and choose “Install app” or “Add to Home Screen”."}{' '}
                  Installed, it opens full-screen and your upcoming calls stay readable with no signal.
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <TabBar tab={tab} setTab={setTab} openCount={open.length} />
    </div>
  );
}
