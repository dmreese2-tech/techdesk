import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guardClient, READ_ONLY_RPCS, VIEW_AS_CODE } from '../src/writeGuard.js';

// A fake with the same shape as supabase-js: thenable builders, rpc, storage.
function fake() {
  const calls = [];
  const builder = (table) => {
    const b = {
      select: (...a) => (calls.push(['select', table]), b),
      insert: (...a) => (calls.push(['insert', table]), b),
      update: (...a) => (calls.push(['update', table]), b),
      upsert: (...a) => (calls.push(['upsert', table]), b),
      delete: (...a) => (calls.push(['delete', table]), b),
      eq: () => b,
      single: () => b,
      then: (res) => Promise.resolve({ data: [{ ok: true }], error: null }).then(res),
    };
    return b;
  };
  const bucket = (name) => ({
    upload: async () => (calls.push(['upload', name]), { data: {}, error: null }),
    remove: async () => (calls.push(['remove', name]), { data: {}, error: null }),
    download: async () => (calls.push(['download', name]), { data: 'x', error: null }),
    createSignedUrls: async () => (calls.push(['signed', name]), { data: [], error: null }),
  });
  return {
    calls,
    client: {
      marker: 'client',
      from: (t) => builder(t),
      rpc: (name) => (calls.push(['rpc', name]), Promise.resolve({ data: 1, error: null })),
      storage: { from: bucket },
      functions: { invoke: async (n) => (calls.push(['invoke', n]), { data: 1, error: null }) },
      auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) },
    },
  };
}

test('with no block set, everything passes straight through', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => null);
  await g.from('shows').insert({}).select().single();
  await g.rpc('schedule_signup');
  await g.storage.from('b').upload('p', 'f');
  assert.deepEqual(calls.map((c) => c[0]), ['insert', 'select', 'rpc', 'upload']);
});

test('while blocked, insert/update/upsert/delete never reach the database', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => 'Viewing as Pat');
  for (const verb of ['insert', 'update', 'upsert', 'delete']) {
    const r = await g.from('people')[verb]({ a: 1 }).eq('id', 1).select().single();
    assert.equal(r.data, null);
    assert.equal(r.error.code, VIEW_AS_CODE);
    assert.equal(r.error.message, 'Viewing as Pat');
  }
  assert.equal(calls.length, 0);
});

test('reads still work while blocked, including chained filters', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => 'Viewing as Pat');
  const r = await g.from('people').select('*').eq('id', 1);
  assert.equal(r.error, null);
  assert.deepEqual(calls, [['select', 'people']]);
});

test('rpc is deny-by-default while blocked; the read-only list gets through', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => 'Viewing as Pat');
  for (const name of ['schedule_signup', 'schedule_withdraw', 'schedule_decide', 'set_notification_prefs', 'reset_calendar_feed', 'get_calendar_feed', 'some_function_added_next_year']) {
    const r = await g.rpc(name, {});
    assert.equal(r.error.code, VIEW_AS_CODE, name);
  }
  assert.equal(calls.length, 0);
  for (const name of READ_ONLY_RPCS) await g.rpc(name, {});
  assert.equal(calls.length, READ_ONLY_RPCS.size);
});

test('a refused write can be awaited, .then()ed and .catch()ed without throwing', async () => {
  const { client } = fake();
  const g = guardClient(client, () => 'x');
  const a = await g.from('t').upsert({});
  let b;
  await g.from('t').delete().then((r) => { b = r; });
  const c = await g.from('t').insert({}).catch(() => 'threw');
  assert.equal(a.error.code, VIEW_AS_CODE);
  assert.equal(b.error.code, VIEW_AS_CODE);
  assert.equal(c.error.code, VIEW_AS_CODE);
});

test('storage uploads and removals are refused, downloads and signed URLs are not', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => 'x');
  assert.equal((await g.storage.from('scripts').upload('p', 'f')).error.code, VIEW_AS_CODE);
  assert.equal((await g.storage.from('scripts').remove(['p'])).error.code, VIEW_AS_CODE);
  await g.storage.from('scripts').download('p');
  await g.storage.from('scripts').createSignedUrls(['p'], 60);
  assert.deepEqual(calls, [['download', 'scripts'], ['signed', 'scripts']]);
});

test('edge function calls are refused while blocked', async () => {
  const { client, calls } = fake();
  const g = guardClient(client, () => 'x');
  assert.equal((await g.functions.invoke('send-reminders')).error.code, VIEW_AS_CODE);
  assert.equal(calls.length, 0);
});

test('turning the block off restores writes, and auth passes through', async () => {
  const { client, calls } = fake();
  let block = 'on';
  const g = guardClient(client, () => block);
  await g.from('shows').insert({});
  assert.equal(calls.length, 0);
  block = null;
  await g.from('shows').insert({});
  assert.deepEqual(calls, [['insert', 'shows']]);
  assert.equal((await g.auth.getUser()).data.user.id, 'u');
});
