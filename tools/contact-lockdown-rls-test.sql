-- Proof for 33-contact-lockdown.sql. Run by tools/contact-lockdown-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a1','td@a'),
 ('00000000-0000-0000-0000-0000000000b1','crew@a'),
 ('00000000-0000-0000-0000-0000000000b2','lead@a'),
 ('00000000-0000-0000-0000-0000000000b3','cast@a'),
 ('00000000-0000-0000-0000-0000000000b4','mgr@a'),
 ('00000000-0000-0000-0000-0000000000b5','crewed@a'),
 ('00000000-0000-0000-0000-0000000000e1','other@b');
insert into orgs(id,name) values (:'A','Co A'),(:'B','Co B');
insert into org_members(org_id,user_id,role,tier) values
 (:'A','00000000-0000-0000-0000-0000000000a1','admin','admin'),
 (:'A','00000000-0000-0000-0000-0000000000b1','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b2','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b3','member','cast'),
 (:'A','00000000-0000-0000-0000-0000000000b4','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b5','member','staff'),
 (:'B','00000000-0000-0000-0000-0000000000e1','admin','admin');
insert into shows(id,org_id,title) values ('S1',:'A','One');
insert into people(id,org_id,kind,name,user_id,phone,email,assignments) values
 ('pc',:'A','crew','Crew One','00000000-0000-0000-0000-0000000000b1','555-0001','crew@a','[]'),
 ('pl',:'A','crew','Lead Two','00000000-0000-0000-0000-0000000000b2','555-0002','lead@a','[]'),
 ('pa',:'A','actor','Cast Three','00000000-0000-0000-0000-0000000000b3','555-0003','cast@a','[]'),
 ('pa2',:'A','actor','Cast Four',null,'555-0004','four@a','[]'),
 ('pcr',:'A','crew','Crew Five','00000000-0000-0000-0000-0000000000b5','555-0005','crewed@a','[]'),
 ('pb',:'B','crew','Other Co',null,'555-0099','b@b','[]');
-- b2: schedule + props by hand (no roster rights). b4: Staff module (roster manager). b5: Crew module (edits crew rows only).
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A','00000000-0000-0000-0000-0000000000b2','S1','["schedule","props"]','[]','[]'),
 (:'A','00000000-0000-0000-0000-0000000000b4','S1','["staff"]','[]','[]'),
 (:'A','00000000-0000-0000-0000-0000000000b5','S1','["crew"]','[]','[]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text, code text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlstate = code; end $$;

create or replace function pg_temp.rows_changed(q text) returns int language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n; end $$;

-- ---- cast: the list, but no one else's details ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into results select 'cast: the table gives only their own row', (select count(*) from public.people) = 1 and (select id from public.people) = 'pa';
insert into results select 'cast: the list still shows all five company people', (select count(*) from public.people_view) = 5;
insert into results select 'cast: other people have no phone or email in the list',
  (select count(*) from public.people_view where id <> 'pa' and (phone is not null or email is not null)) = 0;
insert into results select 'cast: their own phone and email are visible',
  (select phone||email from public.people_view where id = 'pa') = '555-0003cast@a';
insert into results select 'cast: other people''s account links are hidden',
  (select count(*) from public.people_view where id <> 'pa' and user_id is not null) = 0;
insert into results select 'cast: never sees the other company', not exists (select 1 from public.people_view where id = 'pb');
insert into results select 'cast: cannot edit someone else''s row',
  pg_temp.rows_changed($q$update public.people set phone = 'x' where id = 'pc'$q$) = 0;

-- ---- crew with no roster rights ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into results select 'crew: table gives only their own row', (select count(*) from public.people) = 1;
insert into results select 'crew: list is complete but contacts hidden',
  (select count(*) from public.people_view) = 5
  and (select count(*) from public.people_view where id <> 'pc' and (phone is not null or email is not null)) = 0;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'hand-granted lead (schedule/props): contacts still hidden',
  (select count(*) from public.people_view where id <> 'pl' and (phone is not null or email is not null)) = 0
  and (select count(*) from public.people) = 1;

-- ---- who does see contacts ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into results select 'admin: sees every contact, in table and list',
  (select count(*) from public.people) = 5
  and (select count(*) from public.people_view where phone is not null and email is not null) = 5;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b4');
insert into results select 'roster manager (Staff module): sees every contact',
  (select count(*) from public.people_view where phone is not null and email is not null) = 5
  and (select count(*) from public.people) = 5;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b5');
insert into results select 'Crew-module editor: sees crew contacts, not actors''',
  (select count(*) from public.people_view where kind = 'crew' and phone is not null) = 3
  and (select count(*) from public.people_view where kind = 'actor' and (phone is not null or email is not null)) = 0;
insert into results select 'Crew-module editor: can still edit a crew row',
  pg_temp.rows_changed($q$update public.people set phone = '555-9999' where id = 'pc'$q$) = 1;
insert into results select 'Crew-module editor: cannot edit an actor row',
  pg_temp.rows_changed($q$update public.people set phone = 'x' where id = 'pa'$q$) = 0;

-- ---- company and anon boundaries ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'other company''s admin sees none of company A',
  (select count(*) from public.people_view where org_id = :'A') = 0 and (select count(*) from public.people where org_id = :'A') = 0;
reset role;
insert into results select 'anon has no access to the list or the table',
  not has_table_privilege('anon','public.people_view','select') and not has_table_privilege('anon','public.people','select');
insert into results select 'the old open-read policy is gone',
  not exists (select 1 from pg_policies where tablename = 'people' and policyname = 'org members read people');

select name from results where not ok;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from results \gset
\echo :passed passed, :failed failed
do $$ begin if exists (select 1 from results where not ok) then raise exception 'contact lockdown checks failed'; end if; end $$;
