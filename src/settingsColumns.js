// Settings columns that were added after the first release. A project that has
// not run the migration for one of them rejects the whole save for the column
// it does not know, naming it in the message. This picks out which one, so the
// rest of Settings can still be saved; anything else is a real failure.
export const OPTIONAL_SETTINGS_COLUMNS = ['logo_url', 'timezone'];

export function missingOptionalColumn(row, error) {
  const message = (error && error.message) || '';
  return OPTIONAL_SETTINGS_COLUMNS.find((c) => c in row && message.includes("'" + c + "'")) || null;
}
