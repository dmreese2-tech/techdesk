-- 24: schedule_signup / schedule_withdraw
--
-- RECONSTRUCTED from the live database (pg_get_functiondef, 2026-12-01).
-- These functions were applied by hand in an earlier session and never
-- committed; this file restores them to the repo so migrations 31+ can build
-- on a known base. It is idempotent (create or replace) and re-running it on
-- live leaves both bodies unchanged (md5 of the whitespace-normalised bodies
-- matches). One difference: live let `anon` execute them; this revokes that.
-- Both reject a null auth.uid() anyway, so nothing signed-in changes.
--
-- Why they exist: cast, band and general hands do not hold
-- can_write(org, show, 'schedule'), so they cannot update show_items directly.
-- These security-definer functions own the sign-up rules and return the
-- updated entry.

create or replace function public.schedule_signup(
  p_org uuid, p_show text, p_entry_id text, p_slot_id text,
  p_person_id text, p_from text, p_to text
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_manage boolean;
  v_entry jsonb;
  v_slot_idx int;
  v_slot jsonb;
  v_person people%rowtype;
  v_on_show boolean;
  v_signup jsonb;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '28000';
  end if;
  if not is_org_member(p_org) then
    raise exception 'You are not a member of this company.' using errcode = '42501';
  end if;

  v_manage := can_write(p_org, p_show, 'schedule');

  -- Lock the row for the length of the transaction: two people claiming the
  -- last position at the same moment is the ordinary case on a strike call,
  -- and a read-modify-write on jsonb without this loses one of them.
  select data into v_entry
    from show_items
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule'
     for update;
  if v_entry is null then
    raise exception 'That schedule entry no longer exists.' using errcode = 'P0002';
  end if;

  select * into v_person from people where id = p_person_id and org_id = p_org;
  if not found then
    raise exception 'That person is not on this company''s roster.' using errcode = 'P0002';
  end if;

  -- Signing somebody else up is a schedule grant. Signing yourself up is not.
  if not v_manage and v_person.user_id is distinct from v_uid then
    raise exception 'You can only sign yourself up for a position.' using errcode = '42501';
  end if;

  -- On the production — on ANY roster. This is the line migration 24 drew
  -- through the roster the position named, and the line this migration moves.
  select exists (
    select 1 from jsonb_array_elements(coalesce(v_person.assignments, '[]'::jsonb)) a
     where a->>'showId' = p_show
  ) into v_on_show;
  if not v_on_show then
    raise exception '% is not on this production. Add them to the show on the People page first.', v_person.name
      using errcode = '42501';
  end if;

  select (idx - 1)::int, s into v_slot_idx, v_slot
    from jsonb_array_elements(coalesce(v_entry->'slots', '[]'::jsonb)) with ordinality as t(s, idx)
   where s->>'id' = p_slot_id;
  if v_slot_idx is null then
    raise exception 'That position is no longer on this call.' using errcode = 'P0002';
  end if;

  -- Not open, and you are not the one who opens it.
  if not v_manage and not coalesce((v_entry->>'openSignup')::boolean, false) then
    raise exception 'This call is not open for sign-ups yet.' using errcode = '42501';
  end if;

  if exists (
    select 1 from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
     where su->>'personId' = p_person_id
  ) then
    raise exception '% is already signed up for that position.', v_person.name
      using errcode = '23505';
  end if;

  v_signup := jsonb_build_object(
    'id', 'su-' || gen_random_uuid()::text,
    'personId', p_person_id,
    'from', coalesce(p_from, ''),
    'to', coalesce(p_to, '')
  );

  -- Stamped only when somebody else entered it. Absent is the ordinary case
  -- and needs no explanation; present is the case that gets argued about on a
  -- Monday morning.
  if v_person.user_id is distinct from v_uid then
    v_signup := v_signup || jsonb_build_object('addedBy', v_uid);
  end if;

  v_entry := jsonb_set(
    v_entry,
    array['slots', v_slot_idx::text, 'signups'],
    coalesce(v_slot->'signups', '[]'::jsonb) || jsonb_build_array(v_signup)
  );

  update show_items set data = v_entry
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule';

  return v_entry;
end;
$function$;

create or replace function public.schedule_withdraw(
  p_org uuid, p_show text, p_entry_id text, p_slot_id text, p_signup_id text
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_manage boolean;
  v_entry jsonb;
  v_slot_idx int;
  v_slot jsonb;
  v_person_id text;
  v_owner uuid;
  v_kept jsonb;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '28000';
  end if;
  if not is_org_member(p_org) then
    raise exception 'You are not a member of this company.' using errcode = '42501';
  end if;

  v_manage := can_write(p_org, p_show, 'schedule');

  select data into v_entry
    from show_items
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule'
     for update;
  if v_entry is null then
    raise exception 'That schedule entry no longer exists.' using errcode = 'P0002';
  end if;

  select (idx - 1)::int, s into v_slot_idx, v_slot
    from jsonb_array_elements(coalesce(v_entry->'slots', '[]'::jsonb)) with ordinality as t(s, idx)
   where s->>'id' = p_slot_id;
  if v_slot_idx is null then
    raise exception 'That position is no longer on this call.' using errcode = 'P0002';
  end if;

  select su->>'personId' into v_person_id
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
   where su->>'id' = p_signup_id;

  -- Already gone. Someone withdrew on another device, or the button was
  -- double-clicked; either way the world is in the state that was asked for,
  -- so hand back the entry rather than an error.
  if v_person_id is null then
    return v_entry;
  end if;

  select user_id into v_owner from people where id = v_person_id and org_id = p_org;
  if not v_manage and v_owner is distinct from v_uid then
    raise exception 'You can only withdraw your own sign-up.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(su), '[]'::jsonb) into v_kept
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
   where su->>'id' is distinct from p_signup_id;

  v_entry := jsonb_set(v_entry, array['slots', v_slot_idx::text, 'signups'], v_kept);

  update show_items set data = v_entry
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule';

  return v_entry;
end;
$function$;

revoke all on function public.schedule_signup(uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.schedule_withdraw(uuid, text, text, text, text) from public, anon;
grant execute on function public.schedule_signup(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.schedule_withdraw(uuid, text, text, text, text) to authenticated;
