-- Proof for 24 + 31 (sign-up, approval, cover). Run by tools/signup-rls-test.sh as `authenticated`.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a1','td@a'),
 ('00000000-0000-0000-0000-0000000000b1','crew1@a'),
 ('00000000-0000-0000-0000-0000000000b2','crew2@a'),
 ('00000000-0000-0000-0000-0000000000b3','crew3@a'),
 ('00000000-0000-0000-0000-0000000000e1','other@b');
insert into orgs(id,name) values (:'A','Co A'),(:'B','Co B');
insert into org_members(org_id,user_id,role,tier) values
 (:'A','00000000-0000-0000-0000-0000000000a1','admin','admin'),
 (:'A','00000000-0000-0000-0000-0000000000b1','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b2','member','staff'),
 (:'A','00000000-0000-0000-0000-0000000000b3','member','staff'),
 (:'B','00000000-0000-0000-0000-0000000000e1','member','staff');
insert into shows(id,org_id,title) values ('S1',:'A','Show One'),('S2',:'A','Show Two');
insert into people(id,org_id,kind,name,user_id,assignments) values
 ('pTD',:'A','staff','TD','00000000-0000-0000-0000-0000000000a1','[{"showId":"S1"}]'),
 ('p1',:'A','crew','Crew One','00000000-0000-0000-0000-0000000000b1','[{"showId":"S1"}]'),
 ('p2',:'A','crew','Crew Two','00000000-0000-0000-0000-0000000000b2','[{"showId":"S1"}]'),
 ('p3',:'A','crew','Crew Three','00000000-0000-0000-0000-0000000000b3','[{"showId":"S2"}]');  -- not on S1
-- open call, plain; and an approval call
insert into show_items(id,org_id,show_id,module,data) values
 ('e-open',:'A','S1','schedule','{"openSignup":true,"slots":[{"id":"sl1","role":"Deck","needed":1,"signups":[]}]}'),
 ('e-appr',:'A','S1','schedule','{"openSignup":true,"requireApproval":true,"slots":[{"id":"sl1","role":"Deck","needed":1,"signups":[]}]}'),
 ('e-shut',:'A','S1','schedule','{"openSignup":false,"slots":[{"id":"sl1","role":"Deck","needed":1,"signups":[]}]}');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text, code text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return sqlstate = code; end $$;
create or replace function pg_temp.slot(eid text) returns jsonb language sql as
 $$ select data->'slots'->0->'signups' from show_items where id = eid $$;

-- ---- plain sign-up (migration 24 behaviour must survive migration 31) ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.schedule_signup(:'A','S1','e-open','sl1','p1','18:00','22:00') as r \gset
insert into results select 'self sign-up on an open call is confirmed immediately',
  (select s->>'status' is null and s->>'personId'='p1' and s->>'from'='18:00' from jsonb_array_elements(pg_temp.slot('e-open')) s limit 1);
insert into results select 'duplicate sign-up is refused (23505)', pg_temp.fails($$select public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-open','sl1','p1','','')$$, '23505');
insert into results select 'cannot sign somebody else up (42501)', pg_temp.fails($$select public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-open','sl1','p2','','')$$, '42501');
insert into results select 'closed call refuses a non-editor (42501)', pg_temp.fails($$select public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-shut','sl1','p1','','')$$, '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into results select 'person not on the production is refused (42501)', pg_temp.fails($$select public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-open','sl1','p3','','')$$, '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1');
insert into results select 'other company cannot sign up (42501)', pg_temp.fails($$select public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-open','sl1','p1','','')$$, '42501');

-- ---- approval ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select public.schedule_signup(:'A','S1','e-appr','sl1','p1','','') as r \gset
insert into results select 'approval call: crew sign-up is pending',
  (select s->>'status'='pending' from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p1');
insert into results select 'crew cannot confirm their own sign-up (42501)', pg_temp.fails(format($$select public.schedule_decide('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,true)$$, (select s->>'id' from jsonb_array_elements(pg_temp.slot('e-appr')) s limit 1)), '42501');
insert into results select 'cannot ask cover on a pending sign-up (22023)', pg_temp.fails(format($$select public.schedule_request_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,true,'x')$$, (select s->>'id' from jsonb_array_elements(pg_temp.slot('e-appr')) s limit 1)), '22023');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.schedule_signup(:'A','S1','e-appr','sl1','p2','','') as r \gset
insert into results select 'approval call: editor-added sign-up is confirmed',
  (select s->>'status' is null and s->>'addedBy' is not null from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p2');
select s->>'id' as pend from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p1' \gset
select public.schedule_decide(:'A','S1','e-appr','sl1',:'pend',true) as r \gset
insert into results select 'editor confirms: status key removed',
  (select not (s ? 'status') from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p1');
select public.schedule_decide(:'A','S1','e-appr','sl1',:'pend',true) as r \gset
insert into results select 'confirming twice is harmless', jsonb_array_length(pg_temp.slot('e-appr')) = 2;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.schedule_withdraw(:'A','S1','e-appr','sl1',(select s->>'id' from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p2')) as r \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.schedule_signup(:'A','S1','e-appr','sl1','p2','','') as r \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select s->>'id' as pend2 from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p2' \gset
select public.schedule_decide(:'A','S1','e-appr','sl1',:'pend2',false) as r \gset
insert into results select 'editor declines: sign-up removed',
  (select count(*) from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p2') = 0;

-- ---- cover ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select s->>'id' as mine from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'personId'='p1' \gset
insert into results select 'taking cover needs a request first (22023)', pg_temp.fails(format($$select public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,'p1')$$, :'mine'), '22023');
select public.schedule_request_cover(:'A','S1','e-appr','sl1',:'mine',true,'  Family thing  ') as r \gset
insert into results select 'owner can ask for cover, note trimmed',
  (select (s->>'coverRequested')::boolean and s->>'coverNote'='Family thing' from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'id'=:'mine');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'someone else cannot ask cover for them (42501)', pg_temp.fails(format($$select public.schedule_request_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,false,'')$$, :'mine'), '42501');
insert into results select 'cannot take cover for another person (42501)', pg_temp.fails(format($$select public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,'p1')$$, :'mine'), '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
insert into results select 'person not on the show cannot take cover (42501)', pg_temp.fails(format($$select public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,'p3')$$, :'mine'), '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select public.schedule_take_cover(:'A','S1','e-appr','sl1',:'mine','p2') as r \gset
insert into results select 'cover changes hands, keeps the record, stamps coverFor',
  (select s->>'personId'='p2' and s->>'coverFor'='p1' and not (s ? 'coverRequested') and not (s ? 'coverNote') and s->>'status' is null
     from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'id'=:'mine');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into results select 'original holder cannot withdraw the taken sign-up (42501)', pg_temp.fails(format($$select public.schedule_withdraw('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L)$$, :'mine'), '42501');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'a second taker is refused once the request is cleared (22023)',
  pg_temp.fails(format($$select public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-appr','sl1',%L,'p2')$$, :'mine'), '22023');

-- ---- editor override ----
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select public.schedule_request_cover(:'A','S1','e-appr','sl1',:'mine',true,'') as r \gset
insert into results select 'editor can ask cover on anyone''s sign-up, empty note means no note',
  (select (s->>'coverRequested')::boolean and not (s ? 'coverNote') from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'id'=:'mine');
select public.schedule_request_cover(:'A','S1','e-appr','sl1',:'mine',false,'') as r \gset
insert into results select 'cover request can be withdrawn',
  (select not (s ? 'coverRequested') from jsonb_array_elements(pg_temp.slot('e-appr')) s where s->>'id'=:'mine');

-- ---- grants ----
reset role;
insert into results select 'anon cannot execute any of the four',
  not has_function_privilege('anon','public.schedule_signup(uuid,text,text,text,text,text,text)','execute')
  and not has_function_privilege('anon','public.schedule_decide(uuid,text,text,text,text,boolean)','execute')
  and not has_function_privilege('anon','public.schedule_request_cover(uuid,text,text,text,text,boolean,text)','execute')
  and not has_function_privilege('anon','public.schedule_take_cover(uuid,text,text,text,text,text)','execute');

select name, ok from results where not ok;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from results \gset
\echo :passed passed, :failed failed
do $$ begin if exists (select 1 from results where not ok) then raise exception 'signup checks failed'; end if; end $$;
