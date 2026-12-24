-- =============================================================================
-- 39: a Crew, Actors, Musicians or Staff grant on one show covers that show.
--
-- Until now the people policies asked only whether you could edit that kind
-- of person on any show (can_write_people), so Crew on Show 1 let you edit
-- crew on every show in the company. Douglas decided a grant covers one show.
--
-- The policies stay as they are, and this trigger draws the per-show line for
-- everyone who isn't an admin:
--   1. Adding a person: every show they're put on must be one you can edit
--      that list for.
--   2. Changing who's on a show (adding, changing or removing someone's
--      assignment there) needs that list on that show.
--   3. Changing a person's own details (name, phone, notes and so on) needs
--      that list on at least one show they're on, before or after the
--      change. Someone on no show yet stays open to anyone who may edit that
--      list somewhere, so a new person can be added and then cast.
--   4. Removing a person entirely needs that list on every show they're on.
-- Who an entry is linked to (user_id) is left to 35-roster-guard.sql.
--
-- Writes with no signed-in user (the SQL editor, the service role) pass, so
-- data fixes and Edge Functions work as before.
--
-- Safe to run twice.
-- =============================================================================

-- The module that governs a kind of person, as can_write_people maps it.
create or replace function public.people_module(check_kind text)
returns text
language sql
immutable
as $$
  select case check_kind
    when 'crew' then 'crew'
    when 'actor' then 'actors'
    when 'musician' then 'musicians'
    else 'staff' end;
$$;

-- The shows a person is on, from their assignments.
create or replace function public.people_shows(assignments jsonb)
returns text[]
language sql
immutable
as $$
  select coalesce(array_agg(distinct a->>'showId') filter (where nullif(a->>'showId', '') is not null), '{}')
  from jsonb_array_elements(case when jsonb_typeof(assignments) = 'array' then assignments else '[]'::jsonb end) a;
$$;

-- One show's assignments, in a fixed order, so two versions can be compared.
create or replace function public.people_show_assignments(assignments jsonb, check_show text)
returns jsonb
language sql
immutable
as $$
  select coalesce(jsonb_agg(a order by a::text), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(assignments) = 'array' then assignments else '[]'::jsonb end) a
  where a->>'showId' = check_show;
$$;

create or replace function public.guard_roster_by_show()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  row_org uuid := coalesce(new.org_id, old.org_id);
  row_kind text := coalesce(new.kind, old.kind);
  module text := people_module(coalesce(new.kind, old.kind));
  list_name text := case coalesce(new.kind, old.kind)
    when 'crew' then 'crew' when 'actor' then 'actors' when 'musician' then 'musicians' else 'staff' end;
  s text;
  before_shows text[];
  after_shows text[];
  touches_mine boolean;
begin
  if me is null or is_org_admin(row_org) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    -- An upsert fires this for rows that already exist before it turns into
    -- an update, which is then checked against the real old row.
    if exists (select 1 from people where id = new.id) then
      return new;
    end if;
    foreach s in array people_shows(new.assignments) loop
      if not can_write(row_org, s, module) then
        raise exception 'You can only add % to shows where you can edit the % list.', list_name, list_name
          using errcode = '42501';
      end if;
    end loop;
    return new;
  end if;

  before_shows := people_shows(old.assignments);

  if tg_op = 'DELETE' then
    foreach s in array before_shows loop
      if not can_write(row_org, s, module) then
        raise exception 'This person is also on a show where you can''t edit the % list, so you can''t remove them. Take them off your show instead.', list_name
          using errcode = '42501';
      end if;
    end loop;
    return old;
  end if;

  -- UPDATE
  after_shows := people_shows(new.assignments);
  foreach s in array (select coalesce(array_agg(distinct x), '{}') from unnest(before_shows || after_shows) x) loop
    if people_show_assignments(old.assignments, s) is distinct from people_show_assignments(new.assignments, s)
       and not can_write(row_org, s, module) then
      raise exception 'You can only change who''s on shows where you can edit the % list.', list_name
        using errcode = '42501';
    end if;
  end loop;

  if (to_jsonb(new) - 'assignments' - 'updated_at' - 'user_id') is distinct from
     (to_jsonb(old) - 'assignments' - 'updated_at' - 'user_id') then
    if cardinality(before_shows) > 0 then
      select exists (
        select 1 from unnest(before_shows || after_shows) x where can_write(row_org, x, module)
      ) into touches_mine;
      if not touches_mine then
        raise exception 'This person isn''t on a show where you can edit the % list, so their details aren''t yours to change.', list_name
          using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_roster_by_show() from public, anon, authenticated;

drop trigger if exists people_guard_by_show on public.people;
create trigger people_guard_by_show
  before insert or update or delete on public.people
  for each row execute function public.guard_roster_by_show();

-- To check by hand: one row, enabled = O.
--   select tgname, tgenabled from pg_trigger where tgname = 'people_guard_by_show';
