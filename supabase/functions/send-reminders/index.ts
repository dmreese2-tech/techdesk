// Supabase Edge Function: send-reminders
//   POST /functions/v1/send-reminders                       (the scheduled job; needs x-reminder-secret)
//   GET|POST /functions/v1/send-reminders/unsubscribe/<token>   (the link at the bottom of every email)
//
// The logic is in src/reminderHandler.js so it can be tested; this file only
// wires it to Deno and to Resend. Deploy the bundled copy (tools/build-functions.mjs
// writes supabase/functions/send-reminders/bundle.ts, one file, no imports) and
// turn OFF "Verify JWT": the scheduler authenticates with its own secret and
// the unsubscribe link is opened from an email, so neither can send a JWT.
//
// Secrets (Edge Functions > Secrets): RESEND_API_KEY. Optional: REMINDER_FROM
// (default "Tech Desk <techdesk@upstage.systems>"), APP_URL.
import { handleReminders } from '../../../src/reminderHandler.js';

declare const Deno: any;

const FROM = Deno.env.get('REMINDER_FROM') || 'Tech Desk <techdesk@upstage.systems>';

async function sendMail({ to, subject, text, html, headers }: { to: string; subject: string; text: string; html: string; headers: Record<string, string> }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, text, html, headers }),
  });
  // Never put the address or the response body in the error: this reaches the logs.
  if (!res.ok) throw new Error(`mail provider answered ${res.status}`);
}

Deno.serve((req: Request) =>
  handleReminders(req, {
    supabaseUrl: Deno.env.get('SUPABASE_URL')!,
    serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    fetchImpl: fetch,
    nowMs: Date.now(),
    appUrl: Deno.env.get('APP_URL') || 'https://apps.upstage.systems/techdesk/',
    sendMail,
    sleep: (ms: number) => new Promise((r) => setTimeout(r, ms)),
  }),
);
