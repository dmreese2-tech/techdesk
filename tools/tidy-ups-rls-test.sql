-- Proof for 38-invite-codes-and-image-reads.sql. Run by tools/tidy-ups-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set AD '00000000-0000-0000-0000-0000000000a1'
\set CA '00000000-0000-0000-0000-0000000000c1'
\set NW '00000000-0000-0000-0000-0000000000d1'
insert into auth.users(id,email) values (:'AD','td@a'), (:'CA','cast@a'), (:'NW','new@x');
insert into orgs(id,name,invite_code) values (:'A','Co A','K4TM-9QXB');
insert into org_members(org_id,user_id,role,tier) values
 (:'A',:'AD','admin','admin'),
 (:'A',:'CA','member','cast');
insert into storage.buckets(id,name) values ('references','references') on conflict do nothing;
insert into storage.objects(bucket_id,name) values
 ('references', :'A' || '/S1/schedule/i1'),
 ('references', :'A' || '/S1/costumes/i2'),
 ('references', :'A' || '/S1/props/i3'),
 ('references', :'A' || '/S1/set/i4');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;

-- ---- 1. the invite code ----
select pg_temp.as_user(:'CA');
insert into results select 'code: a cast member cannot read invite_code from orgs',
  pg_temp.fails($q$select invite_code from orgs$q$);
insert into results select 'code: a cast member still reads the company name and joining tier',
  (select name = 'Co A' and invite_tier is not null from orgs where id = '11111111-1111-1111-1111-111111111111');
insert into results select 'code: org_invite_code gives a cast member nothing',
  public.org_invite_code(:'A') is null;
reset role;
select pg_temp.as_user(:'AD');
insert into results select 'code: org_invite_code gives the admin the code',
  public.org_invite_code(:'A') = 'K4TM-9QXB';
insert into results select 'code: the admin can still change the joining tier',
  not pg_temp.fails($q$update orgs set invite_tier = 'staff' where id = '11111111-1111-1111-1111-111111111111'$q$);
create temp table rotated as select public.rotate_invite_code(:'A') as c;
insert into results select 'code: rotating still works and the admin sees the new code',
  (select c from rotated) = public.org_invite_code(:'A') and (select c from rotated) <> 'K4TM-9QXB';
reset role;
insert into results select 'code: anon cannot call org_invite_code',
  not has_function_privilege('anon', 'public.org_invite_code(uuid)', 'execute');
insert into results select 'code: authenticated has no column privilege on invite_code',
  not has_column_privilege('authenticated', 'public.orgs', 'invite_code', 'select');
-- joining by code still works for a stranger
update orgs set invite_code = 'ZZZZ-2222', invite_tier = 'cast' where id = :'A';
select pg_temp.as_user(:'NW');
insert into results select 'code: joining with the code still works',
  public.join_org_by_code('zzzz-2222') = :'A'::uuid;
reset role;

-- ---- 2. stronger codes ----
create temp table codes as select public.generate_invite_code() as c from generate_series(1, 2000);
insert into results select 'codes: all look like XXXX-XXXX from the readable alphabet',
  (select bool_and(c ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$') from codes);
insert into results select 'codes: 2,000 codes are all different',
  (select count(distinct c) = 2000 from codes);
insert into results select 'codes: every one of the 31 characters turns up',
  (select count(distinct ch) = 31 from codes, regexp_split_to_table(replace(c, '-', ''), '') ch);
insert into results select 'codes: no longer built on random()',
  (select pg_get_functiondef('public.generate_invite_code()'::regprocedure) !~ 'random\(\)');

-- ---- 3. companies only through create_org ----
select pg_temp.as_user(:'NW');
insert into results select 'orgs: a direct insert is refused',
  pg_temp.fails($q$insert into orgs(name) values ('Sneaky Co')$q$);
insert into results select 'orgs: create_org still works',
  not pg_temp.fails($q$select public.create_org('Proper Co')$q$);
reset role;
insert into results select 'orgs: the company made by create_org has an admin',
  exists (select 1 from orgs o join org_members m on m.org_id = o.id and m.tier = 'admin' where o.name = 'Proper Co');

-- ---- 4. reference images ----
select pg_temp.as_user(:'CA');
insert into results select 'images: a limited reader sees schedule and costume pictures',
  (select count(*) = 2 from storage.objects where name like '%/schedule/%' or name like '%/costumes/%');
insert into results select 'images: a limited reader sees no props or set pictures',
  (select count(*) = 0 from storage.objects where name like '%/props/%' or name like '%/set/%');
reset role;
select pg_temp.as_user(:'AD');
insert into results select 'images: the admin sees all four',
  (select count(*) = 4 from storage.objects where bucket_id = 'references');
reset role;

select name, ok from results order by ok, name;
do $$ begin if exists (select 1 from results where ok is not true) then raise exception 'some tidy-up checks failed'; end if; end $$;
