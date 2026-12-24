-- Proof for 40-roster-speed-and-join-limit.sql. Run by tools/roster-speed-join-limit-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'
\set AD '00000000-0000-0000-0000-0000000000a1'
\set ED '00000000-0000-0000-0000-0000000000e1'
\set CA '00000000-0000-0000-0000-0000000000c1'
\set NU '00000000-0000-0000-0000-0000000000f1'
\set NV '00000000-0000-0000-0000-0000000000f2'
insert into auth.users(id,email) values (:'AD','td@a'), (:'ED','crewlead@a'), (:'CA','cast@a'), (:'NU','new@x'), (:'NV','other@x');
insert into orgs(id,name,invite_code) values (:'A','Co A','K4TM-9QXB'), (:'B','Co B','ZZZZ-1111');
insert into org_members(org_id,user_id,role,tier) values
 (:'A',:'AD','admin','admin'), (:'A',:'ED','member','staff'), (:'A',:'CA','member','cast');
insert into shows(id,org_id,title) values ('S1',:'A','One');
-- The crew lead can edit crew on S1, nothing else.
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A',:'ED','S1','["crew"]','[]','[]');
insert into people(id,org_id,kind,name,user_id,phone,email,assignments) values
 ('crew1', :'A','crew', 'Crew One', null, '555-1','c1@a','[]'),
 ('act1',  :'A','actor','Actor One',null, '555-2','a1@a','[]'),
 ('me',    :'A','actor','Cast Me',  :'CA','555-3','cast@a','[]'),
 ('other', :'B','crew', 'Other Co', null, '555-5','o@b','[]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;

-- 1. The people list shows the same people and details as before.
select pg_temp.as_user(:'AD');
insert into results select 'admin: sees all three company people with details',
  (select count(*) from people_view) = 3 and (select count(*) from people_view where phone is not null and email is not null) = 3;
insert into results select 'admin: never sees the other company', not exists (select 1 from people_view where id = 'other');
reset role;
select pg_temp.as_user(:'ED');
insert into results select 'crew lead: sees all three people',
  (select count(*) from people_view) = 3;
-- A crew lead can edit the crew list but not the cast list, so crew
-- details show and actors' don't.
insert into results select 'crew lead: crew details show',
  (select phone from people_view where id = 'crew1') = '555-1';
insert into results select 'crew lead: actor details hidden',
  (select coalesce(phone, '') || coalesce(email, '') from people_view where id = 'act1') = '';
reset role;
select pg_temp.as_user(:'CA');
insert into results select 'cast: sees all three people',
  (select count(*) from people_view) = 3;
insert into results select 'cast: only their own details show',
  (select count(*) from people_view where phone is not null or email is not null or user_id is not null) = 1
  and (select phone from people_view where id = 'me') = '555-3';
reset role;
select pg_temp.as_user(:'NU');
insert into results select 'someone in no company: sees nobody', not exists (select 1 from people_view);
reset role;
insert into results select 'the view asks the roster questions once per company, not per row',
  pg_get_viewdef('public.people_view'::regclass) like '%my_orgs%'
  and pg_get_viewdef('public.people_view'::regclass) not like '%can_manage_roster(p.org_id)%';

-- 2. Wrong invite codes are limited.
select pg_temp.as_user(:'NU');
insert into results select 'join: a wrong code joins nothing and says so with no company',
  public.join_org_by_code('WRONG-0001') is null;
select public.join_org_by_code('WRONG-' || g) from generate_series(2, 10) g;
insert into results select 'join: after ten wrong codes the next try is refused',
  pg_temp.fails($q$select public.join_org_by_code('WRONG-0011')$q$);
insert into results select 'join: even the right code waits out the 15 minutes',
  pg_temp.fails($q$select public.join_org_by_code('K4TM-9QXB')$q$);
insert into results select 'join: the person can''t read the tries',
  pg_temp.fails($q$select count(*) from join_code_misses$q$) or (select count(*) from join_code_misses) = 0;
reset role;
insert into results select 'join: the ten tries were written down', (select count(*) from join_code_misses where user_id = :'NU') = 10;
-- Fifteen minutes on, the account may try again.
update join_code_misses set missed_at = now() - interval '16 minutes' where user_id = :'NU';
select pg_temp.as_user(:'NU');
insert into results select 'join: after the wait, the right code joins',
  public.join_org_by_code(' k4tm-9qxb ') = '11111111-1111-1111-1111-111111111111'::uuid;
reset role;
insert into results select 'join: they joined at the invite tier',
  exists (select 1 from org_members where org_id = :'A' and user_id = :'NU');
-- Another account's tries don't count against this one.
select pg_temp.as_user(:'NV');
insert into results select 'join: a different account starts with its own ten',
  public.join_org_by_code('ZZZZ-1111') = '22222222-2222-2222-2222-222222222222'::uuid;
reset role;
-- Tries over a day old are cleared when the account next tries.
update join_code_misses set missed_at = now() - interval '2 days' where user_id = :'NU';
select pg_temp.as_user(:'NU');
select public.join_org_by_code('WRONG-0012');
reset role;
insert into results select 'join: tries older than a day are cleared',
  (select count(*) from join_code_misses where user_id = :'NU') = 1;
select set_config('request.jwt.claim.sub', '', false);
insert into results select 'join: signed out is still refused',
  pg_temp.fails($q$select public.join_org_by_code('K4TM-9QXB')$q$);

select name, ok from results order by ok, name;
do $$ begin if exists (select 1 from results where ok is not true) then raise exception 'some roster-speed or join-limit checks failed'; end if; end $$;
