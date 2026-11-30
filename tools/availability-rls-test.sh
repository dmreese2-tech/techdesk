#!/usr/bin/env bash
# Proves 26-person-availability.sql against a real PostgreSQL, as the
# `authenticated` role (a superuser bypasses RLS and would pass everything).
# Usage: tools/availability-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=avail_test
PSQL="psql -v ON_ERROR_STOP=1 -q -X"   # connection comes from PGHOST/PGUSER, or the local socket
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="$PSQL -d $DB"
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; end \$\$"
$P -f supabase/local_test_stub.sql
# schema.sql's show_items copy step reads shows.schedule, a column a fresh shows table does not have
# (it fails at ~line 783 on a clean database), so load it without stopping and then insist on the
# objects this test actually depends on.
psql -q -X -d $DB -f supabase/schema.sql >/dev/null 2>&1 || true
$P -c "do \$\$ begin
  if to_regprocedure('public.can_write(uuid,text,text)') is null then raise exception 'can_write missing'; end if;
  if to_regclass('public.member_permissions') is null then raise exception 'member_permissions missing'; end if;
  if to_regclass('public.people') is null or to_regclass('public.org_members') is null then raise exception 'core tables missing'; end if;
  if not exists (select 1 from information_schema.columns where table_name='people' and column_name='user_id') then raise exception 'people.user_id missing'; end if;
  if not exists (select 1 from information_schema.columns where table_name='org_members' and column_name='tier') then raise exception 'org_members.tier missing'; end if;
end \$\$"
$P -f supabase/26-person-availability.sql
$P -c "grant usage on schema public, auth to authenticated; grant select on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated;"
$P -f tools/availability-rls-test.sql
