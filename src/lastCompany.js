// ---------------------------------------------------------------------------
// WHICH COMPANY YOU WERE IN
//
// Someone in more than one company (Interact and TLC, say) used to land on the
// company picker after every refresh, because the choice lived only in memory.
// This remembers it, per signed-in account, in this browser.
//
// Only a convenience: it never grants anything. The id is checked against the
// companies the account actually belongs to before it is used, so a stale or
// edited value is ignored, and picking "Switch company" still shows the picker.
// ---------------------------------------------------------------------------
const PREFIX = 'td-last-org:';

const store = () => {
  try { return window.localStorage; } catch { return null; }
};

export function rememberCompany(userId, orgId, storage = store()) {
  if (!storage || !userId || !orgId) return;
  try { storage.setItem(PREFIX + userId, String(orgId)); } catch { /* private mode: nothing to remember */ }
}

// The remembered company, only if this account still belongs to it.
export function recallCompany(userId, validIds, storage = store()) {
  if (!storage || !userId) return null;
  try {
    const id = storage.getItem(PREFIX + userId);
    return id && (validIds || []).includes(id) ? id : null;
  } catch { return null; }
}

// On sign-out, for every account that used this browser.
export function forgetCompanies(storage = store()) {
  if (!storage) return;
  try {
    Object.keys(storage).filter((k) => k.startsWith(PREFIX)).forEach((k) => storage.removeItem(k));
  } catch { /* nothing to clear */ }
}
