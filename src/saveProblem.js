// The words on the save banner (SaveNotices.jsx), kept apart so tests can run them.
export function saveProblemText(problem) {
  if (!problem) return '';
  if (problem.kind === 'refresh') {
    return "TechDesk couldn't load the team's latest changes. Your own changes are still on this screen.";
  }
  const lead = problem.what ? `Your last change to ${problem.what} didn't save.` : "Some of your changes didn't save.";
  return `${lead} Check your connection, then try again. Keep this screen open until it saves.`;
}

// The words when the database refused a change (Postgres 42501). The guards
// added for roster edits, per-show grants and struck shows say in plain words
// why, so show theirs. Postgres's own refusals ("new row violates row-level
// security policy for table ...", "permission denied for table ...") mean
// nothing to a volunteer, so those get the general line.
export const DENIED_GENERAL = "That change wasn't saved because this section isn't yours to edit. Reload to see where it stands.";
const RAW_REFUSAL = /row-level security|permission denied|violates|not authenticated|^\s*$/i;
export function deniedText(error) {
  const said = String((error && error.message) || '').trim();
  if (RAW_REFUSAL.test(said) || said.length > 240) return DENIED_GENERAL;
  return `That change wasn't saved. ${said}${/[.!?]$/.test(said) ? '' : '.'} Reload to see where it stands.`;
}
