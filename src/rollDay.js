// When the Here / Late / Absent buttons show on a sign-up.
//
// Roll is taken on the day, so a call weeks away shows no buttons: a stray
// tap there marked someone absent before the call had happened. The buttons
// stay after the day, for whoever fills the roll in the next morning, and on
// any sign-up that already has a mark, so a mark set early can still be
// changed or cleared. An entry with no date keeps them, because there is no
// day to wait for.
//
// Dates are the 'YYYY-MM-DD' strings the schedule stores, compared as
// strings, the same way isPastEntry in Schedule.jsx does.
export function rollOpen(entry, today, mark) {
  if (mark && mark !== 'pending') return true;
  const date = String((entry && entry.date) || '');
  return date === '' || date <= String(today || '');
}
