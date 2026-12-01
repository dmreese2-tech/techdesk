-- Reminder emails: who wants which, and what has already been sent.
--
-- Three tables/functions' worth of rules, all in service of one promise: nobody
-- is emailed twice for the same thing, and anybody can stop it in one tap.
--
--   notification_prefs   one row per person per company: which emails they get,
--                        plus a secret token that powers the one-click
--                        "stop these emails" link at the bottom of every email.
--                        A person reads and changes ONLY their own, and only
--                        through the two functions below.
--   notification_log     what was sent, keyed so a retried run cannot send the
--                        same reminder twice. The `send-reminders` Edge
--                        Function (service role) is the only thing that touches it.
--
-- Defaults: the evening-before and open-positions emails are ON, because a
-- reminder nobody opted into is the whole point; the manager alert (a later
-- phase) is OFF. The first email a person ever gets carries the unsubscribe link.
--
-- The scheduled job itself is a separate file (29b-reminder-schedule.sql)
-- because it needs pg_cron, pg_net and Vault, which only Supabase has.
--
-- Auth is untouched: this reads auth.uid() and org membership, nothing else.

create table if not exists public.notification_prefs (
  user_id        uuid not null references auth.users(id) on delete cascade,
  org_id         uuid not null references public.orgs(id) on delete cascade,
  evening_before boolean not null default true,
  open_digest    boolean not null default true,
  manager_alerts boolean not null default false,
  unsub_token    text not null unique default public.new_calendar_token() check (unsub_token ~ '^[0-9a-f]{64}$'),
  updated_at     timestamptz not null default now(),
  primary key (user_id, org_id)
);

alter table public.notification_prefs enable row level security;
drop policy if exists notification_prefs_select_own on public.notification_prefs;
create policy notification_prefs_select_own on public.notification_prefs
  for select to authenticated using (user_id = auth.uid());
revoke all on public.notification_prefs from anon, authenticated;
grant select (user_id, org_id, evening_before, open_digest, manager_alerts, updated_at) on public.notification_prefs to authenticated;

create table if not exists public.notification_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id  uuid not null references public.orgs(id) on delete cascade,
  kind    text not null check (kind in ('evening', 'digest', 'changed', 'short_staffed')),
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, org_id, kind, key)
);
alter table public.notification_log enable row level security;
revoke all on public.notification_log from anon, authenticated;

-- Your settings for this company (made with the defaults the first time you ask).
create or replace function public.get_notification_prefs(check_org_id uuid)
returns table (evening_before boolean, open_digest boolean, manager_alerts boolean)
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
  return query select p.evening_before, p.open_digest, p.manager_alerts
    from notification_prefs p where p.user_id = auth.uid() and p.org_id = check_org_id;
end;
$$;

-- Change them. null means "leave as is", so a switch can be flipped alone.
create or replace function public.set_notification_prefs(check_org_id uuid, new_evening_before boolean default null, new_open_digest boolean default null)
returns table (evening_before boolean, open_digest boolean, manager_alerts boolean)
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
         updated_at     = now()
   where p.user_id = auth.uid() and p.org_id = check_org_id;
  return query select p.evening_before, p.open_digest, p.manager_alerts
    from notification_prefs p where p.user_id = auth.uid() and p.org_id = check_org_id;
end;
$$;

-- ---- service role only ------------------------------------------------------
-- A row for every member who does not have one yet, so every reminder can
-- carry an unsubscribe token. Called by the Edge Function before each run.
create or replace function public.ensure_notification_prefs(check_org_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into notification_prefs (user_id, org_id)
  select m.user_id, m.org_id from org_members m where m.org_id = check_org_id
  on conflict (user_id, org_id) do nothing;
$$;

-- The one-click link. Turns every reminder off for the person who holds the
-- token, and says whether the token was real.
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
     set evening_before = false, open_digest = false, manager_alerts = false, updated_at = now()
   where unsub_token = token;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- Is this the shared secret the scheduled job sends? It lives in Supabase
-- Vault, not in this repository. Where Vault does not exist (a test database)
-- nothing matches, so the answer is always no.
create or replace function public.verify_reminder_secret(candidate text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare stored text;
begin
  if candidate is null or length(candidate) < 32 then return false; end if;
  if to_regclass('vault.decrypted_secrets') is null then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into stored using 'techdesk_reminder_secret';
  return stored is not null and stored = candidate;
end;
$$;

revoke execute on function public.get_notification_prefs(uuid) from public, anon;
revoke execute on function public.set_notification_prefs(uuid, boolean, boolean) from public, anon;
revoke execute on function public.ensure_notification_prefs(uuid) from public, anon, authenticated;
revoke execute on function public.unsubscribe_notifications(text) from public, anon, authenticated;
revoke execute on function public.verify_reminder_secret(text) from public, anon, authenticated;
grant execute on function public.get_notification_prefs(uuid) to authenticated;
grant execute on function public.set_notification_prefs(uuid, boolean, boolean) to authenticated;
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.ensure_notification_prefs(uuid) to service_role;
    grant execute on function public.unsubscribe_notifications(text) to service_role;
    grant execute on function public.verify_reminder_secret(text) to service_role;
  end if;
end $$;
