-- Limited readers: accounts that can edit nothing see only what they need.
--
-- WHY. Until now every member of a company could read every row of every
-- production table, whatever their tier. A cast or crew login could pull the
-- inventory, the cue sheets, every prop, set piece and sound effect, every
-- other actor's costume record, everyone's permission grants and, through
-- org_members_list, every account's sign-in email. The app only showed them a
-- phone-sized slice; the database handed over the rest on request.
--
-- WHO. A "limited reader" is a member who is not an admin, cannot manage the
-- roster, and can edit no module on any production and no inventory category.
-- It is the same test the app uses to give someone the crew home
-- (crewHome.js isCrewOnly), moved into the database. Everyone with an edit
-- right keeps reading what they read today: a props master is not limited.
--
-- WHAT A LIMITED READER CAN STILL READ
--   shows (the production board), org settings, and these show_items modules:
--   schedule, groups, scenes, characters, and published scripts (unchanged
--   rule). Plus their OWN costumes: the costume names them, or names the
--   character they are cast as.
-- WHAT THEY LOSE
--   inventory, cue sheets, props, set, audio, choreography, links and every
--   other module, other people's costumes, the legacy calls table, other
--   members' rows, the permission-grant table, and the member/email list.
--
-- Idempotent. Safe to re-run. Old client + new database is fine: the client
-- tolerates empty collections.

-- 1. The test ----------------------------------------------------------------
-- Cached per transaction (one API request) because it runs inside row-level
-- policies and answering it walks every show.
create or replace function public.is_limited_reader(check_org_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  k text := 'td.lim_' || md5(coalesce(auth.uid()::text, '') || check_org_id::text);
  cached text := nullif(current_setting(k, true), '');
  res boolean;
begin
  if cached is not null then
    return cached::boolean;
  end if;
  res := auth.uid() is not null
    and public.is_org_member(check_org_id)
    and not exists (
      select 1 from org_members m
      where m.org_id = check_org_id and m.user_id = auth.uid() and m.tier = 'admin'
    )
    and not public.can_manage_roster(check_org_id)
    and not exists (select 1 from public.my_writable_modules(check_org_id))
    and not exists (select 1 from public.my_writable_inventory(check_org_id));
  perform set_config(k, res::text, true);
  return res;
end;
$$;
revoke all on function public.is_limited_reader(uuid) from public, anon;
grant execute on function public.is_limited_reader(uuid) to authenticated;

-- Is this costume the signed-in person's own? It names one of their roster
-- records, or names a character they are cast as (matched on the role title,
-- which is how casting is recorded). Security definer so it can read
-- show_items without recursing into show_items' own read policy.
create or replace function public.is_my_costume(check_org_id uuid, check_show_id text, item jsonb)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from people p
      where p.org_id = check_org_id and p.user_id = auth.uid()
        and p.id = item->>'actorId'
    )
    or exists (
      select 1
      from show_items ch
      join people p on p.org_id = check_org_id and p.user_id = auth.uid()
      cross join lateral jsonb_array_elements(coalesce(p.assignments, '[]'::jsonb)) a
      where ch.org_id = check_org_id and ch.show_id = check_show_id
        and ch.module = 'characters'
        and ch.id = item->>'characterId'
        and a->>'showId' = check_show_id
        and lower(btrim(coalesce(a->>'roleTitle', a->>'role', ''))) = lower(btrim(coalesce(ch.data->>'name', '')))
        and btrim(coalesce(ch.data->>'name', '')) <> ''
    )
  );
$$;
revoke all on function public.is_my_costume(uuid, text, jsonb) from public, anon;
grant execute on function public.is_my_costume(uuid, text, jsonb) to authenticated;

-- 2. show_items --------------------------------------------------------------
drop policy if exists "org members read show_items" on public.show_items;
create policy "org members read show_items" on public.show_items
  for select using (
    public.is_org_member(org_id)
    -- unchanged: unpublished scripts are for people who can write scripts
    and (
      module <> 'script'
      or (data ->> 'published')::boolean is true
      or public.can_write(org_id, show_id, 'script')
    )
    and (
      module in ('schedule', 'groups', 'scenes', 'characters', 'script')
      or not public.is_limited_reader(org_id)
      or (module = 'costumes' and public.is_my_costume(org_id, show_id, data))
    )
  );

-- 3. Tables a limited reader does not need at all ----------------------------
drop policy if exists "org members read cues" on public.cues;
create policy "org members read cues" on public.cues
  for select using (public.is_org_member(org_id) and not public.is_limited_reader(org_id));

drop policy if exists "org members read inventory_items" on public.inventory_items;
create policy "org members read inventory_items" on public.inventory_items
  for select using (public.is_org_member(org_id) and not public.is_limited_reader(org_id));

drop policy if exists "org members read calls" on public.calls;
create policy "org members read calls" on public.calls
  for select using (public.is_org_member(org_id) and not public.is_limited_reader(org_id));

-- 4. Membership and grants: your own rows only --------------------------------
drop policy if exists "members can read their org's membership" on public.org_members;
create policy "members can read their org's membership" on public.org_members
  for select using (
    public.is_org_member(org_id)
    and (user_id = auth.uid() or not public.is_limited_reader(org_id))
  );

drop policy if exists "members read member permissions" on public.member_permissions;
create policy "members read member permissions" on public.member_permissions
  for select using (
    public.is_org_member(org_id)
    and (user_id = auth.uid() or not public.is_limited_reader(org_id))
  );

-- 5. The account list (sign-in emails): roster managers and admins only ------
-- Same body as 23-members-last-activity.sql; only the guard changes, from
-- "is a member" to "can manage the roster".
-- Dropped and recreated in the same batch (as 20 and 23 did), so a database
-- still on an older return shape comes out the same as the live one.
drop function if exists public.org_members_list(uuid);

create or replace function public.org_members_list(check_org_id uuid)
returns table (
  user_id uuid,
  email text,
  role text,
  tier text,
  person_id text,
  person_name text,
  person_kind text,
  joined_at timestamptz,
  last_sign_in_at timestamptz,
  last_active_at timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  select
    m.user_id,
    u.email::text,
    m.role,
    m.tier,
    p.id,
    p.name,
    p.kind,
    m.created_at,
    u.last_sign_in_at,
    m.last_active_at
  from org_members m
  join auth.users u on u.id = m.user_id
  left join people p on p.org_id = m.org_id and p.user_id = m.user_id
  where m.org_id = check_org_id
    and public.can_manage_roster(check_org_id)
  order by m.created_at;
$$;
revoke execute on function public.org_members_list(uuid) from public;
grant execute on function public.org_members_list(uuid) to authenticated;

-- 6. Check --------------------------------------------------------------------
select
  (select count(*) from pg_proc where proname in ('is_limited_reader', 'is_my_costume')
     and pronamespace = 'public'::regnamespace) as helper_functions,
  (select count(*) from pg_policies where schemaname = 'public'
     and policyname in ('org members read show_items', 'org members read cues',
                        'org members read inventory_items', 'org members read calls',
                        'members can read their org''s membership',
                        'members read member permissions')) as policies;
