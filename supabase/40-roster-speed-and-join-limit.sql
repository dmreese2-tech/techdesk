-- 40-roster-speed-and-join-limit.sql
--
-- Two database changes from the code review.
--
-- 1. The people list works out the reader's rights once, not once per row.
--    `people_view` (33-contact-lockdown.sql) asked can_manage_roster() and
--    can_write_people() for every person it returned, three times each, and
--    can_manage_roster() itself walks every show in the company. On a roster
--    of a few hundred people that is thousands of permission checks for one
--    page load. The view below asks each question once per company (and once
--    per company and list kind) and joins the answer in. Who sees which
--    phone, email and account link is exactly what it was.
--
-- 2. Wrong invite codes are limited to 10 tries in 15 minutes per account.
--    join_org_by_code() answered as fast as anyone could ask, so a signed-in
--    account could try codes without limit. A wrong code is now written down
--    and answered with no company (the app already shows "That invite code
--    does not match a company." for that); the 11th wrong try inside 15
--    minutes is refused with a plain message. A right code still joins at
--    once, and wrong tries older than a day are cleared out as they're seen.
--
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------

create or replace view public.people_view
with (security_invoker = off)
as
with my_orgs as materialized (
  select o.org_id, public.can_manage_roster(o.org_id) as manages
  from (select distinct m.org_id from public.org_members m where m.user_id = auth.uid()) o
  where public.is_org_member(o.org_id)
),
my_lists as materialized (
  select l.org_id, l.kind, public.can_write_people(l.org_id, l.kind) as writes
  from (
    select distinct p.org_id, p.kind
    from public.people p
    join my_orgs o on o.org_id = p.org_id
  ) l
)
select
  p.id,
  p.org_id,
  p.kind,
  p.name,
  case when o.manages or l.writes or p.user_id = auth.uid() then p.user_id end as user_id,
  p.assignments,
  p.created_at,
  p.updated_at,
  case when o.manages or l.writes or p.user_id = auth.uid() then p.phone end as phone,
  case when o.manages or l.writes or p.user_id = auth.uid() then p.email end as email
from public.people p
join my_orgs o on o.org_id = p.org_id
join my_lists l on l.org_id = p.org_id and l.kind is not distinct from p.kind;

revoke all on public.people_view from public, anon;
grant select on public.people_view to authenticated;

-- 2 ------------------------------------------------------------------------

create table if not exists public.join_code_misses (
  user_id uuid not null,
  missed_at timestamptz not null default now()
);
create index if not exists join_code_misses_by_user on public.join_code_misses (user_id, missed_at);
alter table public.join_code_misses enable row level security;
-- No policies: only join_org_by_code() (security definer) reads or writes it.
revoke all on public.join_code_misses from public, anon, authenticated;

create or replace function public.join_org_by_code(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.orgs;
  recent integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;

  -- One join at a time per account, so ten tries sent at once still count as ten.
  perform pg_advisory_xact_lock(hashtext('join_org_by_code:' || auth.uid()::text));
  delete from join_code_misses where user_id = auth.uid() and missed_at < now() - interval '1 day';
  select count(*) into recent from join_code_misses
    where user_id = auth.uid() and missed_at > now() - interval '15 minutes';
  if recent >= 10 then
    raise exception 'Too many wrong invite codes. Wait 15 minutes, then try again.';
  end if;

  select * into target from orgs
    where upper(replace(invite_code, ' ', '')) = upper(replace(trim(code), ' ', ''));

  if not found then
    -- Written down, then answered with no company rather than an error, so
    -- the note isn't undone with the request. Still deliberately vague: the
    -- app says only that the code does not match a company.
    insert into join_code_misses (user_id) values (auth.uid());
    return null;
  end if;

  if exists (select 1 from org_members where org_id = target.id and user_id = auth.uid()) then
    return target.id;  -- already in; joining twice is not an error worth showing
  end if;

  insert into org_members (org_id, user_id, tier)
    values (target.id, auth.uid(), target.invite_tier);

  return target.id;
end;
$$;

-- Check: the view has the same ten columns, and the misses table is closed.
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'people_view') as people_view_columns,
  (select relrowsecurity from pg_class where oid = 'public.join_code_misses'::regclass) as misses_locked;
