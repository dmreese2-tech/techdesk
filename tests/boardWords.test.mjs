import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastOpeningLabel } from '../src/boardWords.js';
import { readFileSync } from 'node:fs';

test('a show past opening reads by its status, never CLOSED', () => {
  assert.equal(pastOpeningLabel('running'), 'RUNNING NOW');
  assert.equal(pastOpeningLabel('dark'), 'STRUCK');
  assert.equal(pastOpeningLabel('standby'), 'OPENED');
});

test('the struck word matches the status menu', () => {
  const shared = readFileSync('src/shared.jsx', 'utf8');
  assert.match(shared, /dark: \{ label: 'Struck'/);
});

test('sign-in screen: labels, tabs and 8-character passwords', () => {
  const auth = readFileSync('src/Auth.jsx', 'utf8');
  assert.match(auth, /const MIN_PASSWORD = 8;/);
  assert.doesNotMatch(auth, /minLength=\{6\}/);
  assert.doesNotMatch(auth, /placeholder="(Email|Password|New password|Confirm new password)"/);
  assert.match(auth, /role="tab" aria-selected=\{mode === 'signin'\}/);
  assert.match(auth, /Can't get in\? Ask your TD or a company admin\./);
});
