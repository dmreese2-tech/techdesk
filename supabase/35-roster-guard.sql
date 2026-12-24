-- Nobody but an admin can give themselves more than they have.
--
-- Positions on a roster entry grant modules, through people.user_id (see
-- can_write in 07-permissions.sql). The people policies only ask whether you
-- may edit that kind of roster at all, so until now anyone who could edit the
-- crew list on one show could:
--   - add a crew entry linked to their own account, holding a company-wide
--     position like Production Manager, or
--   - link their own account to someone else's existing entry.
-- Either one hands them the whole company.
--
-- This trigger draws the line in the database, for everyone who isn't an admin:
--   1. Only an admin can link an account to their own roster entry.
--   2. Only an admin or a roster manager (12-roster-managers.sql) can link an
--      account to anyone else's entry, or change which account is linked.
--      Unlinking stays open to whoever may edit that roster.
--   3. Nobody but an admin can change the positions on the entry linked to
--      their own account.
--   4. On an entry that's linked to an account, any position that's added or
--      changed, or every position when the link itself is new, can't give
--      more than the person making the change already has. A company-wide
--      position is for admins to give. A show position needs every module it
--      grants on that show, and every stock category it grants.
-- Entries with no account linked grant nothing, so they stay as easy to edit
-- as before.
--
-- Writes with no signed-in user (the SQL editor, the service role) pass, so
-- data fixes and Edge Functions work as before.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Does the signed-in person hold every stock category?
-- ---------------------------------------------------------------------------
-- The same sources can_write_inventory reads, for the 'inventory' module,
-- which means every category.
create or replace function public.holds_all_inventory(check_org_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_org_admin(check_org_id)
      or exists (
        select 1 from member_permissions mp
        where mp.org_id = check_org_id
          and mp.user_id = auth.uid()
          and mp.granted ? 'inventory'
      )
      or exists (
        select 1
        from org_members m
        join people p on p.org_id = m.org_id and p.user_id = m.user_id
        cross join lateral jsonb_array_elements(coalesce(p.assignments, '[]'::jsonb)) as a
        join position_permissions pp
          on pp.org_id = p.org_id
         and pp.position_kind = p.kind
         and lower(pp.position) = lower(coalesce(a->>'role', a->>'roleTitle', ''))
        where m.org_id = check_org_id
          and m.user_id = auth.uid()
          and m.tier <> 'cast'
          and pp.modules ? 'inventory'
      );
$$;

-- ---------------------------------------------------------------------------
-- 2. May the signed-in person give this one position?
-- ---------------------------------------------------------------------------
-- Returns null when they may, or the reason in plain words when they may not.
create or replace function public.roster_assignment_refusal(check_org_id uuid, check_kind text, assignment jsonb)
returns text
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  pp public.position_permissions;
  position_name text := coalesce(assignment->>'role', assignment->>'roleTitle', '');
  on_show text := nullif(assignment->>'showId', '');
  m text;
  c text;
begin
  select * into pp
  from position_permissions
  where org_id = check_org_id
    and position_kind = check_kind
    and lower(position) = lower(position_name);
  if not found then
    return null;               -- a position with no permissions grants nothing
  end if;

  if pp.company_wide then
    return format('Only an admin can give someone a company-wide position like %s.', pp.position);
  end if;

  for m in select jsonb_array_elements_text(pp.modules) loop
    if m = 'inventory' then
      if not holds_all_inventory(check_org_id) then
        return format('Only someone who can edit all the stock can make someone %s.', pp.position);
      end if;
    elsif m = 'settings' then
      continue;                -- settings stay with admins whatever a position says
    elsif on_show is not null and not can_write(check_org_id, on_show, m) then
      return format('You can''t make someone %s on this show, because that position can edit %s and you can''t.', pp.position, m);
    end if;
  end loop;

  -- Stock categories are granted across the company, whatever the show.
  for c in select jsonb_array_elements_text(pp.inventory_categories) loop
    if not can_write_inventory(check_org_id, c) then
      return format('You can''t make someone %s, because that position can edit the %s stock and you can''t.', pp.position, c);
    end if;
  end loop;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The guard
-- ---------------------------------------------------------------------------
create or replace function public.guard_roster_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  old_user uuid := null;
  old_assignments jsonb := '[]'::jsonb;
  link_changed boolean;
  a jsonb;
  refusal text;
begin
  if me is null or is_org_admin(new.org_id) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- An upsert fires this for every row it sends, before it finds that the
    -- row already exists and turns into an update. The update is checked on
    -- its own, against the real old row, so let the existing ones through here.
    if exists (select 1 from people where id = new.id) then
      return new;
    end if;
  else
    old_user := old.user_id;
    -- Moving an entry to another company or roster makes every position on it new.
    if old.org_id = new.org_id and old.kind = new.kind then
      old_assignments := coalesce(old.assignments, '[]'::jsonb);
    end if;
  end if;

  link_changed := new.user_id is distinct from old_user;

  if link_changed and new.user_id is not null then
    if new.user_id = me then
      raise exception 'Only an admin can link your own account to a roster entry.'
        using errcode = '42501';
    end if;
    if not can_manage_roster(new.org_id) then
      raise exception 'Only an admin or someone who manages the roster can link an account to a roster entry.'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.user_id = me
     and (coalesce(new.assignments, '[]'::jsonb) <> coalesce(old.assignments, '[]'::jsonb)
          or new.kind is distinct from old.kind) then
    raise exception 'Only an admin can change the positions on your own roster entry.'
      using errcode = '42501';
  end if;

  if new.user_id is null then
    return new;                -- no account linked, so its positions grant nothing
  end if;

  for a in select value from jsonb_array_elements(coalesce(new.assignments, '[]'::jsonb)) loop
    if not link_changed
       and exists (select 1 from jsonb_array_elements(old_assignments) o where o.value = a) then
      continue;                -- unchanged, and already allowed
    end if;
    refusal := roster_assignment_refusal(new.org_id, new.kind, a);
    if refusal is not null then
      raise exception '%', refusal using errcode = '42501';
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists people_guard_roster on public.people;
create trigger people_guard_roster
  before insert or update on public.people
  for each row execute function public.guard_roster_entry();

-- ---------------------------------------------------------------------------
-- Check: the guard is attached.
-- ---------------------------------------------------------------------------
select count(*) as roster_guard from pg_trigger where tgname = 'people_guard_roster';
