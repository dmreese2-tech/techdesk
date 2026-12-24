import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rollOpen } from '../src/rollDay.js';

const today = '2026-12-24';

test('roll buttons show on the day of the call and after it', () => {
  assert.equal(rollOpen({ date: '2026-12-24' }, today, 'pending'), true);
  assert.equal(rollOpen({ date: '2026-12-23' }, today, undefined), true);
  assert.equal(rollOpen({ date: '2026-11-02' }, today, 'pending'), true);
});

test('a call that has not happened yet shows no roll buttons', () => {
  assert.equal(rollOpen({ date: '2026-12-25' }, today, 'pending'), false);
  assert.equal(rollOpen({ date: '2027-01-15' }, today, undefined), false);
});

test('a mark already set keeps the buttons, so it can be changed or cleared', () => {
  assert.equal(rollOpen({ date: '2027-01-15' }, today, 'absent'), true);
  assert.equal(rollOpen({ date: '2027-01-15' }, today, 'present'), true);
});

test('an entry with no date keeps the buttons', () => {
  assert.equal(rollOpen({ date: '' }, today, 'pending'), true);
  assert.equal(rollOpen({}, today, undefined), true);
  assert.equal(rollOpen(null, today, undefined), true);
});
