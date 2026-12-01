-- Proof for 29-notification-prefs.sql. Run by tools/notification-prefs-rls-test.sh as
-- `authenticated`, `anon` and `service_role` with a simulated JWT.
\set ON_ERROR_STOP on

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000000b1','crew1@a'),
  ('00000000-0000-0000-0000-0000000000b2','crew2@a'),
  ('00000000-0000-0000-0000-0000000000e1','other@b'),
  ('00000000-0000-0000-0000-0000000000f1','nobody');
insert into orgs(id,name) values
  ('11111111-1111-1111-1111-111111111111','Co A'),
  ('22222222-2222-2222-2222-222222222222','Co B');
insert into org_members(org_id,user_id,role,tier) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b1','member','staff'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000b2','member','staff'),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-0000000000e1','member','staff');

create temp table results(name text, ok boolean);
grant all on results to authenticated, anon, service_role;
create temp table seen(label text, token text);
grant all on seen to service_role;

create or replace function pg_temp.as_user(uid text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false);
  execute 'set role authenticated';
end $$;

\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'

-- 1. defaults: reminders on, manager alert off
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
insert into results select 'defaults: evening on, digest on, manager off',
  (select evening_before and open_digest and call_changes and not manager_alerts from public.get_notification_prefs(:'A'));
insert into results select 'owner can read own row', (select count(*) from notification_prefs) = 1;

-- 2. flipping one switch leaves the other alone
insert into results select 'turn evening off, digest untouched',
  (select not evening_before and open_digest from public.set_notification_prefs(:'A', false, null));
insert into results select 'turn digest off, evening stays off',
  (select not evening_before and not open_digest from public.set_notification_prefs(:'A', null, false));
insert into results select 'turn both on again',
  (select evening_before and open_digest from public.set_notification_prefs(:'A', true, true));

-- 3. one person cannot see or change another's
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'second member starts with defaults', (select evening_before from public.get_notification_prefs(:'A'));
insert into results select 'sees only their own row', (select count(*) from notification_prefs) = 1;
insert into results select 'cannot see the first member''s row', (select count(*) from notification_prefs where user_id = '00000000-0000-0000-0000-0000000000b1') = 0;
do $$ begin
  begin update notification_prefs set evening_before = false where user_id = '00000000-0000-0000-0000-0000000000b1';
    insert into results values ('cannot directly update anyone', (select count(*) from notification_prefs where not evening_before) = 0);
  exception when others then insert into results values ('cannot directly update anyone', true); end;
  begin insert into notification_prefs(user_id, org_id) values (auth.uid(), '22222222-2222-2222-2222-222222222222');
    insert into results values ('cannot directly insert', false);
  exception when others then insert into results values ('cannot directly insert', true); end;
  begin perform unsub_token from notification_prefs;
    insert into results values ('the unsubscribe token column is not readable by the app', false);
  exception when others then insert into results values ('the unsubscribe token column is not readable by the app', true); end;
end $$;

-- 4. company boundaries
do $$ begin
  begin perform * from public.get_notification_prefs('22222222-2222-2222-2222-222222222222');
    insert into results values ('member of A cannot read prefs for B', false);
  exception when insufficient_privilege then insert into results values ('member of A cannot read prefs for B', true); end;
  begin perform * from public.set_notification_prefs('22222222-2222-2222-2222-222222222222', false, false);
    insert into results values ('member of A cannot set prefs for B', false);
  exception when insufficient_privilege then insert into results values ('member of A cannot set prefs for B', true); end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1');
do $$ begin
  begin perform * from public.get_notification_prefs('11111111-1111-1111-1111-111111111111');
    insert into results values ('user in no company cannot read prefs', false);
  exception when insufficient_privilege then insert into results values ('user in no company cannot read prefs', true); end;
end $$;

-- 5. anonymous callers get nothing
reset role;
set role anon;
do $$ begin
  begin perform * from public.get_notification_prefs('11111111-1111-1111-1111-111111111111');
    insert into results values ('anon cannot call get', false);
  exception when others then insert into results values ('anon cannot call get', true); end;
  begin perform count(*) from notification_prefs;
    insert into results values ('anon cannot read the table', false);
  exception when others then insert into results values ('anon cannot read the table', true); end;
  begin perform count(*) from notification_log;
    insert into results values ('anon cannot read the log', false);
  exception when others then insert into results values ('anon cannot read the log', true); end;
end $$;

-- 6. the log belongs to the service role alone
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin perform count(*) from notification_log;
    insert into results values ('signed-in user cannot read the log', false);
  exception when others then insert into results values ('signed-in user cannot read the log', true); end;
  begin insert into notification_log(user_id, org_id, kind, key) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 'evening', 'x');
    insert into results values ('signed-in user cannot write the log', false);
  exception when others then insert into results values ('signed-in user cannot write the log', true); end;
end $$;

-- 7. grants, not only behaviour
reset role;
insert into results values ('anon: no execute on get',   not has_function_privilege('anon', 'public.get_notification_prefs(uuid)', 'execute'));
insert into results values ('anon: no execute on set',   not has_function_privilege('anon', 'public.set_notification_prefs(uuid,boolean,boolean,boolean,boolean)', 'execute'));
insert into results values ('signed-in: can execute get', has_function_privilege('authenticated', 'public.get_notification_prefs(uuid)', 'execute'));
insert into results values ('signed-in: can execute set', has_function_privilege('authenticated', 'public.set_notification_prefs(uuid,boolean,boolean,boolean,boolean)', 'execute'));
insert into results values ('signed-in: cannot execute ensure',      not has_function_privilege('authenticated', 'public.ensure_notification_prefs(uuid)', 'execute'));
insert into results values ('signed-in: cannot execute unsubscribe', not has_function_privilege('authenticated', 'public.unsubscribe_notifications(text)', 'execute'));
insert into results values ('signed-in: cannot execute verify',      not has_function_privilege('authenticated', 'public.verify_reminder_secret(text)', 'execute'));
insert into results values ('anon: cannot execute unsubscribe',      not has_function_privilege('anon', 'public.unsubscribe_notifications(text)', 'execute'));
insert into results values ('anon: cannot execute verify',           not has_function_privilege('anon', 'public.verify_reminder_secret(text)', 'execute'));
insert into results values ('service role can execute all three',
  has_function_privilege('service_role', 'public.ensure_notification_prefs(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.unsubscribe_notifications(text)', 'execute')
  and has_function_privilege('service_role', 'public.verify_reminder_secret(text)', 'execute'));
insert into results values ('signed-in: cannot write prefs table', not has_table_privilege('authenticated', 'public.notification_prefs', 'insert,update,delete'));
insert into results values ('signed-in: no table-wide select (token column stays hidden)', not has_table_privilege('authenticated', 'public.notification_prefs', 'select'));
insert into results values ('signed-in: no access to the log', not has_table_privilege('authenticated', 'public.notification_log', 'select,insert,update,delete'));

-- 8. service role: ensure fills in missing members, once; unsubscribe by token
set role service_role;
select public.ensure_notification_prefs(:'A');
select public.ensure_notification_prefs(:'A');
reset role;
insert into results select 'ensure makes a row per member, no duplicates', (select count(*) from notification_prefs where org_id = :'A') = 2;
insert into results select 'ensure does not touch other companies', (select count(*) from notification_prefs where org_id = :'B') = 0;
insert into results select 'every row has its own well-formed token', (select count(distinct unsub_token) = count(*) and bool_and(unsub_token ~ '^[0-9a-f]{64}$') from notification_prefs);
insert into seen select 'tok-b1', unsub_token from notification_prefs where user_id = '00000000-0000-0000-0000-0000000000b1' and org_id = :'A';
set role service_role;
insert into results select 'unsubscribe with a real token says yes', public.unsubscribe_notifications((select token from seen where label = 'tok-b1'));
insert into results select 'unsubscribe with garbage says no', not public.unsubscribe_notifications('nope') and not public.unsubscribe_notifications(repeat('0', 64)) and not public.unsubscribe_notifications(null);
reset role;
insert into results select 'unsubscribe turned off everything for that person',
  (select not evening_before and not open_digest and not manager_alerts and not call_changes from notification_prefs where user_id = '00000000-0000-0000-0000-0000000000b1' and org_id = :'A');
insert into results select 'and left the other person alone',
  (select evening_before and open_digest from notification_prefs where user_id = '00000000-0000-0000-0000-0000000000b2' and org_id = :'A');

-- 9. the log refuses a duplicate and an unknown kind
set role service_role;
insert into notification_log(user_id, org_id, kind, key) values ('00000000-0000-0000-0000-0000000000b1', :'A', 'evening', '2026-12-06');
do $$ begin
  begin insert into notification_log(user_id, org_id, kind, key) values ('00000000-0000-0000-0000-0000000000b1', '11111111-1111-1111-1111-111111111111', 'evening', '2026-12-06');
    insert into results values ('same reminder cannot be logged twice', false);
  exception when unique_violation then insert into results values ('same reminder cannot be logged twice', true); end;
  begin insert into notification_log(user_id, org_id, kind, key) values ('00000000-0000-0000-0000-0000000000b1', '11111111-1111-1111-1111-111111111111', 'spam', 'x');
    insert into results values ('unknown kind refused', false);
  exception when check_violation then insert into results values ('unknown kind refused', true); end;
end $$;
insert into notification_log(user_id, org_id, kind, key) values ('00000000-0000-0000-0000-0000000000b1', :'A', 'evening', '2026-12-07'), ('00000000-0000-0000-0000-0000000000b1', :'A', 'digest', '2026-12-06');
reset role;
insert into results select 'different day or kind is a different reminder', (select count(*) from notification_log) = 3;

-- 10. the shared secret
set role service_role;
insert into results select 'right secret is accepted', public.verify_reminder_secret('0123456789abcdef0123456789abcdef0123456789');
insert into results select 'wrong secret is refused', not public.verify_reminder_secret('0123456789abcdef0123456789abcdef012345678X');
insert into results select 'short, empty and null are refused', not public.verify_reminder_secret('x') and not public.verify_reminder_secret('') and not public.verify_reminder_secret(null);
reset role;
drop table vault.decrypted_secrets;
set role service_role;
insert into results select 'with no Vault at all nothing is accepted', not public.verify_reminder_secret('0123456789abcdef0123456789abcdef0123456789');
reset role;

-- 10b. Phase 4 (30-call-changes.sql): call_changes + manager alert switches, snapshots
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
insert into results select 'call_changes switch flips alone', (select not call_changes and evening_before and open_digest and not manager_alerts from public.set_notification_prefs(:'A', null, null, false, null));
insert into results select 'manager alert switch flips alone', (select manager_alerts and not call_changes from public.set_notification_prefs(:'A', null, null, null, true));
insert into results select 'old three-argument calls still work (old client during rollout)', (select call_changes from public.set_notification_prefs(:'A', true, true, true, false));
insert into results select 'signed-in can read the new column on their own row', (select call_changes from notification_prefs) is true;
do $$ begin
  begin perform * from public.set_notification_prefs('22222222-2222-2222-2222-222222222222', null, null, false, true);
    insert into results values ('outsider cannot change call_changes in another company', false);
  exception when insufficient_privilege then insert into results values ('outsider cannot change call_changes in another company', true); end;
  begin perform count(*) from call_snapshots;
    insert into results values ('signed-in cannot read snapshots', false);
  exception when others then insert into results values ('signed-in cannot read snapshots', true); end;
end $$;
reset role;
insert into results values ('signed-in: no access to snapshots', not has_table_privilege('authenticated', 'public.call_snapshots', 'select,insert,update,delete'));
insert into results values ('anon: no access to snapshots', not has_table_privilege('anon', 'public.call_snapshots', 'select,insert,update,delete'));
set role service_role;
insert into call_snapshots(org_id, entry_id, data) values (:'A', 'e1', '{"date":"2026-12-06"}');
insert into call_snapshots(org_id, entry_id, data) values (:'A', 'e1', '{"date":"2026-12-07"}') on conflict (org_id, entry_id) do update set data = excluded.data;
reset role;
insert into results select 'service role upserts a snapshot, one row per call', (select count(*) from call_snapshots) = 1 and (select data->>'date' from call_snapshots) = '2026-12-07';
delete from orgs where id = :'A';
insert into results select 'deleting a company removes its snapshots', (select count(*) from call_snapshots) = 0;

-- 11. deleting a user takes their settings and history with them
delete from auth.users where id = '00000000-0000-0000-0000-0000000000b1';
insert into results select 'deleting a user removes prefs and log', (select count(*) from notification_prefs where user_id = '00000000-0000-0000-0000-0000000000b1') = 0
  and (select count(*) from notification_log where user_id = '00000000-0000-0000-0000-0000000000b1') = 0;

reset role;
select case when ok then 'PASS' else 'FAIL' end as r, name from results order by r desc, name;
\echo
select count(*) filter (where not ok) as failures from results \gset
\if :failures
  \echo FAILED
  \quit 1
\endif
