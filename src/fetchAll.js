// Read every row a query matches, a page at a time.
//
// Supabase's API hands back at most "Max rows" rows per request (1,000 unless
// the project changes it) and says nothing when it stops short. loadOrgData
// used to read each table in one request, so a company with more than 1,000
// show items or cues loaded only some of them, and the saves that replace a
// show's set of items then deleted the rest.
//
// `makeQuery` builds a fresh query each time (a Supabase query can only be
// sent once). It must ask for an exact count, `select('*', { count: 'exact' })`,
// and give a stable order, `.order('id')`, so pages neither skip nor repeat
// rows. Paging stops when the rows read reach that count, or a page comes back
// empty, so it works whatever the project's Max rows setting is, even below
// the page size asked for here.
export const PAGE_SIZE = 1000;

export async function fetchAllRows(makeQuery, pageSize = PAGE_SIZE) {
  const rows = [];
  for (;;) {
    const { data, error, count } = await makeQuery().range(rows.length, rows.length + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length === 0) break;
    if (typeof count === 'number' ? rows.length >= count : page.length < pageSize) break;
  }
  return rows;
}
