#!/usr/bin/env bash
# Tests supabase/27-org-timezone.sql on a throwaway database.
# Run as the postgres OS user: su postgres -c "cd /path/to/repo && ./tools/timezone-migration-test.sh"
set -u
DB=td_tz_test
fail=0
q() { psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -At -c "$1" 2>&1; }
check() { # name, expected substring, actual
  if [[ "$3" == *"$2"* ]]; then echo "PASS $1"; else echo "FAIL $1 (wanted '$2', got '$3')"; fail=1; fi
}
dropdb --if-exists "$DB" >/dev/null 2>&1; createdb "$DB" || exit 1
# A row that exists BEFORE the migration, as every real company's will.
psql -X -q -d "$DB" -c "create table org_settings (org_id uuid primary key, logo_url text); insert into org_settings values ('00000000-0000-0000-0000-000000000001', null);" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/27-org-timezone.sql >/dev/null || { echo "FAIL migration did not apply"; exit 1; }
check "existing company gets New York" "America/New_York" "$(q "select timezone from org_settings")"
check "new company defaults to New York" "America/New_York" "$(q "insert into org_settings (org_id) values ('00000000-0000-0000-0000-000000000002') returning timezone")"
check "a valid zone is accepted" "Europe/London" "$(q "update org_settings set timezone='Europe/London' where org_id='00000000-0000-0000-0000-000000000002' returning timezone")"
check "an unknown zone is refused on update" "Unknown time zone" "$(q "update org_settings set timezone='Mars/Olympus' where org_id='00000000-0000-0000-0000-000000000002'")"
check "an unknown zone is refused on insert" "Unknown time zone" "$(q "insert into org_settings (org_id, timezone) values ('00000000-0000-0000-0000-000000000003', 'Nope/Nowhere')")"
check "an empty zone is refused" "Unknown time zone" "$(q "update org_settings set timezone='' where org_id='00000000-0000-0000-0000-000000000002'")"
check "null is refused" "Unknown time zone" "$(q "update org_settings set timezone=null where org_id='00000000-0000-0000-0000-000000000002'")"
check "the refused writes changed nothing" "Europe/London" "$(q "select timezone from org_settings where org_id='00000000-0000-0000-0000-000000000002'")"
check "editing another column does not touch the zone" "Europe/London" "$(q "update org_settings set logo_url='x' where org_id='00000000-0000-0000-0000-000000000002' returning timezone")"
rerun_errors="$(psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/27-org-timezone.sql 2>&1 | grep -ci 'error')"
if [[ "$rerun_errors" == "0" ]]; then echo "PASS running the migration twice is harmless"; else echo "FAIL running the migration twice produced $rerun_errors error line(s)"; fail=1; fi
check "zone is still New York for company 1 after rerun" "America/New_York" "$(q "select timezone from org_settings where org_id='00000000-0000-0000-0000-000000000001'")"
dropdb "$DB"
exit $fail
