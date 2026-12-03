-- Contact lockdown: other people's phone numbers and emails are readable only
-- by admins, roster managers and the person themselves.
--
-- WHY. 09-contact-privacy.sql hid phone and email in `people_view`, but the
-- view was security_invoker over the `people` table, and the table itself was
-- readable by every member of the company (`org members read people`). The
-- app reads the view, so the screen looked right; anyone with an account could
-- still ask the API for the table and get every phone number and email. Row
-- security gates rows, not columns, so the fix has to take the table away from
-- ordinary members and give them only the view.
--
-- WHAT CHANGES
--   * `people` rows: readable by roster managers (can_manage_roster: admin, or
--     anyone who may write the Staff module), by whoever may edit that kind of
--     person (can_write_people: a Crew-module writer for crew rows, and so on,
--     because they must read a row to update it), and by the person's own
--     linked account. Nobody else can select the table.
--   * `people_view`: now runs as its owner (no security_invoker) and applies
--     the company-membership test itself. Every member still gets the same
--     rows (the shared company list: names, kinds, assignments), but phone,
--     email and the account link come back null unless the viewer is a roster
--     manager or the row is their own.
--   * Writes are untouched: they still go to `people` under can_write_people.
--
-- Idempotent. Safe to re-run. Old client + new database is fine: the client
-- already reads the view.

-- 1. The table: managers and the owner only ----------------------------------
drop policy if exists "org members read people" on public.people;
drop policy if exists "managers and owner read people" on public.people;
create policy "managers and owner read people" on public.people
  for select using (
    public.is_org_member(org_id)
    and (
      public.can_manage_roster(org_id)
      or public.can_write_people(org_id, kind)
      or user_id = auth.uid()
    )
  );

-- 2. The view: everyone gets the list, only some get the contact details -----
drop view if exists public.people_view;
create view public.people_view
with (security_invoker = off)
as
select
  p.id,
  p.org_id,
  p.kind,
  p.name,
  case when public.can_manage_roster(p.org_id) or public.can_write_people(p.org_id, p.kind) or p.user_id = auth.uid()
       then p.user_id end as user_id,
  p.assignments,
  p.created_at,
  p.updated_at,
  case when public.can_manage_roster(p.org_id) or public.can_write_people(p.org_id, p.kind) or p.user_id = auth.uid()
       then p.phone end as phone,
  case when public.can_manage_roster(p.org_id) or public.can_write_people(p.org_id, p.kind) or p.user_id = auth.uid()
       then p.email end as email
from public.people p
where public.is_org_member(p.org_id);

revoke all on public.people_view from public, anon;
grant select on public.people_view to authenticated;

-- 3. Check --------------------------------------------------------------------
select
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'people' and cmd = 'SELECT') as people_select_policies,
  (select count(*) from pg_policies
    where schemaname = 'public' and tablename = 'people' and policyname = 'org members read people') as old_policy_left;
