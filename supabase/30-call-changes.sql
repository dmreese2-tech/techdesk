-- Phase 4 of reminders: "your call changed / was cancelled" emails and the
-- short-staffed alert for company admins.
--
-- Adds, on top of 29-notification-prefs.sql:
--   * notification_prefs.call_changes  on by default: a change to a call you are on
--                                      is the email people most want.
--   * call_snapshots                   what each upcoming call looked like the last
--                                      time the reminder job looked, so the next run
--                                      can tell what moved or disappeared. Service
--                                      role only. No trigger on show_items: schedule
--                                      edits can never be slowed or broken by this.
--   * get/set_notification_prefs now carry call_changes and manager_alerts.
--   * unsubscribe_notifications also turns call_changes off.
--
-- Safe to run twice. Auth is untouched.

alter table public.notification_prefs
  add column if not exists call_changes boolean not null default true;

grant select (call_changes) on public.notification_prefs to authenticated;

create table if not exists public.call_snapshots (
  org_id     uuid not null references public.orgs(id) on delete cascade,
  entry_id   text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (org_id, entry_id)
);
alter table public.call_snapshots enable row level security;
revoke all on public.call_snapshots from anon, authenticated;

-- The return type changes, so the old functions have to go first.
drop function if exists public.get_notification_prefs(uuid);
drop function if exists public.set_notification_prefs(uuid, boolean, boolean);

create or replace function public.get_notification_prefs(check_org_id uuid)
returns table (evening_before boolean, open_digest boolean, manager_alerts boolean, call_changes boolean)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_org_member(check_org_id) then
    raise exception 'Not a member of this company' using errcode = '42501';
  end if;
  insert into notification_prefs (user_id, org_id) values (auth.uid(), check_org_id)
    on conflict (user_id, org_id) do nothing;
  return query select p.evening_before, p.open_digest, p.manager_alerts, p.call_changes
    from notification_prefs p where p.user_id = auth.uid() and p.org_id = check_org_id;
end;
$$;

-- null means "leave as is", so one switch can be flipped alone.
create or replace function public.set_notification_prefs(
  check_org_id uuid,
  new_evening_before boolean default null,
  new_open_digest boolean default null,
  new_call_changes boolean default null,
  new_manager_alerts boolean default null)
returns table (evening_before boolean, open_digest boolean, manager_alerts boolean, call_changes boolean)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_org_member(check_org_id) then
    raise exception 'Not a member of this company' using errcode = '42501';
  end if;
  insert into notification_prefs (user_id, org_id) values (auth.uid(), check_org_id)
    on conflict (user_id, org_id) do nothing;
  update notification_prefs p
     set evening_before = coalesce(new_evening_before, p.evening_before),
         open_digest    = coalesce(new_open_digest, p.open_digest),
         call_changes   = coalesce(new_call_changes, p.call_changes),
         manager_alerts = coalesce(new_manager_alerts, p.manager_alerts),
         updated_at     = now()
   where p.user_id = auth.uid() and p.org_id = check_org_id;
  return query select p.evening_before, p.open_digest, p.manager_alerts, p.call_changes
    from notification_prefs p where p.user_id = auth.uid() and p.org_id = check_org_id;
end;
$$;

create or replace function public.unsubscribe_notifications(token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then return false; end if;
  update notification_prefs
     set evening_before = false, open_digest = false, manager_alerts = false, call_changes = false, updated_at = now()
   where unsub_token = token;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke execute on function public.get_notification_prefs(uuid) from public, anon;
revoke execute on function public.set_notification_prefs(uuid, boolean, boolean, boolean, boolean) from public, anon;
revoke execute on function public.unsubscribe_notifications(text) from public, anon, authenticated;
grant execute on function public.get_notification_prefs(uuid) to authenticated;
grant execute on function public.set_notification_prefs(uuid, boolean, boolean, boolean, boolean) to authenticated;
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.unsubscribe_notifications(text) to service_role;
    grant all on public.call_snapshots to service_role;
  end if;
end $$;
