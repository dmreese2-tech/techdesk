-- RLS and function proof for calendar_feeds. Run by tools/calendar-feeds-rls-test.sh.
-- Assertions run as the `authenticated` / `anon` roles with a simulated JWT.
\set ON_ERROR_STOP on

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000000b1','crew1@a'),
  ('00000000-0000-0000-0000-0000000000b2','crew2@a'),
  ('00000000-0000-0000-0000-0000000000e1','other@b'),
  ('00000000-0000-0000-0000-0000000000f1','nobody');
insert into orgs(id,name) values
  ('11111111-1111-1111-1111-111111111111','Co A'),
  ('22222222-2222-2222-2222-222222222222','Co B');
insert into org_members(org_id,user_id,role,tier) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b1','member','staff'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b2','member','staff'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-0000000000e1','member','staff');

create temp table results(name text, ok boolean);
grant all on results to authenticated, anon;
create temp table seen(label text, token text);
grant all on seen to authenticated;

create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false);
  execute 'set role authenticated';
end $$;

\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'

-- 1. a member gets a link, in the right shape, and asking again returns the same one
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into seen select 'b1-first', public.get_calendar_feed(:'A');
insert into results select 'token is 64 lowercase hex', (select token ~ '^[0-9a-f]{64}$' from seen where label='b1-first');
insert into results select 'asking twice is stable', public.get_calendar_feed(:'A') = (select token from seen where label='b1-first');
insert into results select 'owner can read own row', (select count(*) from calendar_feeds) = 1;

-- 2. another member gets a DIFFERENT link and cannot see the first
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into seen select 'b2-first', public.get_calendar_feed(:'A');
insert into results select 'two people, two tokens', (select count(distinct token) from seen) = 2;
insert into results select 'cannot read another person''s row', (select count(*) from calendar_feeds where user_id = '00000000-0000-0000-0000-0000000000b1') = 0;
insert into results select 'sees only their own', (select count(*) from calendar_feeds) = 1;

-- 3. no direct writes: not insert, not update, not delete, not choosing a token
do $$ begin
  begin
    insert into calendar_feeds(user_id,org_id,token) values (auth.uid(),'22222222-2222-2222-2222-222222222222',repeat('a',64));
    insert into results values ('direct insert refused', false);
  exception when others then insert into results values ('direct insert refused', true); end;
  begin
    update calendar_feeds set token = repeat('b',64);
    insert into results values ('direct update refused', (select count(*) from calendar_feeds where token = repeat('b',64)) = 0);
  exception when others then insert into results values ('direct update refused', true); end;
  begin
    delete from calendar_feeds;
    insert into results values ('direct delete does nothing', (select count(*) from calendar_feeds) = 1);
  exception when others then insert into results values ('direct delete does nothing', true); end;
end $$;

-- 4. a non-member cannot mint a link for a company, nor for one they are not in
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  begin perform public.get_calendar_feed('22222222-2222-2222-2222-222222222222');
    insert into results values ('member of A cannot get a link for B', false);
  exception when insufficient_privilege then insert into results values ('member of A cannot get a link for B', true); end;
  begin perform public.reset_calendar_feed('22222222-2222-2222-2222-222222222222');
    insert into results values ('member of A cannot reset a link for B', false);
  exception when insufficient_privilege then insert into results values ('member of A cannot reset a link for B', true); end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
do $$ begin
  begin perform public.get_calendar_feed('11111111-1111-1111-1111-111111111111');
    insert into results values ('user in no company cannot get a link', false);
  exception when insufficient_privilege then insert into results values ('user in no company cannot get a link', true); end;
end $$;

-- 5. reset replaces the token, and only yours
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into seen select 'b1-reset', public.reset_calendar_feed(:'A');
insert into results select 'reset changes the token', (select token from seen where label='b1-reset') <> (select token from seen where label='b1-first');
insert into results select 'reset token is well formed', (select token ~ '^[0-9a-f]{64}$' from seen where label='b1-reset');
insert into results select 'get now returns the new token', public.get_calendar_feed(:'A') = (select token from seen where label='b1-reset');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'resetting yours did not touch theirs', public.get_calendar_feed(:'A') = (select token from seen where label='b2-first');

-- 6. reset works as a first call too
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'reset with no prior row makes one', public.reset_calendar_feed(:'B') ~ '^[0-9a-f]{64}$';

-- 7. anonymous callers get nothing
reset role;
set role anon;
do $$ begin
  begin perform public.get_calendar_feed('11111111-1111-1111-1111-111111111111');
    insert into results values ('anon cannot call get', false);
  exception when others then insert into results values ('anon cannot call get', true); end;
  begin perform public.reset_calendar_feed('11111111-1111-1111-1111-111111111111');
    insert into results values ('anon cannot call reset', false);
  exception when others then insert into results values ('anon cannot call reset', true); end;
  begin perform count(*) from calendar_feeds;
    insert into results values ('anon cannot read the table', false);
  exception when others then insert into results values ('anon cannot read the table', true); end;
end $$;

-- 7b. the grants themselves, not just the behaviour they produce
reset role;
insert into results values ('anon holds no execute on get',   not has_function_privilege('anon', 'public.get_calendar_feed(uuid)', 'execute'));
insert into results values ('anon holds no execute on reset', not has_function_privilege('anon', 'public.reset_calendar_feed(uuid)', 'execute'));
insert into results values ('signed-in can execute get',      has_function_privilege('authenticated', 'public.get_calendar_feed(uuid)', 'execute'));
insert into results values ('signed-in cannot write the table', not has_table_privilege('authenticated', 'public.calendar_feeds', 'insert,update,delete'));
insert into results values ('anon has no table access',       not has_table_privilege('anon', 'public.calendar_feeds', 'select'));

-- 8. authenticated cannot mint tokens directly
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin perform public.new_calendar_token();
    insert into results values ('token minting is not exposed', false);
  exception when others then insert into results values ('token minting is not exposed', true); end;
end $$;

-- 9. removing someone from the company does not need the table to change: the
--    function re-checks membership, so a stale link is dead (checked by the
--    Edge function); here, just prove the cascade when a user is deleted.
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-0000000000b2';
insert into results select 'deleting a user removes their link', (select count(*) from calendar_feeds where user_id = '00000000-0000-0000-0000-0000000000b2') = 0;

reset role;
select case when ok then 'PASS' else 'FAIL' end as r, name from results order by r desc, name;
\echo
select count(*) filter (where not ok) as failures from results \gset
\if :failures
  \echo FAILED
  \quit 1
\endif
