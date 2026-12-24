#!/usr/bin/env bash
# Proves 35-roster-guard.sql against a real PostgreSQL, as the `authenticated`
# role (a superuser bypasses RLS and would pass everything).
# Usage: tools/roster-guard-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=roster_guard_test
PSQL="psql -v ON_ERROR_STOP=1 -q -X"   # connection comes from PGHOST/PGUSER, or the local socket
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="$PSQL -d $DB"
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if; end \$\$"
$P -f supabase/local_test_stub.sql 2>/dev/null
# schema.sql stops partway on a clean database until the fix in the fresh-database
# change lands; load it without stopping, then insist on what this test depends on.
psql -q -X -d $DB -f supabase/schema.sql >/dev/null 2>&1 || true
$P -c "do \$\$ begin
  if to_regprocedure('public.can_write(uuid,text,text)') is null then raise exception 'can_write missing'; end if;
  if to_regprocedure('public.decide_person_claim(uuid,boolean)') is null then raise exception 'decide_person_claim missing'; end if;
  if to_regclass('public.people') is null or to_regclass('public.person_claims') is null then raise exception 'core tables missing'; end if;
end \$\$"
# Supabase grants every new table and function to authenticated by default.
$P -c "grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated; alter default privileges in schema public grant execute on functions to authenticated"
$P -f supabase/12-roster-managers.sql >/dev/null
$P -f supabase/33-contact-lockdown.sql >/dev/null
$P -f supabase/35-roster-guard.sql >/dev/null
$P -f supabase/35-roster-guard.sql >/dev/null   # twice: safe to re-run
$P -f tools/roster-guard-rls-test.sql
echo ALL ROSTER-GUARD CHECKS PASSED
