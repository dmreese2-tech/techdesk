-- Proof for 35-roster-guard.sql. Run by tools/roster-guard-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set ADMIN '00000000-0000-0000-0000-0000000000a1'
\set ED '00000000-0000-0000-0000-0000000000c1'
\set RM '00000000-0000-0000-0000-0000000000d1'
\set RM2 '00000000-0000-0000-0000-0000000000d2'
\set X '00000000-0000-0000-0000-0000000000e1'
\set U4 '00000000-0000-0000-0000-0000000000e4'
\set U5 '00000000-0000-0000-0000-0000000000e5'
\set U6 '00000000-0000-0000-0000-0000000000e6'
insert into auth.users(id,email) values
 (:'ADMIN','admin@a'), (:'ED','crew-editor@a'), (:'RM','roster-manager@a'), (:'RM2','manager-two@a'),
 (:'X','linked@a'), (:'U4','four@a'), (:'U5','five@a'), (:'U6','six@a');
insert into orgs(id,name) values (:'A','Co A');
insert into org_members(org_id,user_id,role,tier) values
 (:'A',:'ADMIN','admin','admin'), (:'A',:'ED','member','staff'), (:'A',:'RM','member','staff'),
 (:'A',:'RM2','member','staff'), (:'A',:'X','member','staff'), (:'A',:'U4','member','staff'),
 (:'A',:'U5','member','staff'), (:'A',:'U6','member','staff');
insert into shows(id,org_id,title) values ('S1',:'A','One'), ('S2',:'A','Two');

insert into position_permissions(org_id,position_kind,position,modules,inventory_categories,company_wide) values
 (:'A','crew','Production Manager','["crew","staff","production"]','[]',true),
 (:'A','crew','Electrician','["crew"]','[]',false),
 (:'A','crew','Sound Op','["audio"]','[]',false),
 (:'A','crew','Props Run','[]','["props"]',false);

-- The crew editor can edit crew on S1 only. Roster managers hold Staff (and Crew) on S1.
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A',:'ED','S1','["crew"]','[]','[]'),
 (:'A',:'RM','S1','["staff","crew"]','[]','[]'),
 (:'A',:'RM2','S1','["staff","crew"]','[]','[]');

insert into people(id,org_id,kind,name,user_id,assignments) values
 ('p-ed',:'A','crew','Crew Editor',:'ED','[]'),
 ('p-rm',:'A','crew','Roster Manager',:'RM','[]'),
 ('p-x',:'A','crew','Linked Person',:'X','[]'),
 ('p-free',:'A','crew','Nobody Yet',null,'[]'),
 ('p-light',:'A','crew','Light Board',null,'[{"id":"a1","showId":"S1","role":"Electrician"}]'),
 ('p-pm',:'A','crew','Big Job',null,'[{"id":"a2","showId":"S1","role":"Production Manager"}]'),
 ('p-claim',:'A','crew','Claimed',null,'[{"id":"a3","showId":"S1","role":"Electrician"}]'),
 ('p-self',:'A','crew','Self Claim',null,'[]'),
 ('p-admin',:'A','crew','Admin Self',null,'[]');
insert into person_claims(id,org_id,user_id,person_id,status) values
 ('99999999-0000-0000-0000-000000000001',:'A',:'U5','p-claim','pending'),
 ('99999999-0000-0000-0000-000000000002',:'A',:'RM2','p-self','pending');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
-- true when the statement is refused as a permission problem (what the app shows as "not yours")
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlstate = '42501'; end $$;
create or replace function pg_temp.allowed(q text) returns boolean language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n > 0; exception when others then return false; end $$;

-- ---- a crew editor on one show ----
select pg_temp.as_user(:'ED');
insert into results select 'crew editor: adding themselves as Production Manager is refused',
  pg_temp.refused(format($q$insert into people(id,org_id,kind,name,user_id,assignments) values ('p-new',%L,'crew','Me Again',%L,'[{"id":"b1","role":"Production Manager"}]')$q$, :'A', :'ED'));
insert into results select 'crew editor: linking their account to someone else''s entry is refused',
  pg_temp.refused(format($q$update people set user_id = %L where id = 'p-light'$q$, :'ED'));
insert into results select 'crew editor: changing the positions on their own entry is refused',
  pg_temp.refused($q$update people set assignments = '[{"id":"b2","showId":"S1","role":"Electrician"}]' where id = 'p-ed'$q$);
insert into results select 'crew editor: relinking someone else''s entry to another account is refused',
  pg_temp.refused(format($q$update people set user_id = %L where id = 'p-x'$q$, :'U4'));
insert into results select 'crew editor: adding a stranger in a position they control is allowed',
  pg_temp.allowed($q$insert into people(id,org_id,kind,name,assignments) values ('p-stranger','11111111-1111-1111-1111-111111111111','crew','Stranger','[{"id":"b3","showId":"S1","role":"Electrician"}]')$q$);
insert into results select 'crew editor: an entry with no account can hold any position, because it grants nothing',
  pg_temp.allowed($q$update people set assignments = '[{"id":"b4","role":"Production Manager"}]' where id = 'p-free'$q$);
insert into results select 'crew editor: giving a linked person a position they control is allowed',
  pg_temp.allowed($q$update people set assignments = '[{"id":"b5","showId":"S1","role":"Electrician"}]' where id = 'p-x'$q$);
insert into results select 'crew editor: giving a linked person a module they lack (audio) is refused',
  pg_temp.refused($q$update people set assignments = assignments || '[{"id":"b6","showId":"S1","role":"Sound Op"}]' where id = 'p-x'$q$);
insert into results select 'crew editor: giving a linked person a company-wide position is refused',
  pg_temp.refused($q$update people set assignments = assignments || '[{"id":"b7","role":"Production Manager"}]' where id = 'p-x'$q$);
insert into results select 'crew editor: giving a linked person stock they lack is refused',
  pg_temp.refused($q$update people set assignments = assignments || '[{"id":"b8","showId":"S1","role":"Props Run"}]' where id = 'p-x'$q$);
insert into results select 'crew editor: the position they could not give was not saved',
  (select count(*) from people_view where id = 'p-x' and assignments @> '[{"role":"Production Manager"}]') = 0;
insert into results select 'crew editor: saving the whole crew list unchanged still works (upsert)',
  pg_temp.allowed($q$insert into people(id,org_id,kind,name,assignments)
    select id, org_id, kind, name, assignments from people where kind = 'crew'
    on conflict (id) do update set name = excluded.name, assignments = excluded.assignments$q$);
insert into results select 'crew editor: editing a phone number on their own entry is allowed',
  pg_temp.allowed($q$update people set phone = '555-0100' where id = 'p-ed'$q$);
insert into results select 'crew editor: unlinking someone is allowed',
  pg_temp.allowed($q$update people set user_id = null where id = 'p-x'$q$);
reset role;

-- ---- a roster manager ----
select pg_temp.as_user(:'RM');
insert into results select 'roster manager: linking someone else to an entry they could staff is allowed',
  pg_temp.allowed(format($q$update people set user_id = %L where id = 'p-light'$q$, :'U4'));
insert into results select 'roster manager: linking someone to a company-wide position is refused',
  pg_temp.refused(format($q$update people set user_id = %L where id = 'p-pm'$q$, :'U6'));
insert into results select 'roster manager: linking their own account is refused',
  pg_temp.refused(format($q$update people set user_id = %L where id = 'p-free'$q$, :'RM'));
insert into results select 'roster manager: approving someone else''s claim is allowed',
  pg_temp.allowed($q$select public.decide_person_claim('99999999-0000-0000-0000-000000000001', true)$q$);
insert into results select 'roster manager: the approved claim linked the claimant',
  (select user_id from people_view where id = 'p-claim') = '00000000-0000-0000-0000-0000000000e5';
reset role;
select pg_temp.as_user(:'RM2');
insert into results select 'roster manager: approving their own claim is refused',
  pg_temp.refused($q$select public.decide_person_claim('99999999-0000-0000-0000-000000000002', true)$q$);
reset role;

-- ---- an admin ----
select pg_temp.as_user(:'ADMIN');
insert into results select 'admin: linking their own account is allowed',
  pg_temp.allowed(format($q$update people set user_id = %L where id = 'p-admin'$q$, :'ADMIN'));
insert into results select 'admin: giving a company-wide position to a linked person is allowed',
  pg_temp.allowed($q$update people set assignments = '[{"id":"c1","role":"Production Manager"}]' where id = 'p-light'$q$);
insert into results select 'admin: linking someone to a company-wide position is allowed',
  pg_temp.allowed(format($q$update people set user_id = %L where id = 'p-pm'$q$, :'U6'));
insert into results select 'admin: approving a roster manager''s own claim is allowed',
  pg_temp.allowed($q$select public.decide_person_claim('99999999-0000-0000-0000-000000000002', true)$q$);
insert into results select 'admin: the approved claim linked the roster manager',
  (select user_id from people where id = 'p-self') = '00000000-0000-0000-0000-0000000000d2';
reset role;

-- ---- no signed-in user (the SQL editor) ----
select set_config('request.jwt.claim.sub', '', false);
insert into results select 'SQL editor: data fixes still pass',
  pg_temp.allowed($q$update people set assignments = '[{"id":"d1","role":"Production Manager"}]' where id = 'p-ed'$q$);

select name, ok from results order by ok, name;
do $$ begin if exists (select 1 from results where ok is not true) then raise exception 'some roster-guard checks failed'; end if; end $$;
