-- Proof for 32-view-as.sql. Run by tools/view-as-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a1','td@a'),
 ('00000000-0000-0000-0000-0000000000b1','crew@a'),
 ('00000000-0000-0000-0000-0000000000b2','lead@a'),
 ('00000000-0000-0000-0000-0000000000b3','cast@a'),
 ('00000000-0000-0000-0000-0000000000e1','other@b');
insert into orgs(id,name) values (:'A','Co A'),(:'B','Co B');
insert into org_members(org_id,user_id,role,tier) values
 (:'A','00000000-0000-0000-0000-0000000000a1','admin','admin'),
 (:'A','00000000-0000-0000-0000-0000000000b1','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b2','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b3','member','cast'),
 (:'B','00000000-0000-0000-0000-0000000000e1','admin','admin');
insert into shows(id,org_id,title) values ('S1',:'A','One'),('S2',:'A','Two');
insert into people(id,org_id,kind,name,user_id,assignments) values
 ('pc',:'A','crew','Crew One','00000000-0000-0000-0000-0000000000b1','[{"showId":"S1","role":"Deck"}]'),
 ('pl',:'A','crew','Lead Two','00000000-0000-0000-0000-0000000000b2','[{"showId":"S1","role":"Stage Manager"}]'),
 ('pa',:'A','actor','Cast Three','00000000-0000-0000-0000-0000000000b3','[{"showId":"S1","roleTitle":"Lead"}]');
-- the lead was handed schedule + props on S1 by hand; the crew member had props revoked
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A','00000000-0000-0000-0000-0000000000b2','S1','["schedule","props"]','[]','[]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text, code text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlstate = code; end $$;
-- the modules the REAL account would see, asked as that account
create or replace function pg_temp.real_modules(org uuid, uid text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', uid, false);
  select coalesce(jsonb_agg(jsonb_build_object('showId',show_id,'module',module) order by show_id, module),'[]') into r from my_writable_modules(org);
  return r;
end $$;

-- ---- the answer matches what the real account gets, for every kind of member ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
create temp table snap as select u, public.view_as_snapshot(:'A'::uuid, u::uuid) as s
  from (values ('00000000-0000-0000-0000-0000000000b1'),('00000000-0000-0000-0000-0000000000b2'),('00000000-0000-0000-0000-0000000000b3'),('00000000-0000-0000-0000-0000000000a1')) v(u);
grant select on snap to authenticated;

reset role;
do $$
declare r record; real_m jsonb; snap_m jsonb; ok boolean;
begin
  for r in select u, s from snap loop
    real_m := pg_temp.real_modules('11111111-1111-1111-1111-111111111111'::uuid, r.u);
    select coalesce(jsonb_agg(e order by e->>'showId', e->>'module'),'[]') into snap_m from jsonb_array_elements(r.s->'writableModules') e;
    insert into results values ('writable modules for '||r.u||' equal the real account''s', real_m = snap_m);
  end loop;
end $$;

insert into results select 'crew member (staff tier, Deck) cannot write the schedule',
  not (s->'writableModules' @> '[{"showId":"S1","module":"schedule"}]') from snap where u like '%b1';
insert into results select 'hand-granted member can write schedule and props on S1 only',
  (s->'writableModules' @> '[{"showId":"S1","module":"schedule"},{"showId":"S1","module":"props"}]')
  and not (s->'writableModules' @> '[{"showId":"S2","module":"schedule"}]') from snap where u like '%b2';
insert into results select 'cast member writes nothing', jsonb_array_length(s->'writableModules') = 0 from snap where u like '%b3';
insert into results select 'admin target writes everything on both shows', jsonb_array_length(s->'writableModules') >= 34 from snap where u like '%a1';
insert into results select 'tier and linked roster records come back',
  s->>'tier' = 'staff' and s->>'email' = 'crew@a' and s->'people'->0->>'id' = 'pc' and s->'people'->0->>'name' = 'Crew One' from snap where u like '%b1';
insert into results select 'roster management matches the real account',
  (select (s->>'canManageRoster')::boolean from snap where u like '%b1') = false
  and (select (s->>'canManageRoster')::boolean from snap where u like '%a1') = true;

-- ---- caller identity is untouched, in the same transaction ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare before_uid uuid := auth.uid(); after_uid uuid; ignored jsonb;
begin
  ignored := public.view_as_snapshot('11111111-1111-1111-1111-111111111111'::uuid, '00000000-0000-0000-0000-0000000000b1'::uuid);
  after_uid := auth.uid();
  insert into results values ('auth.uid() is the admin again after the call, same transaction', before_uid = after_uid and after_uid = '00000000-0000-0000-0000-0000000000a1');
  insert into results values ('admin is still an admin afterwards', is_org_admin('11111111-1111-1111-1111-111111111111'::uuid));
end $$;

-- ---- only admins, only their own company ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into results select 'crew member cannot view as anyone (42501)', pg_temp.fails($$select public.view_as_snapshot('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b2')$$, '42501');
insert into results select 'crew member cannot list members for view-as (42501)', pg_temp.fails($$select * from public.view_as_members('11111111-1111-1111-1111-111111111111')$$, '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'admin of another company is refused (42501)', pg_temp.fails($$select public.view_as_snapshot('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b1')$$, '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into results select 'target outside the company is refused (P0002)', pg_temp.fails($$select public.view_as_snapshot('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1')$$, 'P0002');
insert into results select 'unknown target is refused (P0002)', pg_temp.fails($$select public.view_as_snapshot('11111111-1111-1111-1111-111111111111','99999999-9999-9999-9999-999999999999')$$, 'P0002');

-- ---- the member picker ----
insert into results select 'picker lists the four members, with linked names',
  (select count(*) from public.view_as_members(:'A')) = 4
  and (select person_names from public.view_as_members(:'A') where email = 'crew@a') = 'Crew One';
insert into results select 'picker never lists the other company''s members',
  not exists (select 1 from public.view_as_members(:'A') where email = 'other@b');

-- ---- grants ----
reset role;
insert into results select 'anon cannot execute either function',
  not has_function_privilege('anon','public.view_as_snapshot(uuid,uuid)','execute')
  and not has_function_privilege('anon','public.view_as_members(uuid)','execute');

select name from results where not ok;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from results \gset
\echo :passed passed, :failed failed
do $$ begin if exists (select 1 from results where not ok) then raise exception 'view-as checks failed'; end if; end $$;
