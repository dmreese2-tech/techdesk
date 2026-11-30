-- Company timezone.
--
-- Schedule times in Tech Desk are wall-clock: "6:00 PM" on a date, with no zone
-- attached. That is fine on a screen in the theater, and not enough for
-- anything that leaves the app. A calendar file needs a real instant, and
-- "reminder at 5 pm the evening before" needs to know whose 5 pm. So the
-- company says where it is.
--
-- One zone per company. A touring production would want one per show, and
-- that is a later change; this is the setting every company needs today.
--
-- Stored as an IANA name ("America/New_York"), never an abbreviation: "EST"
-- does not know about daylight saving, and a reminder an hour early twice a
-- year is exactly the kind of bug that makes people stop trusting reminders.
--
-- Auth is untouched.

alter table public.org_settings
  add column if not exists timezone text not null default 'America/New_York';

-- A check constraint cannot look at pg_timezone_names, so a trigger refuses
-- anything the database itself does not recognise. The server-side calendar
-- and reminder code will rely on this column being a real zone.
create or replace function public.org_settings_check_timezone()
returns trigger
language plpgsql
as $$
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown time zone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists org_settings_timezone_check on public.org_settings;
create trigger org_settings_timezone_check
  before insert or update of timezone on public.org_settings
  for each row execute function public.org_settings_check_timezone();

-- Check it landed (read the result; expect one row per company, all valid):
-- select org_id, timezone from public.org_settings;
