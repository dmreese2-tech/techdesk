#!/usr/bin/env bash
# Proves 40-roster-speed-and-join-limit.sql against a real PostgreSQL, as the
# `authenticated` role, on a database built from the repo the way
# tools/fresh-db-test.sh builds one.
# Usage: tools/roster-speed-join-limit-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=roster_speed_join_limit_test
PSQL="psql -v ON_ERROR_STOP=1 -q -X"   # connection comes from PGHOST/PGUSER, or the local socket
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="$PSQL -d $DB"
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if; end \$\$"
$P -f supabase/local_test_stub.sql 2>/dev/null
$P -f supabase/schema.sql >/dev/null
for f in $(ls supabase/[0-9]*.sql | sort -V); do
  if [[ "$f" =~ ^supabase/(04|05|06|07|08|09|10|11|29b)- ]]; then continue; fi
  $P -f "$f" >/dev/null
done
# Supabase grants new tables to authenticated by default.
$P -c "grant usage on schema public, auth to authenticated; grant all on all tables in schema public to authenticated; grant execute on function auth.uid() to authenticated"
$P -f tools/roster-speed-join-limit-rls-test.sql
echo ALL ROSTER-SPEED AND JOIN-LIMIT CHECKS PASSED
