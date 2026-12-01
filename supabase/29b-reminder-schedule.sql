-- Run the reminder job every 15 minutes.
--
-- Supabase only: needs pg_cron (the clock), pg_net (to call the function) and
-- Vault (where the shared secret lives). It is a separate file from
-- 29-notification-prefs.sql, which has to run anywhere, including the test
-- database. Run 29 first, and deploy the `send-reminders` Edge Function
-- (Verify JWT OFF) before this, or the first runs will just fail harmlessly.
--
-- The function decides what is actually due in each company's time zone, so a
-- run every 15 minutes mostly does nothing: it is the clock, not the decision.
-- Safe to run twice.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- The shared secret: made once, stored encrypted in Vault, never in this
-- repository. The job reads it at run time; the function checks it with
-- verify_reminder_secret(). To rotate it, delete the Vault entry named
-- techdesk_reminder_secret and run this file again.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'techdesk_reminder_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'techdesk_reminder_secret',
      'Shared secret the scheduled job sends to the send-reminders function'
    );
  end if;
end $$;

-- Scheduling under an existing name replaces that job, so this is also how the
-- schedule is changed.
select cron.schedule(
  'techdesk-send-reminders',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := 'https://kuvqyxqymucausiceazc.supabase.co/functions/v1/send-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'techdesk_reminder_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);

-- To stop all reminder emails at once:  select cron.unschedule('techdesk-send-reminders');
-- To see recent runs:  select * from cron.job_run_details order by start_time desc limit 10;
