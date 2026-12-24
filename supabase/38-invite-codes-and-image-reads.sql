-- =============================================================================
-- 38: database tidy-ups from the review.
--
--   1. Only admins can read the invite code. Until now every member, cast
--      included, could read it from `orgs` and pass it on.
--   2. Invite codes come from a strong random source. random() isn't meant
--      for secrets.
--   3. Nobody can insert into `orgs` directly. create_org() makes the company
--      and its first admin together; a bare insert made a company nobody
--      could administer.
--   4. Reference images follow the same rule as the rows they belong to, so a
--      limited reader doesn't see pictures from sections they can't read.
--
-- Safe to run more than once. If a column is ever added to `orgs`, run this
-- file again so members can read the new column (see section 1).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The invite code is for admins
-- ---------------------------------------------------------------------------
-- Members keep reading every other column of their company. Postgres can only
-- hide one column by granting the others by name, so the list is built here
-- from the table as it stands.
do $$
declare
  cols text;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols
    from pg_attribute
   where attrelid = 'public.orgs'::regclass and attnum > 0 and not attisdropped
     and attname <> 'invite_code';
  revoke select on public.orgs from anon, authenticated;
  execute format('grant select (%s) on public.orgs to authenticated', cols);
end $$;

-- Settings reads the code through this. Anyone but an admin gets null.
create or replace function public.org_invite_code(check_org_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select invite_code from orgs where id = check_org_id and is_org_admin(check_org_id);
$$;
revoke execute on function public.org_invite_code(uuid) from public, anon;
grant execute on function public.org_invite_code(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Stronger codes
-- ---------------------------------------------------------------------------
-- Same look as before (K4TM-9QXB, no O/0 or I/1/l), but each character comes
-- from gen_random_uuid(), which uses the operating system's secure random
-- source. A byte of 248 or more is skipped so all 31 characters are equally
-- likely.
create or replace function public.generate_invite_code()
returns text
language plpgsql
volatile
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  pool bytea := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
  pos int := 0;
  b int;
  picked text := '';
begin
  while length(picked) < 8 loop
    if pos >= length(pool) then
      pool := uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid());
      pos := 0;
    end if;
    b := get_byte(pool, pos);
    pos := pos + 1;
    -- gen_random_uuid() fixes a few bits for the version and variant; bytes 6
    -- and 8 of each uuid carry them, so they're skipped too.
    if pos % 16 in (7, 9) then
      continue;
    end if;
    if b < 248 then
      picked := picked || substr(alphabet, 1 + b % 31, 1);
    end if;
  end loop;
  return substr(picked, 1, 4) || '-' || substr(picked, 5, 4);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Companies are made by create_org() only
-- ---------------------------------------------------------------------------
drop policy if exists "signed-in users can create an org" on public.orgs;

-- ---------------------------------------------------------------------------
-- 4. Reference images follow their section
-- ---------------------------------------------------------------------------
-- Files live at {orgId}/{showId}/{module}/{imageId}. A limited reader (no edit
-- rights anywhere, see 34-limited-readers.sql) reads only the sections below,
-- the same ones show_items lets them read. Costume pictures stay visible to
-- them: an actor's own costume rows are readable, and the picture of a costume
-- is most of what an actor needs from it.
drop policy if exists "references readable by org members" on storage.objects;
create policy "references readable by org members"
  on storage.objects for select
  using (
    bucket_id = 'references'
    and is_org_member((storage.foldername(name))[1]::uuid)
    and (
      (storage.foldername(name))[3] in ('schedule', 'groups', 'scenes', 'characters', 'script', 'costumes')
      or not is_limited_reader((storage.foldername(name))[1]::uuid)
    )
  );

-- To check by hand:
--   select has_column_privilege('authenticated', 'public.orgs', 'invite_code', 'select');  -- false
--   select public.generate_invite_code();                                               -- e.g. K4TM-9QXB
