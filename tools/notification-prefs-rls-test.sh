#!/usr/bin/env bash
# Proves 29-notification-prefs.sql against a real PostgreSQL, as the
# `authenticated` role (a superuser bypasses RLS and would pass everything).
# Usage: tools/notification-prefs-rls-test.sh   (run as a role that may create databases, e.g. the postgres user)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=prefs_test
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
$P -f supabase/28-calendar-feeds.sql
$P -c "do \$\$ begin if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if; end \$\$" -c "alter role service_role bypassrls; grant usage on schema public to service_role; alter default privileges in schema public grant all on tables to service_role"
$P -c "create schema if not exists vault; create table if not exists vault.decrypted_secrets(name text, decrypted_secret text); insert into vault.decrypted_secrets values ('techdesk_reminder_secret', '${REMINDER_TEST_SECRET:-0123456789abcdef0123456789abcdef0123456789}')"
$P -f supabase/29-notification-prefs.sql
$P -f supabase/30-call-changes.sql
$P -f supabase/30-call-changes.sql   # twice: safe to re-run
$P -f tools/notification-prefs-rls-test.sql
