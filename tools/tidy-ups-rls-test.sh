#!/usr/bin/env bash
# Proves 38-invite-codes-and-image-reads.sql against a real PostgreSQL, as the
# `authenticated` role, on a database built from the repo the way
# tools/fresh-db-test.sh builds one.
# Usage: tools/tidy-ups-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=tidy_ups_test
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
# Supabase grants every table to authenticated when it's made, and 38 takes
# the invite code back. Grant everything as Supabase would, then run 38 again,
# which is also the check that it's safe to run twice.
$P -c "grant usage on schema public, auth, storage to authenticated; grant all on all tables in schema public, storage to authenticated; grant execute on function auth.uid() to authenticated"
$P -f supabase/38-invite-codes-and-image-reads.sql >/dev/null
$P -f tools/tidy-ups-rls-test.sql
echo ALL TIDY-UP CHECKS PASSED
