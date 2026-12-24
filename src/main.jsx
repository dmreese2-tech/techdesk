import React, { useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './upstage.css';
import Auth from './Auth.jsx';
import { supabase } from './supabaseClient.js';
import TechDeskDashboard from './TechDeskDashboard.jsx';
import OfflineCalls from './OfflineCalls.jsx';
import { forgetCompanies } from './lastCompany.js';
import { clearSnapshot, loadSnapshot, registerServiceWorker, useOnline } from './pwa.js';

registerServiceWorker();

function Root() {
  const [orgId, setOrgId] = useState(null);
  // Switching companies drops you back at the gate — but the gate auto-selects
  // your company when you only belong to one, which would bounce you straight
  // back in. This tells it to show the picker regardless, so you can also join
  // or start another company from there.
  const [picking, setPicking] = useState(false);
  // No signal: the sign-in gate and the dashboard both need the server, so
  // above them sits the saved copy of this person's calls, if there is one.
  const online = useOnline();
  // Read the saved copy again whenever the connection drops or comes back.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const saved = useMemo(() => loadSnapshot(), [online]);
  if (!online && saved) {
    return <OfflineCalls snapshot={saved} reason="offline" onRetry={() => window.location.reload()} />;
  }

  if (!orgId) {
    return (
      <Auth
        forcePicker={picking}
        onReady={(id) => {
          setOrgId(id);
          setPicking(false);
        }}
      />
    );
  }

  return (
    <TechDeskDashboard
      orgId={orgId}
      onSignOut={() => {
        setPicking(false);
        setOrgId(null);
        clearSnapshot();
        forgetCompanies();
        supabase.auth.signOut();
      }}
      onChangeCompany={() => {
        setPicking(true);
        setOrgId(null);
      }}
    />
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
