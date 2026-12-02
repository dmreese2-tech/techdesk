#!/usr/bin/env bash
# Proves 24 and 31 (sign-up, approval, cover) against a real PostgreSQL, as the
# `authenticated` role (a superuser bypasses RLS and would pass everything).
# Usage: tools/signup-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=signup_test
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
$P -c "grant usage on schema public, auth to authenticated; grant select on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated; grant execute on function auth.uid() to authenticated;"
# grants first, THEN the migration, so the test sees exactly what the migration itself grants
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if; end \$\$" -c "grant usage on schema public, auth to anon; grant execute on function auth.uid() to anon; alter default privileges in schema public grant execute on functions to anon, authenticated"
# new_calendar_token comes from migration 28; service_role and a stand-in Vault exist only on Supabase
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if; end \$\$"
$P -f supabase/24-schedule-signup-rpc.sql
$P -f supabase/31-signup-approval-cover.sql
$P -f supabase/31-signup-approval-cover.sql   # twice: safe to re-run
$P -f tools/signup-rls-test.sql

# Two people reach for the last position at the same moment. Each gets their own
# session; the row lock must serialise them so neither sign-up is lost, and for
# a cover request exactly one taker wins.
$P -c "insert into show_items(id,org_id,show_id,module,data) values ('e-race','11111111-1111-1111-1111-111111111111','S1','schedule','{\"openSignup\":true,\"slots\":[{\"id\":\"sl1\",\"role\":\"Deck\",\"needed\":1,\"signups\":[]}]}')"
run_as() { # uid, sql
  psql -q -X -d $DB -At -c "select set_config('request.jwt.claim.sub','$1',false)" -c "set role authenticated" -c "$2" 2>&1 || true
}
run_as 00000000-0000-0000-0000-0000000000b1 "select pg_sleep(0.2), public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-race','sl1','p1','','') is not null" > /tmp/race1.out &
run_as 00000000-0000-0000-0000-0000000000b2 "select pg_sleep(0.2), public.schedule_signup('11111111-1111-1111-1111-111111111111','S1','e-race','sl1','p2','','') is not null" > /tmp/race2.out &
wait
N=$($P -At -c "select jsonb_array_length(data->'slots'->0->'signups') from show_items where id='e-race'")
[ "$N" = "2" ] || { echo "FAIL race: expected both sign-ups kept, got $N"; exit 1; }
echo "race: both simultaneous sign-ups kept"

$P -c "insert into show_items(id,org_id,show_id,module,data) values ('e-cov','11111111-1111-1111-1111-111111111111','S1','schedule','{\"openSignup\":true,\"slots\":[{\"id\":\"sl1\",\"role\":\"Deck\",\"needed\":1,\"signups\":[{\"id\":\"su-x\",\"personId\":\"pTD\",\"from\":\"\",\"to\":\"\",\"coverRequested\":true}]}]}')"
run_as 00000000-0000-0000-0000-0000000000b1 "select pg_sleep(0.2), public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-cov','sl1','su-x','p1') is not null" > /tmp/cov1.out &
run_as 00000000-0000-0000-0000-0000000000b2 "select pg_sleep(0.2), public.schedule_take_cover('11111111-1111-1111-1111-111111111111','S1','e-cov','sl1','su-x','p2') is not null" > /tmp/cov2.out &
wait
HOLDER=$($P -At -c "select data->'slots'->0->'signups'->0->>'personId' from show_items where id='e-cov'")
CNT=$($P -At -c "select jsonb_array_length(data->'slots'->0->'signups') from show_items where id='e-cov'")
[ "$CNT" = "1" ] && { [ "$HOLDER" = "p1" ] || [ "$HOLDER" = "p2" ]; } || { echo "FAIL cover race: holder=$HOLDER count=$CNT"; exit 1; }
LOSER_ERR=$(cat /tmp/cov1.out /tmp/cov2.out | grep -c "ERROR")
[ "$LOSER_ERR" = "1" ] || { echo "FAIL cover race: expected exactly one loser error, got $LOSER_ERR"; cat /tmp/cov1.out /tmp/cov2.out; exit 1; }
echo "race: exactly one cover taker won ($HOLDER), the other was refused"
echo "ALL SIGN-UP CHECKS PASSED"
