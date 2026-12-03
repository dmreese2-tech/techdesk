import { createClient } from '@supabase/supabase-js';
import { guardClient } from './writeGuard.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Fails loudly at startup rather than silently doing nothing later —
  // a missing env var here otherwise looks like "the app is just broken."
  // eslint-disable-next-line no-console
  console.error(
    'Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.local and fill in your Supabase project values.'
  );
}

// While an admin is viewing the app as someone else, every write is refused
// here, under all the screens — see writeGuard.js. A message turns it on,
// null turns it off.
let viewAsBlock = null;
export function setViewAsBlock(message) {
  viewAsBlock = message || null;
}
export const supabase = guardClient(createClient(url || '', anonKey || ''), () => viewAsBlock);
