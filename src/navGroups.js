// The side menu, in groups. Nineteen sections in one column were hard to scan,
// so they sit under a few headings that match how a company splits the work.
// Every section id appears exactly once (tests/navGroups.test.mjs checks this
// against the dashboard's list). A group whose sections are all hidden for
// this person drops its heading too.
export const NAV_GROUPS = [
  { label: 'Show', ids: ['dashboard', 'schedule', 'availability', 'scenes', 'characters', 'script'] },
  { label: 'People', ids: ['crew', 'actors', 'musicians', 'staff'] },
  { label: 'Design and build', ids: ['set', 'costumes', 'props', 'choreography'] },
  { label: 'Booth', ids: ['audio', 'runofshow'] },
  { label: 'Stock', ids: ['inventory'] },
  { label: 'Company', ids: ['links', 'settings'] },
];

// The groups this person sees: hidden sections taken out, empty groups dropped.
export function visibleNavGroups(hiddenSections) {
  const hidden = new Set(hiddenSections || []);
  return NAV_GROUPS
    .map((g) => ({ label: g.label, ids: g.ids.filter((id) => !hidden.has(id)) }))
    .filter((g) => g.ids.length > 0);
}
