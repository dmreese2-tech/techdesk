// Load and save through src/persistence.js against the in-memory database in
// tests/fakes/supabaseClient.js. These are the saves where data loss would
// happen: big companies, lists nobody changed, and two people at once.
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { fakeDb } from './fakes/supabaseClient.js';
import { loadOrgData, saveShows, savePeople, saveInventory, saveCueSheets } from '../src/persistence.js';
import { isSaveClash } from '../src/rowWrites.js';

const ORG = 'org-1';
const pad = (n) => String(n).padStart(5, '0');

function seedCompany({ props = 10, crew = 5, stock = 5, cues = 5 } = {}) {
  fakeDb.reset();
  fakeDb.seed('shows', [{ id: 'show-1', org_id: ORG, title: 'Show One', status: 'running', phase: 'tech' }]);
  fakeDb.seed('show_items', Array.from({ length: props }, (_, i) => ({
    id: `prop-${pad(i)}`, org_id: ORG, show_id: 'show-1', module: 'props', sort_order: i, data: { name: `Prop ${i}` },
  })));
  fakeDb.seed('people', Array.from({ length: crew }, (_, i) => ({
    id: `crew-${pad(i)}`, org_id: ORG, kind: 'crew', name: `Crew ${i}`, phone: null, email: null, assignments: [],
  })));
  fakeDb.seed('inventory_items', Array.from({ length: stock }, (_, i) => ({
    id: `item-${pad(i)}`, org_id: ORG, asset_no: `A${i}`, name: `Item ${i}`, category: 'lighting', total_qty: 1, location: 'Shop',
    cost_per_unit: 0, purchase_date: null, purchase_source: null, purchase_notes: null, units: [], assignments: [],
  })));
  fakeDb.seed('cues', Array.from({ length: cues }, (_, i) => ({
    id: `cue-${pad(i)}`, org_id: ORG, show_id: 'show-1', num: i + 1, dept: 'LX', description: '', fired: false, sort_order: i,
  })));
}

beforeEach(() => seedCompany());

test('a company past 1,000 rows loads every row', async () => {
  seedCompany({ props: 2500, crew: 1200, cues: 1100 });
  const data = await loadOrgData(ORG);
  assert.equal(data.shows[0].props.length, 2500);
  assert.equal(data.crew.length, 1200);
  assert.equal(data.cueSheets['show-1'].length, 1100);
});

test('loading and saving lists nobody changed writes nothing', async () => {
  seedCompany({ props: 1500, crew: 50, stock: 30, cues: 40 });
  const data = await loadOrgData(ORG);
  fakeDb.log = [];
  await saveShows(data.shows, ORG);
  await savePeople('crew', data.crew, ORG);
  await saveInventory(data.inventory, ORG);
  await saveCueSheets(data.cueSheets, ORG);
  assert.deepEqual(fakeDb.writes(), []);
  assert.equal(fakeDb.rows('show_items').length, 1500);
});

test('editing one crew member writes only that row', async () => {
  const data = await loadOrgData(ORG);
  fakeDb.log = [];
  const crew = data.crew.map((p) => (p.id === 'crew-00002' ? { ...p, name: 'New Name' } : p));
  await savePeople('crew', crew, ORG);
  assert.deepEqual(fakeDb.writes(), [['upsert', 'people', ['crew-00002']]]);
  assert.equal(fakeDb.rows('people').find((p) => p.id === 'crew-00002').name, 'New Name');
});

test('removing one prop deletes that prop and nothing else', async () => {
  seedCompany({ props: 1200 });
  const data = await loadOrgData(ORG);
  fakeDb.log = [];
  const show = { ...data.shows[0], props: data.shows[0].props.filter((p) => p.id !== 'prop-00007') };
  await saveShows([show], ORG);
  assert.deepEqual(fakeDb.writes().filter(([a]) => a === 'delete'), [['delete', 'show_items', ['prop-00007']]]);
  assert.equal(fakeDb.rows('show_items').length, 1199);
});

test('removing one cue deletes that cue and keeps the rest', async () => {
  const data = await loadOrgData(ORG);
  fakeDb.log = [];
  await saveCueSheets({ 'show-1': data.cueSheets['show-1'].filter((c) => c.id !== 'cue-00003') }, ORG);
  const deletes = fakeDb.writes().filter(([a]) => a === 'delete');
  assert.deepEqual(deletes, [['delete', 'cues', ['cue-00003']]]);
  assert.equal(fakeDb.rows('cues').length, 4);
});

test("someone else's newer edit is kept, and the rest of my save goes through", async () => {
  const data = await loadOrgData(ORG);
  fakeDb.touch('people', 'crew-00001', { name: 'Their Edit' });
  fakeDb.log = [];
  const crew = data.crew.map((p) => {
    if (p.id === 'crew-00001') return { ...p, name: 'My Edit' };
    if (p.id === 'crew-00004') return { ...p, name: 'Also Mine' };
    return p;
  });
  await assert.rejects(savePeople('crew', crew, ORG), (err) => isSaveClash(err) && err.ids.includes('crew-00001'));
  const rows = fakeDb.rows('people');
  assert.equal(rows.find((p) => p.id === 'crew-00001').name, 'Their Edit');
  assert.equal(rows.find((p) => p.id === 'crew-00004').name, 'Also Mine');
});

test('a stock edit leaves every other item alone', async () => {
  const data = await loadOrgData(ORG);
  fakeDb.log = [];
  const inventory = data.inventory.map((i) => (i.id === 'item-00000' ? { ...i, location: 'Booth' } : i));
  await saveInventory(inventory, ORG);
  assert.deepEqual(fakeDb.writes(), [['upsert', 'inventory_items', ['item-00000']]]);
});
