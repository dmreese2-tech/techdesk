import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAV_GROUPS, visibleNavGroups } from '../src/navGroups.js';
import { LIMITED_HIDDEN_SECTIONS } from '../src/crewHome.js';

const dashboard = readFileSync('src/TechDeskDashboard.jsx', 'utf8');
const sectionIds = [...dashboard.match(/const SECTION_IDS = \[([^\]]*)\]/)[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]);

test('every section is in exactly one group', () => {
  const grouped = NAV_GROUPS.flatMap((g) => g.ids);
  assert.equal(sectionIds.length, 19);
  assert.equal(new Set(grouped).size, grouped.length, 'a section is listed twice');
  assert.deepEqual([...grouped].sort(), [...sectionIds].sort());
});

test('hidden sections leave the menu, and so does a group with nothing left', () => {
  const groups = visibleNavGroups(LIMITED_HIDDEN_SECTIONS);
  const shown = groups.flatMap((g) => g.ids);
  for (const id of LIMITED_HIDDEN_SECTIONS) assert.ok(!shown.includes(id), id);
  assert.ok(!groups.some((g) => g.label === 'Stock'));
  assert.ok(!groups.some((g) => g.label === 'Company'));
  assert.ok(groups.every((g) => g.ids.length > 0));
});

test('nothing hidden shows all six groups', () => {
  assert.equal(visibleNavGroups(undefined).length, 6);
});

test('the side menu draws from the groups', () => {
  const shell = readFileSync('src/Shell.jsx', 'utf8');
  assert.match(shell, /visibleNavGroups\(hiddenSections\)/);
});
