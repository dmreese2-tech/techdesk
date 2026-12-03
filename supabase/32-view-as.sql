-- 32: admin "view as" — what a member would see, without becoming them.
--
-- The app decides what a person sees from three things the DATABASE works out
-- for the signed-in account: what they may write (can_write, via position
-- grants, hand grants and revokes), whether they manage the roster, and which
-- roster records are linked to them. An admin looking at the app as a crew
-- member needs those answers for the OTHER person. Re-implementing can_write
-- in the client would drift the first time a rule changed, so this asks the
-- same functions the real account would hit.
--
-- It does that by pointing auth.uid() at the target for the length of the
-- call only (set_config with is_local = true, so it cannot outlive the
-- transaction) and calling my_writable_modules / my_writable_inventory /
-- can_manage_roster unchanged. Nothing is written. Admin only, and only for a
-- member of the same company.
--
-- This is a READ-ONLY view. Emulation never lets the admin act as the person:
-- the client refuses every write while it is on (see supabaseClient.js).

create or replace function public.view_as_members(p_org uuid)
returns table (
  user_id uuid,
  email text,
  role text,
  tier text,
  person_names text,
  person_kinds text[]
)
language plpgsql
security definer
stable
set search_path to 'public'
as $function$
begin
  if auth.uid() is null or not is_org_admin(p_org) then
    raise exception 'Only an administrator can view the app as someone else.' using errcode = '42501';
  end if;

  return query
    select m.user_id,
           u.email::text,
           m.role::text,
           m.tier::text,
           (select string_agg(p.name, ', ' order by p.name) from people p
             where p.org_id = p_org and p.user_id = m.user_id),
           (select coalesce(array_agg(distinct p.kind::text), '{}') from people p
             where p.org_id = p_org and p.user_id = m.user_id)
      from org_members m
      join auth.users u on u.id = m.user_id
     where m.org_id = p_org
     order by (select min(p.name) from people p where p.org_id = p_org and p.user_id = m.user_id) nulls last,
              u.email;
end;
$function$;

create or replace function public.view_as_snapshot(p_org uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
  v_role text;
  v_tier text;
  v_email text;
  v_modules jsonb;
  v_inventory jsonb;
  v_manage boolean;
  v_people jsonb;
begin
  -- Checked as the real caller, before anything is pointed at anyone else.
  if auth.uid() is null or not is_org_admin(p_org) then
    raise exception 'Only an administrator can view the app as someone else.' using errcode = '42501';
  end if;

  select m.role, m.tier, u.email::text into v_role, v_tier, v_email
    from org_members m join auth.users u on u.id = m.user_id
   where m.org_id = p_org and m.user_id = p_user;
  if not found then
    raise exception 'That person is not a member of this company.' using errcode = 'P0002';
  end if;

  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);

  select coalesce(jsonb_agg(jsonb_build_object('showId', w.show_id, 'module', w.module)), '[]'::jsonb)
    into v_modules from my_writable_modules(p_org) w;
  select coalesce(jsonb_agg(i.category), '[]'::jsonb)
    into v_inventory from my_writable_inventory(p_org) i;
  v_manage := can_manage_roster(p_org);

  -- Back to the real caller. Local anyway; restored so nothing after this
  -- line in the same transaction can mistake the target for the caller.
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'name', p.name, 'kind', p.kind,
           'assignments', coalesce(p.assignments, '[]'::jsonb)) order by p.created_at), '[]'::jsonb)
    into v_people
    from people p where p.org_id = p_org and p.user_id = p_user;

  return jsonb_build_object(
    'userId', p_user,
    'email', v_email,
    'role', v_role,
    'tier', v_tier,
    'canManageRoster', v_manage,
    'writableModules', v_modules,
    'writableInventory', v_inventory,
    'people', v_people
  );
end;
$function$;

revoke all on function public.view_as_members(uuid) from public, anon;
revoke all on function public.view_as_snapshot(uuid, uuid) from public, anon;
grant execute on function public.view_as_members(uuid) to authenticated;
grant execute on function public.view_as_snapshot(uuid, uuid) to authenticated;
