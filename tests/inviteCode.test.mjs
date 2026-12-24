import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The invite code is admin-only in the database (38-invite-codes-and-image-reads.sql).
// Asking for the column directly would now fail the whole read of the
// company's name and joining tier, so Settings must use the function.
test('Settings reads the invite code through org_invite_code only', () => {
  const settings = readFileSync('src/Settings.jsx', 'utf8');
  assert.doesNotMatch(settings, /select\('[^']*invite_code/);
  assert.match(settings, /rpc\('org_invite_code'/);
});

test('no screen asks orgs for every column', () => {
  for (const f of ['src/Settings.jsx', 'src/TopBar.jsx', 'src/Auth.jsx']) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /from\('orgs'\)\s*\.select\('\*'/, f);
  }
});
