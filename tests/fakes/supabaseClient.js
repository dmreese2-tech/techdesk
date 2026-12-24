// A stand-in for src/supabaseClient.js in tests: an in-memory database with
// just the parts of the Supabase client that persistence.js uses. The test
// runner swaps it in for every import of supabaseClient.js, so no test can
// reach a real project. Like the real API, a read returns at most 1,000 rows
// per request unless .range() asks for a page.
//
// fakeDb.seed(table, rows) fills a table, fakeDb.log lists every write as
// [action, table, ids], and fakeDb.touch(table, id, patch) plays someone else
// saving a row (it moves updated_at, like the database trigger).
const MAX_ROWS = 1000;
const VIEWS = { people_view: 'people' };

let clock = 0;
const stamp = () => `t${String(++clock).padStart(6, '0')}`;

const tables = new Map();
const table = (name) => {
  const real = VIEWS[name] || name;
  if (!tables.has(real)) tables.set(real, new Map());
  return tables.get(real);
};

export const fakeDb = {
  log: [],
  reset() { tables.clear(); this.log = []; },
  seed(name, rows) { const t = table(name); rows.forEach((r) => t.set(r.id, { updated_at: stamp(), ...r })); },
  rows(name) { return [...table(name).values()]; },
  touch(name, id, patch) { const t = table(name); t.set(id, { ...t.get(id), ...patch, updated_at: stamp() }); },
  writes() { return this.log.filter(([action]) => action !== 'read'); },
};

class Query {
  constructor(name) { this.name = name; this.action = 'read'; this.filters = []; this.returning = null; this.limits = null; this.one = false; this.count = false; }
  select(_cols, opts) { if (this.action === 'read') this.count = !!opts?.count; else this.returning = true; return this; }
  eq(col, value) { this.filters.push((r) => r[col] === value); return this; }
  in(col, values) { const set = new Set(values); this.filters.push((r) => set.has(r[col])); return this; }
  order(col) { this.sortBy = col; return this; }
  range(from, to) { this.limits = [from, to]; return this; }
  maybeSingle() { this.one = true; return this; }
  delete() { this.action = 'delete'; return this; }
  upsert(list) { this.action = 'upsert'; this.body = Array.isArray(list) ? list : [list]; return this; }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  run() {
    const t = table(this.name);
    const match = (r) => this.filters.every((f) => f(r));
    if (this.action === 'upsert') {
      const back = this.body.map((r) => { const row = { ...t.get(r.id), ...r, updated_at: stamp() }; t.set(r.id, row); return { ...row }; });
      fakeDb.log.push(['upsert', this.name, this.body.map((r) => r.id)]);
      return { data: this.returning ? back : null, error: null };
    }
    if (this.action === 'delete') {
      const gone = [...t.values()].filter(match).map((r) => r.id);
      gone.forEach((id) => t.delete(id));
      fakeDb.log.push(['delete', this.name, gone]);
      return { data: null, error: null };
    }
    let rows = [...t.values()].filter(match);
    if (this.sortBy) rows.sort((a, b) => String(a[this.sortBy]).localeCompare(String(b[this.sortBy])));
    const total = rows.length;
    rows = this.limits ? rows.slice(this.limits[0], this.limits[1] + 1) : rows;
    rows = rows.slice(0, MAX_ROWS).map((r) => ({ ...r }));
    fakeDb.log.push(['read', this.name, rows.length]);
    if (this.one) return { data: rows[0] || null, error: null };
    return { data: rows, error: null, count: this.count ? total : null };
  }
}

export const supabase = {
  from: (name) => new Query(name),
  rpc: () => Promise.resolve({ data: null, error: null }),
};
export function setViewAsBlock() {}
