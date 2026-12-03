-- Proof for 34-limited-readers.sql. Run by tools/limited-readers-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a1','td@a'),
 ('00000000-0000-0000-0000-0000000000b1','crew@a'),
 ('00000000-0000-0000-0000-0000000000b2','lead@a'),
 ('00000000-0000-0000-0000-0000000000b3','cast@a'),
 ('00000000-0000-0000-0000-0000000000b4','mgr@a'),
 ('00000000-0000-0000-0000-0000000000b6','cast2@a'),
 ('00000000-0000-0000-0000-0000000000e1','other@b');
insert into orgs(id,name) values (:'A','Co A'),(:'B','Co B');
insert into org_members(org_id,user_id,role,tier) values
 (:'A','00000000-0000-0000-0000-0000000000a1','admin','admin'),
 (:'A','00000000-0000-0000-0000-0000000000b1','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b2','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b3','member','cast'),
 (:'A','00000000-0000-0000-0000-0000000000b4','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b6','member','cast'),
 (:'B','00000000-0000-0000-0000-0000000000e1','admin','admin');
insert into shows(id,org_id,title) values ('S1',:'A','One');
insert into people(id,org_id,kind,name,user_id,assignments) values
 ('pc',:'A','crew','Crew One','00000000-0000-0000-0000-0000000000b1','[]'),
 ('pa',:'A','actor','Cast Three','00000000-0000-0000-0000-0000000000b3','[{"id":"x","showId":"S1","roleTitle":"Alice"}]'),
 ('pa2',:'A','actor','Cast Six','00000000-0000-0000-0000-0000000000b6','[{"id":"y","showId":"S1","roleTitle":"Bob"}]');
insert into show_items(id,org_id,show_id,module,data) values
 ('sch',:'A','S1','schedule','{}'),
 ('grp',:'A','S1','groups','{}'),
 ('scn',:'A','S1','scenes','{}'),
 ('ch1',:'A','S1','characters','{"name":"Alice"}'),
 ('ch2',:'A','S1','characters','{"name":"Bob"}'),
 ('co1',:'A','S1','costumes','{"characterId":"ch1"}'),
 ('co2',:'A','S1','costumes','{"characterId":"ch2"}'),
 ('co3',:'A','S1','costumes','{"actorId":"pa"}'),
 ('prp',:'A','S1','props','{}'),
 ('set',:'A','S1','set','{}'),
 ('aud',:'A','S1','audio','{}'),
 ('cho',:'A','S1','choreography','{}'),
 ('spub',:'A','S1','script','{"published":true}'),
 ('spri',:'A','S1','script','{"published":false}');
insert into cues(id,org_id,show_id,num,dept,description) values ('q1',:'A','S1',1,'lx','go');
insert into inventory_items(id,org_id,name,cost_per_unit) values ('i1',:'A','Fresnel',120);
insert into calls(id,org_id,show_id,call_date,call_time,label) values ('c1',:'A','S1','2026-12-10','18:00','Load in');
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A','00000000-0000-0000-0000-0000000000b2','S1','["schedule","props"]','[]','[]'),
 (:'A','00000000-0000-0000-0000-0000000000b4','S1','["staff"]','[]','[]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.ids(q text) returns text language plpgsql as $$
declare r text; begin execute 'select coalesce(string_agg(id, '','' order by id), '''') from (' || q || ') t' into r; return r; end $$;

-- ---- cast (Alice) ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into results select 'cast: reads schedule, groups, scenes, characters, published script',
  pg_temp.ids('select id from public.show_items where module in (''schedule'',''groups'',''scenes'',''characters'',''script'')') = 'ch1,ch2,grp,sch,scn,spub';
insert into results select 'cast: own costumes only (by character and by name)',
  pg_temp.ids('select id from public.show_items where module = ''costumes''') = 'co1,co3';
insert into results select 'cast: no props, set, audio or choreography',
  (select count(*) from public.show_items where module in ('props','set','audio','choreography')) = 0;
insert into results select 'cast: unpublished script stays hidden', not exists (select 1 from public.show_items where id = 'spri');
insert into results select 'cast: no cues, inventory or legacy calls',
  (select count(*) from public.cues) = 0 and (select count(*) from public.inventory_items) = 0 and (select count(*) from public.calls) = 0;
insert into results select 'cast: sees only their own membership row', (select count(*) from public.org_members) = 1;
insert into results select 'cast: sees no one''s permission grants', (select count(*) from public.member_permissions) = 0;
insert into results select 'cast: account/email list returns nothing', (select count(*) from public.org_members_list(:'A')) = 0;
insert into results select 'cast: still reads the show', (select count(*) from public.shows) = 1;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b6');
insert into results select 'the other cast member gets Bob''s costume, not Alice''s',
  pg_temp.ids('select id from public.show_items where module = ''costumes''') = 'co2';

-- ---- crew with no edit rights ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into results select 'crew-only: same narrow view, no costumes, no inventory',
  pg_temp.ids('select id from public.show_items') = 'ch1,ch2,grp,sch,scn,spub'
  and (select count(*) from public.inventory_items) = 0 and (select count(*) from public.cues) = 0
  and (select count(*) from public.org_members_list(:'A')) = 0;

-- ---- people with edit rights are NOT limited ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'hand-granted lead keeps full reads (not limited)',
  (select count(*) from public.show_items where module in ('props','set','audio','choreography')) = 4
  and (select count(*) from public.show_items where module = 'costumes') = 3
  and (select count(*) from public.cues) = 1 and (select count(*) from public.inventory_items) = 1
  and (select count(*) from public.org_members) = 6;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
insert into results select 'roster manager keeps full reads and the account list',
  (select count(*) from public.inventory_items) = 1 and (select count(*) from public.org_members_list(:'A')) = 6;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into results select 'admin reads everything and the account list',
  (select count(*) from public.show_items) = 14 and (select count(*) from public.calls) = 1
  and (select count(*) from public.member_permissions) = 2 and (select count(*) from public.org_members_list(:'A')) = 6;

-- ---- the cache must not leak one person's answer to another in a session ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select count(*) from public.inventory_items;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into results select 'switching users mid-session does not reuse the previous answer', (select count(*) from public.inventory_items) = 0;

-- ---- boundaries ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'other company''s admin sees none of company A',
  (select count(*) from public.show_items where org_id = :'A') = 0 and (select count(*) from public.org_members_list(:'A')) = 0;
reset role;
insert into results select 'anon cannot execute the helpers',
  not has_function_privilege('anon','public.is_limited_reader(uuid)','execute')
  and not has_function_privilege('anon','public.is_my_costume(uuid,text,jsonb)','execute');

select name from results where not ok;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from results \gset
\echo :passed passed, :failed failed
do $$ begin if exists (select 1 from results where not ok) then raise exception 'limited-readers checks failed'; end if; end $$;
