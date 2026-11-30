// Supabase Edge Function: GET /functions/v1/calendar/<token>.ics
//
// The logic is in src/feedHandler.js so it can be tested; this file only wires
// it to Deno. Deploy the bundled copy (tools/build-functions.mjs writes it to
// supabase/functions/calendar/bundle.ts, a single file with no imports) and
// turn OFF "Verify JWT": calendar apps cannot send one. The token in the
// path is the credential.
import { handleCalendar } from '../../../src/feedHandler.js';

declare const Deno: any;

Deno.serve((req: Request) =>
  handleCalendar(req, {
    supabaseUrl: Deno.env.get('SUPABASE_URL')!,
    serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    fetchImpl: fetch,
    nowMs: Date.now(),
    appUrl: Deno.env.get('APP_URL') || 'https://apps.upstage.systems/techdesk/',
  }),
);
