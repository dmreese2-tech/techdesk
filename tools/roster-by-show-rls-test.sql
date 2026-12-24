-- Proof for 39-roster-by-show.sql. Run by tools/roster-by-show-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set AD '00000000-0000-0000-0000-0000000000a1'
\set ED '00000000-0000-0000-0000-0000000000e1'
\set CA '00000000-0000-0000-0000-0000000000c1'
insert into auth.users(id,email) values (:'AD','td@a'), (:'ED','crewlead@a'), (:'CA','cast@a');
insert into orgs(id,name) values (:'A','Co A');
insert into org_members(org_id,user_id,role,tier) values
 (:'A',:'AD','admin','admin'), (:'A',:'ED','member','staff'), (:'A',:'CA','member','cast');
insert into shows(id,org_id,title) values ('S1',:'A','One'), ('S2',:'A','Two');
-- The crew lead can edit crew on S1 only, and the cast list on S1.
insert into member_permissions(org_id,user_id,show_id,granted,revoked,inventory_categories) values
 (:'A',:'ED','S1','["crew","actors"]','[]','[]');
insert into people(id,org_id,kind,name,user_id,assignments) values
 ('c-one',  :'A','crew','Only One', null,'[{"id":"a1","showId":"S1","role":"Deck"}]'),
 ('c-two',  :'A','crew','Only Two', null,'[{"id":"a2","showId":"S2","role":"Deck"}]'),
 ('c-both', :'A','crew','Both',     null,'[{"id":"a3","showId":"S1","role":"Deck"},{"id":"a4","showId":"S2","role":"Fly"}]'),
 ('c-none', :'A','crew','Nowhere',  null,'[]'),
 ('c-gone', :'A','crew','Leaving',  null,'[{"id":"a5","showId":"S1","role":"Deck"}]'),
 ('act-two',:'A','actor','Actor Two',null,'[{"id":"a6","showId":"S2","roleTitle":"Bob"}]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create or replace function pg_temp.works(q text) returns boolean language plpgsql as $$
begin execute q; return true; exception when others then raise notice '%: %', q, sqlerrm; return false; end $$;

select pg_temp.as_user(:'ED');
-- adding
insert into results select 'add: crew on my show',
  pg_temp.works($q$insert into people(id,org_id,kind,name,assignments) values ('n1','11111111-1111-1111-1111-111111111111','crew','New','[{"id":"b1","showId":"S1","role":"Deck"}]')$q$);
insert into results select 'add: refused on a show I can''t edit',
  pg_temp.fails($q$insert into people(id,org_id,kind,name,assignments) values ('n2','11111111-1111-1111-1111-111111111111','crew','New','[{"id":"b2","showId":"S2","role":"Deck"}]')$q$);
insert into results select 'add: someone on no show yet',
  pg_temp.works($q$insert into people(id,org_id,kind,name,assignments) values ('n3','11111111-1111-1111-1111-111111111111','crew','New','[]')$q$);
-- details
insert into results select 'details: crew on my show',
  pg_temp.works($q$update people set name = 'Only One Renamed' where id = 'c-one'$q$);
insert into results select 'details: crew on both shows',
  pg_temp.works($q$update people set name = 'Both Renamed' where id = 'c-both'$q$);
insert into results select 'details: refused for crew only on the other show',
  pg_temp.fails($q$update people set name = 'Hijacked' where id = 'c-two'$q$);
insert into results select 'details: someone on no show',
  pg_temp.works($q$update people set name = 'Nowhere Renamed' where id = 'c-none'$q$);
-- who's on which show
insert into results select 'assign: put someone from the other show on mine too',
  pg_temp.works($q$update people set assignments = assignments || '[{"id":"b4","showId":"S1","role":"Deck"}]' where id = 'c-two'$q$);
insert into results select 'assign: then their details are mine to fix',
  pg_temp.works($q$update people set name = 'Two Now On One' where id = 'c-two'$q$);
insert into results select 'assign: refused to change their job on the other show',
  pg_temp.fails($q$update people set assignments = '[{"id":"a3","showId":"S1","role":"Deck"},{"id":"a4","showId":"S2","role":"Rail"}]' where id = 'c-both'$q$);
insert into results select 'assign: refused to take them off the other show',
  pg_temp.fails($q$update people set assignments = '[{"id":"a3","showId":"S1","role":"Deck"}]' where id = 'c-both'$q$);
insert into results select 'assign: take them off my show, other show untouched',
  pg_temp.works($q$update people set assignments = '[{"id":"a4","showId":"S2","role":"Fly"}]' where id = 'c-both'$q$);
insert into results select 'assign: refused to put someone on the other show',
  pg_temp.fails($q$update people set assignments = '[{"id":"z","showId":"S2","role":"Deck"}]' where id = 'c-none'$q$);
-- removing
insert into results select 'remove: someone only on my show',
  pg_temp.works($q$delete from people where id = 'c-gone'$q$);
insert into results select 'remove: refused for someone also on the other show',
  (select pg_temp.works($q$delete from people where id = 'c-two'$q$) is not true or not exists (select 1 from people where id = 'c-two') is not true)
  and exists (select 1 from people where id = 'c-two');
-- the same line for other lists
insert into results select 'actors: refused for an actor only on the other show',
  pg_temp.fails($q$update people set name = 'Hijacked' where id = 'act-two'$q$);
-- an upsert of rows that already exist goes through to the update check
insert into results select 'upsert: my own crew row saves',
  pg_temp.works($q$insert into people(id,org_id,kind,name,assignments) values ('c-one','11111111-1111-1111-1111-111111111111','crew','Upserted','[{"id":"a1","showId":"S1","role":"Deck"}]') on conflict (id) do update set name = excluded.name$q$);
insert into results select 'upsert: the other show''s crew row is refused',
  pg_temp.fails($q$insert into people(id,org_id,kind,name,assignments) values ('n2b','11111111-1111-1111-1111-111111111111','crew','x','[{"id":"q","showId":"S2","role":"Deck"}]') on conflict (id) do update set name = excluded.name$q$);
reset role;

-- admins and the SQL editor are not limited
select pg_temp.as_user(:'AD');
insert into results select 'admin: edits crew on any show',
  pg_temp.works($q$update people set name = 'Admin Fixed' where id = 'c-both'$q$);
reset role;
insert into results select 'no signed-in user: edits pass',
  pg_temp.works($q$update people set name = 'Editor Fixed' where id = 'c-both'$q$);
insert into results select 'the trigger is on',
  exists (select 1 from pg_trigger where tgname = 'people_guard_by_show' and tgenabled = 'O');

select name, ok from results order by ok, name;
do $$ begin if exists (select 1 from results where ok is not true) then raise exception 'some roster-by-show checks failed'; end if; end $$;
