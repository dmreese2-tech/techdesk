-- Proof for 37-create-org-admin.sql. Run by tools/create-org-rls-test.sh.
\set ON_ERROR_STOP on
\set A '11111111-1111-1111-1111-111111111111'
\set U '00000000-0000-0000-0000-0000000000f1'
insert into auth.users(id,email) values (:'U','new@a');
insert into orgs(id,name,invite_code) values (:'A','Co A','K4TM-9QXB');

create temp table results(name text, ok boolean);
grant all on results to authenticated;
create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', uid, false); execute 'set role authenticated'; end $$;
create or replace function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;

-- ---- creating companies ----
select pg_temp.as_user(:'U');
insert into results select 'create_org: a blank name is refused', pg_temp.fails($q$select public.create_org('  ')$q$);
select public.create_org('First Co');
reset role;
insert into results select 'create_org: the creator is the new company''s admin',
  (select tier = 'admin' and role = 'admin' from org_members m join orgs o on o.id = m.org_id
   where m.user_id = :'U' and o.name = 'First Co');
select pg_temp.as_user(:'U');
insert into results select 'create_org: the name is trimmed', (select (public.create_org('  Padded Co  ')).name = 'Padded Co');
reset role;
insert into results select 'create_org: anon cannot call it', not has_function_privilege('anon', 'public.create_org(text)', 'execute');

select name, ok from results order by ok, name;
do $$ begin if exists (select 1 from results where ok is not true) then raise exception 'some create-org checks failed'; end if; end $$;
