#!/usr/bin/env bash
# Builds an empty PostgreSQL from this repo alone, in the order a new Supabase
# project would run the files, and stops on the first error. This is the check
# that the repo really holds the whole database.
#
# Usage: tools/fresh-db-test.sh [live-inventory.csv]
#   Run as a role that may create databases, e.g. the postgres user.
#   With a CSV made by running tools/schema-inventory.sql in a project's SQL
#   editor, it also lists where that project and the repo differ.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=fresh_db_test
PSQL="psql -v ON_ERROR_STOP=1 -q -X"   # connection comes from PGHOST/PGUSER, or the local socket
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
P="$PSQL -d $DB"
$P -c "do \$\$ begin
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
end \$\$"
$P -f supabase/local_test_stub.sql 2>/dev/null   # stands in for what Supabase provides

# schema.sql already holds 04, 05, 07, 08, 09, 10 and 11. The files left out below
# are one-off steps for databases made before schema.sql had them:
#   06-drop-show-columns.sql  drops columns a new database never has
#   08-revert-enforce.sql     undoes 08, only for going back
#   29b-reminder-schedule.sql needs Supabase's pg_cron, pg_net and Vault, and the
#                             project's own address; run it in the project itself
SKIP='^supabase/(04|05|06|07|08|09|10|11|29b)-'
echo "schema.sql"
$P -f supabase/schema.sql >/dev/null
for f in $(ls supabase/[0-9]*.sql | sort -V); do
  if [[ "$f" =~ $SKIP ]]; then continue; fi
  echo "$(basename "$f")"
  $P -f "$f" >/dev/null
done
echo "FRESH DATABASE BUILT FROM THE REPO"

if [ $# -ge 1 ]; then
  out=$(mktemp)
  psql -X -q --csv -d $DB -f tools/schema-inventory.sql > "$out"
  python3 tools/schema-compare.py "$out" "$1"
fi
