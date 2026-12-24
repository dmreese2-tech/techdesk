import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextStage, showStage, stageFields, strikeDueSince } from '../src/shared.jsx';

test('a stage is read from the stored phase and status', () => {
  assert.equal(showStage({ phase: 'build', status: 'standby' }), 'build');
  assert.equal(showStage({ phase: 'design', status: 'running' }), 'run');
  assert.equal(showStage({ phase: 'strike', status: 'standby' }), 'run');
  assert.equal(showStage({ phase: 'tech', status: 'dark' }), 'struck');
  assert.equal(showStage({}), 'design');
});

test('each stage writes both columns and reads back the same', () => {
  for (const stage of ['design', 'build', 'tech', 'run', 'struck']) {
    assert.equal(showStage(stageFields(stage)), stage);
  }
  assert.deepEqual(stageFields('struck'), { phase: 'strike', status: 'dark' });
});

test('next stage runs design to struck and stops there', () => {
  assert.equal(nextStage('design'), 'build');
  assert.equal(nextStage('run'), 'struck');
  assert.equal(nextStage('struck'), null);
});

test('a show is due to strike once its whole schedule is past', () => {
  const show = { phase: 'run', status: 'running', schedule: [{ date: '2026-12-19' }, { date: '2026-12-21' }] };
  assert.equal(strikeDueSince(show, '2026-12-24'), '2026-12-21');
  assert.equal(strikeDueSince(show, '2026-12-21'), null);
  assert.equal(strikeDueSince({ ...show, status: 'dark' }, '2026-12-24'), null);
});

test('with no schedule, a show is due two weeks after it opened', () => {
  const show = { phase: 'design', status: 'standby', openDate: '2026-12-01', schedule: [] };
  assert.equal(strikeDueSince(show, '2026-12-24'), '2026-12-01');
  assert.equal(strikeDueSince({ ...show, openDate: '2026-12-20' }, '2026-12-24'), null);
  assert.equal(strikeDueSince({ ...show, openDate: '' }, '2026-12-24'), null);
});
