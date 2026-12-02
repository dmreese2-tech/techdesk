-- 31: sign-up approval and cover requests
--
-- Builds on migration 24 (schedule_signup / schedule_withdraw).
--
-- APPROVAL. A call may set `requireApproval` in its entry data. When it does,
-- a sign-up made by someone WITHOUT the schedule grant is stored with
-- status = 'pending'. Pending sign-ups do not count toward coverage, do not
-- generate reminders or calendar entries, and wait for a schedule editor to
-- confirm or decline them (schedule_decide). A schedule editor signing
-- someone up is always confirmed. Absent status means confirmed, so every
-- existing sign-up keeps its meaning.
--
-- COVER. The person holding a sign-up (or an editor) can flag it
-- `coverRequested` with an optional note (schedule_request_cover). Anyone on
-- the production who is not already in that position can take it over
-- (schedule_take_cover): the sign-up changes hands in one locked
-- transaction, keeping the same hours, stamped `coverFor` with the previous
-- person. Taking cover is immediate even on an approval call, because the
-- position was already confirmed and the editor can see who covered whom.
--
-- Over-sign-up is deliberate in this app (nine people for a call that needs
-- six), so there is no waitlist: "full" is not a state a position reaches.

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

  if not v_manage and v_person.user_id is distinct from v_uid then
    raise exception 'You can only sign yourself up for a position.' using errcode = '42501';
  end if;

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

  if v_person.user_id is distinct from v_uid then
    v_signup := v_signup || jsonb_build_object('addedBy', v_uid);
  end if;

  -- The only change from migration 24: an approval call holds a non-editor's
  -- sign-up until an editor confirms it.
  if not v_manage and coalesce((v_entry->>'requireApproval')::boolean, false) then
    v_signup := v_signup || jsonb_build_object('status', 'pending');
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

-- Confirm or decline a pending sign-up. Editors only.
create or replace function public.schedule_decide(
  p_org uuid, p_show text, p_entry_id text, p_slot_id text,
  p_signup_id text, p_approve boolean
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := auth.uid();
  v_entry jsonb;
  v_slot_idx int;
  v_slot jsonb;
  v_su jsonb;
  v_new jsonb;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '28000';
  end if;
  if not is_org_member(p_org) then
    raise exception 'You are not a member of this company.' using errcode = '42501';
  end if;
  if not can_write(p_org, p_show, 'schedule') then
    raise exception 'Only a schedule editor can confirm or decline sign-ups.' using errcode = '42501';
  end if;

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

  select su into v_su
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
   where su->>'id' = p_signup_id;
  -- Gone already (withdrawn, or another editor decided): nothing to do.
  if v_su is null then
    return v_entry;
  end if;

  if p_approve then
    -- Dropping the key, not writing 'confirmed': absent already means
    -- confirmed, and every reader treats it that way.
    select coalesce(jsonb_agg(case when su->>'id' = p_signup_id then su - 'status' else su end), '[]'::jsonb)
      into v_new
      from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su;
  else
    select coalesce(jsonb_agg(su), '[]'::jsonb) into v_new
      from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
     where su->>'id' is distinct from p_signup_id;
  end if;

  v_entry := jsonb_set(v_entry, array['slots', v_slot_idx::text, 'signups'], v_new);
  update show_items set data = v_entry
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule';
  return v_entry;
end;
$function$;

-- Flag (or unflag) a sign-up as needing cover.
create or replace function public.schedule_request_cover(
  p_org uuid, p_show text, p_entry_id text, p_slot_id text,
  p_signup_id text, p_on boolean, p_note text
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
  v_su jsonb;
  v_owner uuid;
  v_new jsonb;
  v_note text := left(btrim(coalesce(p_note, '')), 200);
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

  select su into v_su
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
   where su->>'id' = p_signup_id;
  if v_su is null then
    raise exception 'That sign-up is no longer on this position.' using errcode = 'P0002';
  end if;

  select user_id into v_owner from people where id = v_su->>'personId' and org_id = p_org;
  if not v_manage and v_owner is distinct from v_uid then
    raise exception 'You can only ask for cover on your own sign-up.' using errcode = '42501';
  end if;
  if v_su->>'status' = 'pending' then
    raise exception 'A pending sign-up has nothing to cover yet. Withdraw it instead.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(
           case when su->>'id' = p_signup_id then
             case when p_on then
               (su - 'coverNote') || jsonb_build_object('coverRequested', true)
                 || case when v_note = '' then '{}'::jsonb else jsonb_build_object('coverNote', v_note) end
             else su - 'coverRequested' - 'coverNote' end
           else su end), '[]'::jsonb)
    into v_new
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su;

  v_entry := jsonb_set(v_entry, array['slots', v_slot_idx::text, 'signups'], v_new);
  update show_items set data = v_entry
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule';
  return v_entry;
end;
$function$;

-- Take over a sign-up that has asked for cover.
create or replace function public.schedule_take_cover(
  p_org uuid, p_show text, p_entry_id text, p_slot_id text,
  p_signup_id text, p_person_id text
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
  v_su jsonb;
  v_person people%rowtype;
  v_on_show boolean;
  v_new jsonb;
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

  select * into v_person from people where id = p_person_id and org_id = p_org;
  if not found then
    raise exception 'That person is not on this company''s roster.' using errcode = 'P0002';
  end if;
  if not v_manage and v_person.user_id is distinct from v_uid then
    raise exception 'You can only take cover for yourself.' using errcode = '42501';
  end if;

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

  select su into v_su
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su
   where su->>'id' = p_signup_id;
  -- Two people reach for the same cover request; the loser lands here.
  if v_su is null then
    raise exception 'That sign-up is gone. Someone else may have just taken it.' using errcode = 'P0002';
  end if;
  if not coalesce((v_su->>'coverRequested')::boolean, false) then
    raise exception 'That sign-up is not asking for cover.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) o
     where o->>'personId' = p_person_id
  ) then
    raise exception '% is already signed up for that position.', v_person.name using errcode = '23505';
  end if;

  select coalesce(jsonb_agg(
           case when su->>'id' = p_signup_id then
             (su - 'coverRequested' - 'coverNote' - 'addedBy')
               || jsonb_build_object('personId', p_person_id, 'coverFor', su->>'personId')
               || case when v_person.user_id is distinct from v_uid
                       then jsonb_build_object('addedBy', v_uid) else '{}'::jsonb end
           else su end), '[]'::jsonb)
    into v_new
    from jsonb_array_elements(coalesce(v_slot->'signups', '[]'::jsonb)) su;

  v_entry := jsonb_set(v_entry, array['slots', v_slot_idx::text, 'signups'], v_new);
  update show_items set data = v_entry
   where id = p_entry_id and org_id = p_org and show_id = p_show and module = 'schedule';
  return v_entry;
end;
$function$;

revoke all on function public.schedule_signup(uuid, text, text, text, text, text, text) from public, anon;
revoke all on function public.schedule_decide(uuid, text, text, text, text, boolean) from public, anon;
revoke all on function public.schedule_request_cover(uuid, text, text, text, text, boolean, text) from public, anon;
revoke all on function public.schedule_take_cover(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.schedule_signup(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.schedule_decide(uuid, text, text, text, text, boolean) to authenticated;
grant execute on function public.schedule_request_cover(uuid, text, text, text, text, boolean, text) to authenticated;
grant execute on function public.schedule_take_cover(uuid, text, text, text, text, text) to authenticated;
