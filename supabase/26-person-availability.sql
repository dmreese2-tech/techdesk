-- Availability and conflicts.
--
-- A crew member tells the company when they cannot work, and — optionally —
-- when they are explicitly free. The schedule uses it three ways: it warns a
-- person before they sign up for a call that collides with something they
-- told us, it warns them about a collision with another call they already
-- hold (on ANY show), and it shows the stage manager who is free, who has a
-- conflict and who has not answered, call by call.
--
-- Deliberately not a show_items module. Availability belongs to a PERSON, not
-- to a production — a conflict on a Tuesday evening is true for every show the
-- company runs — and show_items is gated by can_write(org, show, module),
-- which is exactly the wrong question here. The rule is simply:
--
--   you may read and write your own rows;
--   an admin, or anyone who can write the schedule on at least one show, may
--   read and write everyone's, because they are the ones building the call.
--
-- Nobody else — not another crew member, not cast — can read a row. A reason
-- ("my daughter's recital") is not for the company at large.
--
-- Two kinds of row. 'unavailable' is a conflict. 'available' is the person
-- saying "I have looked, and I am free" for a stretch of dates; without it
-- "no conflicts on file" cannot be told apart from "has not answered yet",
-- and the second is the one a stage manager has to chase.
--
-- A row covers start_date..end_date inclusive. weekdays (0 = Sunday .. 6 =
-- Saturday, matching JavaScript's Date.getDay) narrows it to those days of the
-- week inside the range; null means every day. start_time/end_time narrow it
-- to part of the day; both null means all day. No overnight rows: end_time
-- must be after start_time, and a night away is two rows or a date range.
--
-- Auth is untouched. This migration only reads auth.uid().

-- ---------------------------------------------------------------------------
-- 1. The table
-- ---------------------------------------------------------------------------
create table if not exists public.person_availability (
  id         text primary key default gen_random_uuid()::text,
  org_id     uuid not null references public.orgs(id) on delete cascade,
  person_id  text not null references public.people(id) on delete cascade,
  kind       text not null default 'unavailable'
               check (kind in ('unavailable', 'available')),
  start_date date not null,
  end_date   date not null,
  start_time time,
  end_time   time,
  weekdays   smallint[],
  reason     text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint availability_dates_ordered check (end_date >= start_date),
  constraint availability_times_paired  check ((start_time is null) = (end_time is null)),
  constraint availability_times_ordered check (start_time is null or end_time > start_time),
  constraint availability_weekdays_valid check (
    weekdays is null
    or (cardinality(weekdays) between 1 and 7
        and weekdays <@ array[0,1,2,3,4,5,6]::smallint[])
  ),
  constraint availability_reason_length check (char_length(reason) <= 500)
);

create index if not exists person_availability_person_idx
  on public.person_availability(org_id, person_id, start_date);

drop trigger if exists person_availability_updated_at on public.person_availability;
create trigger person_availability_updated_at
  before update on public.person_availability
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. The two questions every policy asks
-- ---------------------------------------------------------------------------
-- security definer so they can read people / org_members / member grants
-- regardless of the caller's own row-level rights.

-- Is this roster record linked to the signed-in account, in a company the
-- account belongs to?
create or replace function public.owns_person(check_org_id uuid, check_person_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and is_org_member(check_org_id)
    and exists (
      select 1 from people p
      where p.id = check_person_id
        and p.org_id = check_org_id
        and p.user_id = auth.uid()
    );
$$;

-- Admin, or able to write the schedule on at least one show. The same test the
-- call sheet itself uses (can_write), asked once per show.
create or replace function public.can_manage_availability(check_org_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and (
      -- tier, not is_org_admin(): that still reads the legacy `role` column,
      -- which is due to be dropped. can_write reads tier, so this agrees with it.
      exists (
        select 1 from org_members m
        where m.org_id = check_org_id and m.user_id = auth.uid() and m.tier = 'admin'
      )
      or exists (
        select 1 from shows s
        where s.org_id = check_org_id
          and can_write(check_org_id, s.id, 'schedule')
      )
    );
$$;

-- A row may only point at a person who is in the same company as the row.
create or replace function public.person_in_org(check_org_id uuid, check_person_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from people p where p.id = check_person_id and p.org_id = check_org_id
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Row-level security
-- ---------------------------------------------------------------------------
alter table public.person_availability enable row level security;

drop policy if exists "read own availability or manage" on public.person_availability;
create policy "read own availability or manage" on public.person_availability
  for select using (
    owns_person(org_id, person_id) or can_manage_availability(org_id)
  );

drop policy if exists "write own availability or manage" on public.person_availability;
create policy "write own availability or manage" on public.person_availability
  for insert with check (
    person_in_org(org_id, person_id)
    and (owns_person(org_id, person_id) or can_manage_availability(org_id))
  );

drop policy if exists "change own availability or manage" on public.person_availability;
create policy "change own availability or manage" on public.person_availability
  for update
  using (owns_person(org_id, person_id) or can_manage_availability(org_id))
  with check (
    person_in_org(org_id, person_id)
    and (owns_person(org_id, person_id) or can_manage_availability(org_id))
  );

drop policy if exists "delete own availability or manage" on public.person_availability;
create policy "delete own availability or manage" on public.person_availability
  for delete using (owns_person(org_id, person_id) or can_manage_availability(org_id));

-- Newer Supabase projects do not grant these automatically.
grant select, insert, update, delete on public.person_availability to authenticated;
grant execute on function public.owns_person(uuid, text) to authenticated;
grant execute on function public.can_manage_availability(uuid) to authenticated;
grant execute on function public.person_in_org(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Check it landed (run with the SQL editor tab focused, and read the
--    result — the editor has been seen showing a previous query's output).
-- ---------------------------------------------------------------------------
-- select count(*) as policies from pg_policies where tablename = 'person_availability';  -- expect 4
