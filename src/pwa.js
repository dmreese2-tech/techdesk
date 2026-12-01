import { useEffect, useState } from 'react';
import { OFFLINE_VERSION, parseSnapshot } from './crewHome.js';

// ---------------------------------------------------------------------------
// PWA plumbing: service worker registration, the install prompt, and the
// on-device copy of a person's upcoming calls. Everything that touches
// localStorage or the browser's install machinery lives here, so the rules
// (crewHome.js) stay pure and testable.
// ---------------------------------------------------------------------------

const OFFLINE_KEY = 'td-offline-calls';

export function saveSnapshot(snap) {
  try {
    if (!snap || snap.v !== OFFLINE_VERSION) return;
    window.localStorage.setItem(OFFLINE_KEY, JSON.stringify(snap));
  } catch { /* private mode or full: the app works the same, just not offline */ }
}

export function loadSnapshot() {
  try {
    return parseSnapshot(window.localStorage.getItem(OFFLINE_KEY));
  } catch {
    return null;
  }
}

// Called on sign-out and whenever the account turns out not to be crew. The
// copy holds one person's schedule on a device that may be shared.
export function clearSnapshot() {
  try { window.localStorage.removeItem(OFFLINE_KEY); } catch { /* nothing to clear */ }
}

export function registerServiceWorker() {
  // Production only: in dev the worker would serve stale modules and make hot
  // reload look broken.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .then(warmFonts)
      .catch(() => { /* no offline shell; the app itself is unaffected */ });
  });
}

// The worker caches a font file the first time a page asks for it. The sign-in
// screen asks for only some of them, so the offline screen would otherwise
// open in fallback fonts. Asking for every shipped weight once, while online,
// puts them all in the cache.
function warmFonts() {
  if (!document.fonts || !document.fonts.load) return;
  ['500 16px Oswald', '600 16px Oswald', '400 16px Inter', '500 16px Inter', '600 16px Inter', '400 16px "IBM Plex Mono"', '500 16px "IBM Plex Mono"']
    .forEach((f) => document.fonts.load(f).catch(() => {}));
}

// beforeinstallprompt can fire before React has mounted anything, so it is
// captured here at load and handed to whoever asks later.
let deferredPrompt = null;
const listeners = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    listeners.forEach((fn) => fn());
  });
}

const NUDGE_KEY = 'td-install-dismissed';
export function nudgeDismissed() {
  try { return window.localStorage.getItem(NUDGE_KEY) === '1'; } catch { return false; }
}
export function dismissNudge() {
  try { window.localStorage.setItem(NUDGE_KEY, '1'); } catch { /* lasts until reload */ }
}

export function useInstall() {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  const standalone =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  const ua = window.navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return {
    standalone,
    ios,
    canPrompt: !!deferredPrompt,
    prompt: async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch { /* dismissed */ }
      deferredPrompt = null;
      bump((n) => n + 1);
    },
  };
}

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

// ---------------------------------------------------------------------------
// HOW TO INSTALL, in words, for the phone in the person's hand.
//
// Browsers only offer a one-tap install when they decide to, and Safari never
// does, so the app must also say how. Pure: takes the user-agent string and
// returns what to show, so it is tested without a phone.
//   kind 'installed' — already running as an app, nothing to show
//   kind 'ios' | 'android' | 'desktop' — numbered steps for that device
//   kind 'inapp' — inside another app's browser (Facebook, Gmail...), which
//                  cannot install anything: open it in the real browser first
// ---------------------------------------------------------------------------
export function installGuide({ ua = '', touch = 0, standalone = false } = {}) {
  if (standalone) return { kind: 'installed', title: '', steps: [] };
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const android = /Android/.test(ua);
  const inApp = /FBAN|FBAV|Instagram|Line\/|MicroMessenger|GSA\/|; wv\)|Snapchat|Twitter/.test(ua);
  if (inApp) {
    return {
      kind: 'inapp',
      title: 'Open this in your browser first',
      steps: [
        'You are inside another app’s built-in browser, which cannot install apps.',
        ios ? 'Tap the ••• or Share button and choose “Open in Safari”.' : 'Tap the ⋮ or ••• menu and choose “Open in Chrome” (or “Open in browser”).',
        'Then come back to this guide.',
      ],
    };
  }
  if (ios) {
    const notSafari = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    return {
      kind: 'ios',
      title: 'Install on your iPhone or iPad',
      steps: [
        notSafari ? 'Easiest in Safari: open this page in Safari. (Other browsers can do it too if they show a Share button with “Add to Home Screen”.)' : 'Stay in Safari.',
        'Tap the Share button, the square with an arrow pointing up. On iPhone it is at the bottom of the screen; on iPad it is at the top.',
        'Scroll down in the sheet and tap “Add to Home Screen”.',
        'Tap “Add”. Tech Desk is now an icon on your home screen. Open it from there.',
      ],
    };
  }
  if (android) {
    return {
      kind: 'android',
      title: 'Install on your Android phone',
      steps: [
        'Use Chrome. In other browsers, look for “Add to Home screen” in the menu.',
        'Tap the ⋮ menu at the top right of Chrome.',
        'Tap “Install app”. If you only see “Add to Home screen”, tap that and then “Install”.',
        'Tech Desk is now an icon on your home screen. Open it from there.',
      ],
    };
  }
  return {
    kind: 'desktop',
    title: 'Install on this computer',
    steps: [
      'In Chrome or Edge, look for the install icon at the right end of the address bar (a monitor with a down arrow), and click it.',
      'Or open the browser menu and choose “Install Tech Desk” or “Save and share → Install page as app”.',
      'On a phone, open this same page in the phone’s browser and these steps will change to match it.',
    ],
  };
}
