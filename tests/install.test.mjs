import assert from 'node:assert/strict';
import { installGuide } from '../src/pwa.js';
import { rememberCompany, recallCompany, forgetCompanies } from '../src/lastCompany.js';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('FAIL', name, '\n ', e.message); process.exitCode = 1; } };

const UA = {
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
  iosFacebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]',
  ipadDesktopUa: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidWebview: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
  androidGmail: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36 GSA/14.0',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};
const g = (ua, extra = {}) => installGuide({ ua, ...extra });

t('already installed: nothing to show', () => assert.equal(g(UA.iosSafari, { standalone: true }).kind, 'installed'));
t('iPhone Safari: Share then Add to Home Screen', () => {
  const r = g(UA.iosSafari); assert.equal(r.kind, 'ios');
  const all = r.steps.join(' '); assert.match(all, /Share/); assert.match(all, /Add to Home Screen/);
  assert.equal(r.steps.length, 4);
});
t('iPhone Chrome is told Safari is easiest', () => assert.match(g(UA.iosChrome).steps[0], /Safari/));
t('iPhone Safari is not told to switch browsers', () => assert.doesNotMatch(g(UA.iosSafari).steps[0], /open this page in Safari/));
t('an iPad that reports a Mac user agent is still iOS', () => {
  assert.equal(g(UA.ipadDesktopUa, { touch: 5 }).kind, 'ios');
  assert.equal(g(UA.ipadDesktopUa, { touch: 0 }).kind, 'desktop');
});
t('Android Chrome: menu, Install app', () => {
  const r = g(UA.androidChrome); assert.equal(r.kind, 'android');
  const all = r.steps.join(' '); assert.match(all, /⋮/); assert.match(all, /Install app/); assert.match(all, /Add to Home screen/);
});
t('in-app browsers are told to open the real browser, on both platforms', () => {
  assert.equal(g(UA.iosFacebook).kind, 'inapp'); assert.match(g(UA.iosFacebook).steps.join(' '), /Safari/);
  assert.equal(g(UA.androidWebview).kind, 'inapp'); assert.match(g(UA.androidWebview).steps.join(' '), /Chrome/);
  assert.equal(g(UA.androidGmail).kind, 'inapp');
});
t('desktop gets address-bar steps', () => { const r = g(UA.desktop); assert.equal(r.kind, 'desktop'); assert.match(r.steps.join(' '), /address bar/); });
t('every guide has a title and non-empty steps (except installed)', () => {
  Object.values(UA).forEach((ua) => { const r = g(ua); assert.ok(r.title && r.steps.length >= 3, ua.slice(0, 40)); });
});
t('empty input does not throw', () => { assert.equal(installGuide().kind, 'desktop'); });

// ---- remembering the company -------------------------------------------------------
const memStore = () => {
  const o = {};
  return Object.defineProperties(o, {
    getItem: { value: (k) => (k in o ? o[k] : null), enumerable: false },
    setItem: { value: (k, v) => { o[k] = String(v); }, enumerable: false },
    removeItem: { value: (k) => { delete o[k]; }, enumerable: false },
  });
};
t('a remembered company comes back, for that account only', () => {
  const s = memStore(); rememberCompany('u1', 'orgA', s);
  assert.equal(recallCompany('u1', ['orgA', 'orgB'], s), 'orgA');
  assert.equal(recallCompany('u2', ['orgA', 'orgB'], s), null);
});
t('a company the account no longer belongs to is ignored', () => {
  const s = memStore(); rememberCompany('u1', 'orgGone', s);
  assert.equal(recallCompany('u1', ['orgA', 'orgB'], s), null);
});
t('the latest choice wins', () => {
  const s = memStore(); rememberCompany('u1', 'orgA', s); rememberCompany('u1', 'orgB', s);
  assert.equal(recallCompany('u1', ['orgA', 'orgB'], s), 'orgB');
});
t('nothing remembered, or missing ids, gives null and never throws', () => {
  const s = memStore();
  assert.equal(recallCompany('u1', ['orgA'], s), null);
  assert.equal(recallCompany(null, ['orgA'], s), null);
  rememberCompany(null, 'orgA', s); rememberCompany('u1', null, s); assert.equal(Object.keys(s).length, 0);
  assert.equal(recallCompany('u1', ['orgA'], null), null);
  assert.equal(recallCompany('u1', undefined, s), null);
});
t('storage that throws (private mode) is survived', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  rememberCompany('u1', 'orgA', bad); assert.equal(recallCompany('u1', ['orgA'], bad), null);
});
t('sign-out forgets every account but leaves unrelated keys', () => {
  const s = memStore(); rememberCompany('u1', 'orgA', s); rememberCompany('u2', 'orgB', s); s.setItem('td-full-app', '1');
  forgetCompanies(s);
  assert.equal(recallCompany('u1', ['orgA'], s), null); assert.equal(recallCompany('u2', ['orgB'], s), null);
  assert.equal(s.getItem('td-full-app'), '1');
});
console.log(`${passed} install and company tests passed`);
