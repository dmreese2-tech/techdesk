-- 24-schedule-signup-rpc.sql
--
-- RECOVERED. Never committed; copied from the live project (schema
-- inventory, 2026-12-24). The file name is the one src/persistence.js points
-- to. The live definitions already carry migration 25's change (anyone on
-- the production may claim an open position, whichever roster it names), so
-- this one file holds both 24 and 25.
--
-- Signing up for a position on a call, and withdrawing, go through these
-- security definer functions so the rules live in the database: lock the
-- entry, check the person is on the production, and only let someone sign
-- up or withdraw for themselves unless they can write the schedule.
-- Safe to run again.

CREATE OR REPLACE FUNCTION public.tdx_person_is_me(p_org uuid, p_person_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from people
    where id = p_person_id and org_id = p_org and user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.tdx_person_on_show(p_org uuid, p_show text, p_person_id text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from people p, jsonb_array_elements(coalesce(p.assignments, '[]'::jsonb)) a
    where p.id = p_person_id and p.org_id = p_org and a->>'showId' = p_show
  );
$function$;

CREATE OR REPLACE FUNCTION public.schedule_signup(p_org uuid, p_show text, p_entry_id text, p_slot_id text, p_person_id text, p_from text, p_to text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_manage   boolean;
  v_entry    jsonb;
  v_slot_idx int;
  v_slot     jsonb;
  v_person   people%rowtype;
  v_on_show  boolean;
  v_signup   jsonb;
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
    select 1
    from jsonb_array_elements(coalesce(v_person.assignments, '[]'::jsonb)) a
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
    raise exception '% is already signed up for that position.', v_person.name using errcode = '23505';
  end if;

  v_signup := jsonb_build_object(
    'id',       'su-' || gen_random_uuid()::text,
    'personId', p_person_id,
    'from',     coalesce(p_from, ''),
    'to',       coalesce(p_to, '')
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

CREATE OR REPLACE FUNCTION public.schedule_withdraw(p_org uuid, p_show text, p_entry_id text, p_slot_id text, p_signup_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_manage    boolean;
  v_entry     jsonb;
  v_slot_idx  int;
  v_slot      jsonb;
  v_person_id text;
  v_owner     uuid;
  v_kept      jsonb;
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
