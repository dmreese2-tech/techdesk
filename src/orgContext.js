import { createContext } from 'react';
import { DEFAULT_TIMEZONE } from './ics.js';

// The company's timezone, for anything deep in the tree that turns a
// wall-clock schedule time into a real instant (the calendar download today,
// more later). A context rather than a prop because it would otherwise have to
// be threaded through every schedule screen to reach a button on a card.
export const OrgTimezoneContext = createContext(DEFAULT_TIMEZONE);

// Approval and cover actions for the sign-up sheet (migration 31):
// { decide, requestCover, takeCover } — each async, each resolving once the
// server's answer has been applied. Absent (null) where the screen cannot
// offer them, which hides the buttons instead of leaving dead ones. A context
// for the same reason as the timezone: the sheet sits five components below
// the dashboard and these are the only three things it needs from it.
export const SignupActionsContext = createContext(null);
