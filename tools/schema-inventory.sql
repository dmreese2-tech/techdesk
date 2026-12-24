-- Lists what the database is made of, with no data in it: every function, view,
-- trigger and row-level security policy in public (and storage policies), and
-- every column in public. Read-only.
--
-- tools/fresh-db-test.sh runs this on a database built from the repo. Run the same
-- query in a Supabase project's SQL editor, download the result as CSV, and pass
-- that file to the script to see where the project and the repo differ.
select 'function' as kind, p.proname as name, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prokind = 'f'
union all
select 'view', c.relname, pg_get_viewdef(c.oid, true)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'v'
union all
select 'trigger', t.tgname, pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
union all
select 'policy', tablename || '.' || policyname, cmd || ' using (' || coalesce(qual, '') || ') check (' || coalesce(with_check, '') || ')'
from pg_policies where schemaname in ('public', 'storage')
union all
select 'column', table_name || '.' || column_name, data_type || coalesce(' default ' || column_default, '')
from information_schema.columns where table_schema = 'public'
order by 1, 2;
