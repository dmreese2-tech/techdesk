import { createContext } from 'react';
import { DEFAULT_TIMEZONE } from './ics.js';

// The company's timezone, for anything deep in the tree that turns a
// wall-clock schedule time into a real instant (the calendar download today,
// more later). A context rather than a prop because it would otherwise have to
// be threaded through every schedule screen to reach a button on a card.
export const OrgTimezoneContext = createContext(DEFAULT_TIMEZONE);
