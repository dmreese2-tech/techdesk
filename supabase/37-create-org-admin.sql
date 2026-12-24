-- 37-create-org-admin.sql
--
-- Whoever creates a company becomes its admin.
--
-- create_org inserted the creator with role 'admin', but since
-- 04-accounts-and-identity.sql the tier column decides, and the
-- org_members_sync_role trigger rewrites role from tier on every insert.
-- tier defaulted to 'staff', so the creator came out as staff and a brand-new
-- company had no admin at all: nobody could change its settings, invite code
-- or anyone's tier.
--
-- This sets tier = 'admin' on that first membership, and refuses a blank
-- company name. Safe to run twice.

create or replace function public.create_org(org_name text)
returns orgs
language plpgsql
security definer
set search_path = public
as $$
declare
  new_org orgs;
  clean_name text := btrim(coalesce(org_name, ''));
begin
  -- SECURITY DEFINER bypasses RLS, so the auth check has to be explicit here.
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if clean_name = '' then
    raise exception 'Give the company a name.' using errcode = '22023';
  end if;

  insert into orgs (name) values (left(clean_name, 120)) returning * into new_org;

  insert into org_members (org_id, user_id, tier)
    values (new_org.id, auth.uid(), 'admin');

  return new_org;
end $$;

-- Only signed-in users. `anon` must not be able to call this.
revoke execute on function public.create_org(text) from public;
grant execute on function public.create_org(text) to authenticated;

-- Check (read-only): companies with no admin. Any made with create_org since
-- 04 ran will show here. A plain update of tier from the SQL editor won't fix
-- one: the tier guard in 12-roster-managers.sql (org_members_protect_tier)
-- refuses tier changes from anyone who isn't already an admin there, and the
-- SQL editor has no signed-in user.
-- select o.id, o.name, o.created_at
-- from orgs o
-- where not exists (select 1 from org_members m where m.org_id = o.id and m.tier = 'admin')
-- order by o.created_at;
