// The words on the save banner (SaveNotices.jsx), kept apart so tests can run them.
export function saveProblemText(problem) {
  if (!problem) return '';
  if (problem.kind === 'refresh') {
    return "TechDesk couldn't load the team's latest changes. Your own changes are still on this screen.";
  }
  const lead = problem.what ? `Your last change to ${problem.what} didn't save.` : "Some of your changes didn't save.";
  return `${lead} Check your connection, then try again. Keep this screen open until it saves.`;
}
