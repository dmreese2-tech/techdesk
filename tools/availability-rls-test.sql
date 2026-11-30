-- RLS proof for person_availability. Run by tools/availability-rls-test.sh.
-- Every assertion runs as the `authenticated` role with a simulated JWT.

\set ON_ERROR_STOP on

-- ---- fixture, as superuser ------------------------------------------------
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000000a1','admin@a'),
  ('00000000-0000-0000-0000-0000000000b1','crew1@a'),
  ('00000000-0000-0000-0000-0000000000b2','crew2@a'),
  ('00000000-0000-0000-0000-0000000000c1','sm@a'),
  ('00000000-0000-0000-0000-0000000000d1','unlinked@a'),
  ('00000000-0000-0000-0000-0000000000e1','other@b');
insert into orgs(id,name) values
  ('11111111-1111-1111-1111-111111111111','Co A'),
  ('22222222-2222-2222-2222-222222222222','Co B');
insert into org_members(org_id,user_id,role,tier) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a1','admin','admin'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b1','member','staff'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b2','member','staff'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000c1','member','staff'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000d1','member','staff'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-0000000000e1','member','staff');
insert into shows(id,org_id,title) values ('s1','11111111-1111-1111-1111-111111111111','Show One');
insert into people(id,org_id,kind,name,user_id) values
  ('p1','11111111-1111-1111-1111-111111111111','crew','Crew One','00000000-0000-0000-0000-0000000000b1'),
  ('p2','11111111-1111-1111-1111-111111111111','crew','Crew Two','00000000-0000-0000-0000-0000000000b2'),
  ('p3','11111111-1111-1111-1111-111111111111','crew','Nobody Linked',null),
  ('pX','22222222-2222-2222-2222-222222222222','crew','Other Co',  '00000000-0000-0000-0000-0000000000e1');
-- the stage manager can write the schedule on s1 by a hand grant
insert into member_permissions(org_id,user_id,show_id,granted)
  values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000c1','s1','["schedule"]');

create temp table results(name text, ok boolean);
grant all on results to authenticated;

-- helper: run a statement as a user, record whether it did what we expected
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false);
  execute 'set role authenticated';
end $$;

\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'

-- ---- 1. a crew member writes and reads their OWN rows ----------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into person_availability(id,org_id,person_id,kind,start_date,end_date,start_time,end_time,weekdays,reason)
  values ('r1',:'A','p1','unavailable','2026-12-01','2026-12-20','18:00','22:00','{2}','recital');
insert into person_availability(id,org_id,person_id,kind,start_date,end_date)
  values ('r1b',:'A','p1','available','2027-01-05','2027-01-30');
insert into results select 'own insert + read', (select count(*) from person_availability) = 2;

-- ---- 2. ...but not someone else's -----------------------------------------
do $$ begin
  begin
    insert into person_availability(org_id,person_id,start_date,end_date)
      values ('11111111-1111-1111-1111-111111111111','p2','2026-12-01','2026-12-01');
    insert into results values ('crew cannot write another person', false);
  exception when others then insert into results values ('crew cannot write another person', true);
  end;
end $$;
do $$ begin
  begin
    insert into person_availability(org_id,person_id,start_date,end_date)
      values ('11111111-1111-1111-1111-111111111111','p3','2026-12-01','2026-12-01');
    insert into results values ('crew cannot write an unlinked person', false);
  exception when others then insert into results values ('crew cannot write an unlinked person', true);
  end;
end $$;

-- ---- 3. a second crew member cannot see, change or delete p1's rows ------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'other crew sees nothing of p1', (select count(*) from person_availability) = 0;
with u as (update person_availability set reason='hacked' returning 1)
  insert into results select 'other crew cannot update p1', (select count(*) from u) = 0;
with d as (delete from person_availability returning 1)
  insert into results select 'other crew cannot delete p1', (select count(*) from d) = 0;

-- ---- 4. an unlinked member sees nothing and can write nothing -------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1');
insert into results select 'unlinked member sees nothing', (select count(*) from person_availability) = 0;
do $$ begin
  begin
    insert into person_availability(org_id,person_id,start_date,end_date)
      values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01');
    insert into results values ('unlinked member cannot write', false);
  exception when others then insert into results values ('unlinked member cannot write', true);
  end;
end $$;

-- ---- 5. the stage manager (schedule grant) manages everyone's --------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
insert into results select 'schedule grant reads all', (select count(*) from person_availability) = 2;
insert into person_availability(id,org_id,person_id,start_date,end_date,reason)
  values ('r2',:'A','p2','2026-12-05','2026-12-05','entered by SM');
insert into results select 'schedule grant writes for another', (select count(*) from person_availability where person_id='p2') = 1;

-- ---- 6. ...and the person sees what the SM entered for them ---------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'person sees row entered on their behalf', (select count(*) from person_availability) = 1;

-- ---- 7. admin reads and deletes all ---------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
insert into results select 'admin reads all', (select count(*) from person_availability) = 3;

-- ---- 8. company isolation --------------------------------------------------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'other company sees nothing', (select count(*) from person_availability) = 0;
do $$ begin
  begin
    insert into person_availability(org_id,person_id,start_date,end_date)
      values ('22222222-2222-2222-2222-222222222222','p1','2026-12-01','2026-12-01'); -- A's person, B's org
    insert into results values ('cannot attach a person from another company', false);
  exception when others then insert into results values ('cannot attach a person from another company', true);
  end;
end $$;
do $$ begin
  begin
    insert into person_availability(org_id,person_id,start_date,end_date)
      values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01'); -- A's org, not a member
    insert into results values ('non-member cannot write into company A', false);
  exception when others then insert into results values ('non-member cannot write into company A', true);
  end;
end $$;

-- ---- 9. constraints (as the owner, so RLS is not the thing failing) -------
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$
declare bad text[] := array[
  $q$insert into person_availability(org_id,person_id,start_date,end_date) values ('11111111-1111-1111-1111-111111111111','p1','2026-12-10','2026-12-01')$q$,
  $q$insert into person_availability(org_id,person_id,start_date,end_date,start_time) values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01','18:00')$q$,
  $q$insert into person_availability(org_id,person_id,start_date,end_date,start_time,end_time) values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01','22:00','18:00')$q$,
  $q$insert into person_availability(org_id,person_id,start_date,end_date,weekdays) values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01','{7}')$q$,
  $q$insert into person_availability(org_id,person_id,start_date,end_date,weekdays) values ('11111111-1111-1111-1111-111111111111','p1','2026-12-01','2026-12-01','{}')$q$,
  $q$insert into person_availability(org_id,person_id,kind,start_date,end_date) values ('11111111-1111-1111-1111-111111111111','p1','maybe','2026-12-01','2026-12-01')$q$
]; q text; n int := 0;
begin
  foreach q in array bad loop
    begin execute q; exception when check_violation then n := n + 1; end;
  end loop;
  insert into results values ('all 6 bad rows rejected by CHECKs', n = 6);
end $$;

-- ---- 10. deleting a person removes their availability ---------------------
reset role;
delete from people where id = 'p2';
insert into results select 'deleting a person cascades', (select count(*) from person_availability where person_id='p2') = 0;

-- ---- verdict ---------------------------------------------------------------
\echo
select case when ok then 'PASS' else 'FAIL' end as result, name from results order by ok, name;
do $$ begin
  if exists (select 1 from results where not ok) then raise exception 'RLS test FAILED'; end if;
  raise notice 'all % checks passed', (select count(*) from results);
end $$;
