import { useState, useEffect } from 'react';
import { recallCompany, rememberCompany } from './lastCompany.js';
import { supabase } from './supabaseClient.js';
import { COLOR, FONTS } from './theme.jsx';
import techdeskMark from './assets/brand/techdesk-mark-on-dark.svg';
import upstageLockup from './assets/brand/lockup-horizontal-on-dark.svg';


const inputStyle = { background: COLOR.void, border: `1px solid ${COLOR.line}`, borderRadius: 3, padding: '10px 12px', color: COLOR.textPrimary, fontSize: 14, width: '100%', fontFamily: 'inherit' };
const buttonStyle = { background: COLOR.amber, color: COLOR.void, border: 'none', borderRadius: 3, padding: '10px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', width: '100%', fontFamily: 'inherit' };
// New passwords must be at least this long. Sign-in takes any length, so an
// account made when the rule was 6 still gets in. Supabase's own minimum (Auth
// settings) should match; see docs.
const MIN_PASSWORD = 8;
const labelStyle = { color: COLOR.textMuted, fontSize: 12.5 };
const hintStyle = { color: COLOR.textSubtle, fontSize: 12 };
// A visible label above each box. A placeholder vanishes once you type and is
// read unreliably by screen readers, so it only ever shows an example.
function Field({ label, hint, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={labelStyle}>{label}</span>
      {children}
      {hint && <span style={hintStyle}>{hint}</span>}
    </label>
  );
}
// Two side-by-side choices (Sign in / Create account). The chosen one is
// marked for screen readers too, and the other stays readable.
const tabStyle = (on) => ({ flex: 1, background: on ? COLOR.card : 'transparent', color: on ? COLOR.textPrimary : COLOR.textMuted, border: `1px solid ${on ? COLOR.lineBright : COLOR.line}`, borderRadius: 3, padding: '7px 0', fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit' });

/**
 * Gates the whole app: renders sign-in/sign-up until there's a session,
 * then (still inside this gate) makes sure that user belongs to at least
 * one org before handing control to the real app. Calls onReady(orgId)
 * once both are true.
 */
export default function Auth({ onReady: onReadyRaw, forcePicker = false }) {
  const [session, setSession] = useState(undefined); // undefined = still checking
  const [mode, setMode] = useState('signin'); // 'signin' | 'signup'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Only used in signup mode. The account itself can't be created without
  // this — see supabase/22-invite-gated-signup.sql — so it travels as
  // options.data on signUp() rather than being asked for after the fact.
  const [signupInviteCode, setSignupInviteCode] = useState('');
  const [error, setError] = useState('');
  const [signupSentTo, setSignupSentTo] = useState('');
  const [busy, setBusy] = useState(false);

  // Forgot-password flow, entirely separate from sign-in/sign-up mode above.
  // 'request' shows the email form, 'sent' shows the confirmation.
  const [resetStage, setResetStage] = useState(null); // null | 'request' | 'sent'
  const [resetEmail, setResetEmail] = useState('');

  // Set once Supabase reports a PASSWORD_RECOVERY auth event — the session
  // created when someone follows the emailed reset link. It overrides every
  // other screen below until they actually pick a new password, so a stale
  // recovery link can never drop someone straight into the dashboard on
  // whatever account it belonged to.
  const [recovery, setRecovery] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [orgs, setOrgs] = useState(null); // null = loading, [] = none yet
  // Every way into a company goes through here, so the choice is remembered
  // for next time (see lastCompany.js).
  const ready = (id) => {
    if (session && session.user) rememberCompany(session.user.id, id);
    onReadyRaw(id);
  };
  const [orgMode, setOrgMode] = useState('create'); // 'create' | 'join'
  const [newOrgName, setNewOrgName] = useState('');
  const [joinOrgId, setJoinOrgId] = useState('');
  // Set when you're adding a company from the picker rather than because you
  // don't belong to one yet — it swaps the picker for the create/join forms.
  const [addMode, setAddMode] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // Fires once, right when the recovery link's session is established.
      // Everything else in this component keeps working off `session` as
      // normal; this just also raises the gate below.
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase
        .from('org_members')
        .select('org_id, role, orgs(name)')
        .eq('user_id', session.user.id);
      if (cancelled) return;
      if (err) {
        setError(err.message);
        return;
      }
      const list = (data || []).map((row) => ({ id: row.org_id, name: row.orgs?.name || 'Untitled company', role: row.role }));
      setOrgs(list);
      if (list.length === 0) {
        // Signed up with email confirmation on, so nothing happened at sign-up
        // time: pick up the invite code they typed then.
        const meta = session.user.user_metadata || {};
        if (meta.invite_code) {
          setOrgMode('join');
          setJoinOrgId((v) => v || String(meta.invite_code));
        }
      }
      if (!forcePicker) {
        // One company: go straight in. Several: go to the one you were last in, if you still belong to it.
        const remembered = list.length === 1 ? list[0].id : recallCompany(session.user.id, list.map((o) => o.id));
        if (remembered) ready(remembered);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  async function handleAuth(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'signup') {
        // The invite code rides along as user_metadata. The database-side
        // hook (hook_require_invite_code) inspects it before the account is
        // created at all and rejects the request if it's missing or doesn't
        // match a company — this call throws with that message in that
        // case, same as any other signUp error.
        const { data: signed, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { invite_code: signupInviteCode.trim() } },
        });
        if (err) throw err;
        if (!signed?.session) {
          // Email confirmation is on. Once they confirm and sign in, the
          // company screen picks up the code they typed here.
          setSignupSentTo(email);
          return;
        }
        // The account only exists because the code was valid, so use that
        // same code to actually join that company now. Calling onReady
        // directly (rather than waiting on the session-change effect below
        // to notice) avoids a moment where a brand-new account with zero
        // orgs yet would otherwise flash the create/join picker.
        const { data: joinedOrgId, error: joinErr } = await supabase.rpc('join_org_by_code', {
          code: signupInviteCode.trim(),
        });
        if (joinErr) throw joinErr;
        if (joinedOrgId) ready(joinedOrgId);
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      }
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSendReset(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      // redirectTo brings them back to this same app (not the bare Supabase
      // domain), where the PASSWORD_RECOVERY listener above takes over.
      const { error: err } = await supabase.auth.resetPasswordForEmail(resetEmail.trim(), {
        redirectTo: window.location.origin + window.location.pathname,
      });
      if (err) throw err;
      setResetStage('sent');
    } catch (err) {
      // Deliberately not distinguishing "no such account" from "sent" — that
      // distinction is exactly how this screen would be used to find out
      // which emails have accounts here.
      setError(err.message || 'Could not send a reset email.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSetNewPassword(e) {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('Those two passwords don\u2019t match.');
      return;
    }
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password: newPassword });
      if (err) throw err;
      setRecovery(false);
      setNewPassword('');
      setConfirmPassword('');
      // Session from the recovery link is already valid, so the effects
      // above pick up from here exactly as an ordinary sign-in would.
    } catch (err) {
      setError(err.message || 'Could not set the new password.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOrg(e) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setError('');
    setBusy(true);
    try {
      // getSession() only reads what's cached locally and can look valid
      // even when Supabase's server would reject it. getUser() actually
      // round-trips to confirm the session is still genuinely good right
      // now, immediately before the write that depends on it.
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData?.user) {
        throw new Error('Your session isn\u2019t valid anymore — sign out and sign back in, then try again.');
      }
      // One call to a SECURITY DEFINER function that creates the org and the
      // admin membership together — see supabase/schema.sql. This can't be two
      // client-side inserts: `.select()` on the org insert makes Postgres apply
      // the table's SELECT policy (is_org_member) to the brand-new row, and you
      // aren't a member yet at that instant, so RLS rejects it with a message
      // that blames the INSERT policy. Doing both writes server-side also means
      // a company can never end up existing with nobody able to see it.
      const { data, error: orgErr } = await supabase.rpc('create_org', { org_name: newOrgName.trim() });
      if (orgErr) throw orgErr;
      const org = Array.isArray(data) ? data[0] : data;
      if (!org?.id) throw new Error('Company was not created — please try again.');
      ready(org.id);
    } catch (err) {
      setError(err.message || 'Could not create the company.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinOrg(e) {
    e.preventDefault();
    if (!joinOrgId.trim()) return;
    setError('');
    setBusy(true);
    try {
      // Joining goes through the database rather than a direct insert. A
      // stranger cannot read `orgs` to find the company they are joining, which
      // is the point — the code is the only way in, and it can be rotated.
      const { data: joinedOrgId, error: joinErr } = await supabase.rpc('join_org_by_code', { code: joinOrgId.trim() });
      if (joinErr) throw joinErr;
      if (!joinedOrgId) throw new Error('That invite code does not match a company.');
      ready(joinedOrgId);
    } catch (err) {
      setError(err.message || 'Could not join — check the invite code with your TD.');
    } finally {
      setBusy(false);
    }
  }

  const wrap = (children) => (
    <div style={{ minHeight: 'var(--app-min-h)', background: COLOR.void, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: "'Inter', system-ui, sans-serif" }}>
      {FONTS}
      <div style={{ width: '100%', maxWidth: 360 }}>
        <div style={{ textAlign: 'center', marginBottom: 18 }}>
          <img src={techdeskMark} alt="" width={45} height={43} style={{ display: 'block', margin: '0 auto 10px' }} />
          <div className="td-display" style={{ fontSize: 18, color: COLOR.textPrimary, letterSpacing: '0.08em' }}>TechDesk</div>
          <div style={{ color: COLOR.textSubtle, fontSize: 12.5, marginTop: 6, lineHeight: 1.5 }}>
            Shows, schedules, crew and stock for your theater company.
          </div>
        </div>
        {children}
        {error && <div role="alert" style={{ color: COLOR.red, fontSize: 12.5, marginTop: 12, textAlign: 'center' }}>{error}</div>}
        <div style={{ marginTop: 32, textAlign: 'center' }}>
          <a href="https://apps.upstage.systems" aria-label="Upstage Systems — all apps" style={{ display: 'inline-block', opacity: 0.85 }}>
            <img src={upstageLockup} alt="Upstage Systems" height={28} style={{ display: 'block', height: 28, width: 'auto' }} />
          </a>
        </div>
      </div>
    </div>
  );

  if (session === undefined) return wrap(<div style={{ color: COLOR.textSubtle, textAlign: 'center', fontSize: 12 }}>Loading…</div>);

  // Outranks everything below, session or no session: a recovery link is
  // only ever followed by someone who could not sign in normally, so it
  // must not be possible to land in the dashboard, or the org picker,
  // without going through this first.
  if (recovery) {
    return wrap(
      <form onSubmit={handleSetNewPassword} style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ color: COLOR.textMuted, fontSize: 13, textAlign: 'center', marginBottom: 4 }}>Set a new password</div>
        <Field label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
          <input type="password" required minLength={MIN_PASSWORD} autoFocus autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} style={inputStyle} />
        </Field>
        <Field label="Confirm new password">
          <input type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} style={inputStyle} />
        </Field>
        <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? 0.6 : 1 }}>{busy ? 'Working…' : 'Set password'}</button>
      </form>
    );
  }

  if (!session) {
    if (signupSentTo) {
      return wrap(
        <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24, textAlign: 'center' }}>
          <div style={{ color: COLOR.textPrimary, fontSize: 13, marginBottom: 8 }}>Check your email</div>
          <div style={{ color: COLOR.textSubtle, fontSize: 12, lineHeight: 1.5, marginBottom: 16 }}>
            We sent a link to {signupSentTo}. Open it to confirm your account, then sign in here.
          </div>
          <button type="button" onClick={() => { setSignupSentTo(''); setMode('signin'); setPassword(''); }} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
            Back to sign in
          </button>
        </div>
      );
    }

    if (resetStage === 'sent') {
      return wrap(
        <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24, textAlign: 'center' }}>
          <div style={{ color: COLOR.textPrimary, fontSize: 13, marginBottom: 8 }}>Check your email</div>
          <div style={{ color: COLOR.textSubtle, fontSize: 12, lineHeight: 1.5, marginBottom: 16 }}>
            If {resetEmail} has an account here, a reset link is on its way.
          </div>
          <button type="button" onClick={() => { setResetStage(null); setResetEmail(''); }} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
            Back to sign in
          </button>
        </div>
      );
    }

    if (resetStage === 'request') {
      return wrap(
        <form onSubmit={handleSendReset} style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ color: COLOR.textMuted, fontSize: 13, textAlign: 'center', marginBottom: 4 }}>Reset your password</div>
          <Field label="Email">
            <input type="email" required autoFocus autoComplete="email" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} style={inputStyle} />
          </Field>
          <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? 0.6 : 1 }}>{busy ? 'Sending…' : 'Send reset link'}</button>
          <button type="button" onClick={() => setResetStage(null)} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>
            Back to sign in
          </button>
        </form>
      );
    }

    return wrap(
      <form onSubmit={handleAuth} style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div role="tablist" aria-label="Sign in or create an account" style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
          <button type="button" role="tab" aria-selected={mode === 'signin'} onClick={() => setMode('signin')} style={tabStyle(mode === 'signin')}>Sign in</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => setMode('signup')} style={tabStyle(mode === 'signup')}>Create account</button>
        </div>
        <Field label="Email">
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} style={inputStyle} />
        </Field>
        <Field label="Password" hint={mode === 'signup' ? `At least ${MIN_PASSWORD} characters.` : undefined}>
          <input
            type="password"
            required
            minLength={mode === 'signup' ? MIN_PASSWORD : undefined}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={inputStyle}
          />
        </Field>
        {mode === 'signup' && (
          <Field label="Invite code">
            <input
              required
              placeholder="e.g. K4TM-9QXB"
              autoComplete="off"
              value={signupInviteCode}
              onChange={(e) => setSignupInviteCode(e.target.value)}
              style={inputStyle}
            />
          </Field>
        )}
        <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Working…' : mode === 'signup' ? 'Create account' : 'Sign in'}
        </button>
        {mode === 'signin' && (
          <button
            type="button"
            onClick={() => { setResetStage('request'); setResetEmail(email); setError(''); }}
            style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', textAlign: 'center' }}
          >
            Forgot password?
          </button>
        )}
        {mode === 'signin' && (
          <div style={{ color: COLOR.textSubtle, fontSize: 12, textAlign: 'center' }}>
            Can't get in? Ask your TD or a company admin.
          </div>
        )}
        {mode === 'signup' && (
          <div style={{ color: COLOR.textSubtle, fontSize: 12, textAlign: 'center' }}>
            Ask your TD or another admin for your company's invite code — an account can't be created without one.
          </div>
        )}
      </form>
    );
  }

  if (orgs === null) return wrap(<div style={{ color: COLOR.textSubtle, textAlign: 'center', fontSize: 12 }}>Loading your companies…</div>);

  if (orgs.length === 0 || addMode) {
    return wrap(
      <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24 }}>
        <div role="tablist" aria-label="Start or join a company" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button type="button" role="tab" aria-selected={orgMode === 'create'} onClick={() => setOrgMode('create')} style={tabStyle(orgMode === 'create')}>New company</button>
          <button type="button" role="tab" aria-selected={orgMode === 'join'} onClick={() => setOrgMode('join')} style={tabStyle(orgMode === 'join')}>Join existing</button>
        </div>
        {orgMode === 'create' ? (
          <form onSubmit={handleCreateOrg} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ color: COLOR.textSubtle, fontSize: 12 }}>Name your company or venue. You'll be its first admin.</div>
            <Field label="Company or venue name">
              <input required placeholder="e.g. Riverside Community Theater" autoComplete="organization" value={newOrgName} onChange={(e) => setNewOrgName(e.target.value)} style={inputStyle} />
            </Field>
            <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? 0.6 : 1 }}>{busy ? 'Creating…' : 'Create company'}</button>
          </form>
        ) : (
          <form onSubmit={handleJoinOrg} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ color: COLOR.textSubtle, fontSize: 12 }}>Ask your TD or another admin for your company’s invite code (Settings → Company) and enter it here.</div>
            <Field label="Invite code">
              <input required placeholder="e.g. K4TM-9QXB" autoComplete="off" value={joinOrgId} onChange={(e) => setJoinOrgId(e.target.value)} style={inputStyle} />
            </Field>
            <button type="submit" disabled={busy} style={{ ...buttonStyle, opacity: busy ? 0.6 : 1 }}>{busy ? 'Joining…' : 'Join company'}</button>
          </form>
        )}
        {addMode && (
          <button
            type="button"
            onClick={() => setAddMode(false)}
            style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, marginTop: 16, cursor: 'pointer', textDecoration: 'underline', display: 'block', marginLeft: 'auto', marginRight: 'auto' }}
          >
            Back to your companies
          </button>
        )}
        <button type="button" onClick={() => supabase.auth.signOut()} style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, marginTop: 16, cursor: 'pointer', textDecoration: 'underline', display: 'block', marginLeft: 'auto', marginRight: 'auto' }}>
          Sign out
        </button>
      </div>
    );
  }

  // Two or more companies — or you arrived here from "Change company" — so
  // pick one, or go add another.
  return wrap(
    <div style={{ background: COLOR.panel, border: `1px solid ${COLOR.line}`, borderRadius: 6, padding: 24 }}>
      <div style={{ color: COLOR.textSubtle, fontSize: 12, marginBottom: 14 }}>Which company are you working with?</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {orgs.map((org) => (
          <button key={org.id} onClick={() => ready(org.id)} style={{ background: COLOR.card, border: `1px solid ${COLOR.line}`, borderRadius: 4, padding: '10px 14px', color: COLOR.textPrimary, fontSize: 13, textAlign: 'left', cursor: 'pointer' }}>
            {org.name}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => { setOrgMode('create'); setAddMode(true); }}
        style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, marginTop: 16, cursor: 'pointer', textDecoration: 'underline', display: 'block', marginLeft: 'auto', marginRight: 'auto' }}
      >
        Join or start another company
      </button>
      <button
        type="button"
        onClick={() => supabase.auth.signOut()}
        style={{ background: 'none', border: 'none', color: COLOR.textSubtle, fontSize: 12, marginTop: 10, cursor: 'pointer', textDecoration: 'underline', display: 'block', marginLeft: 'auto', marginRight: 'auto' }}
      >
        Sign out
      </button>
    </div>
  );
}
