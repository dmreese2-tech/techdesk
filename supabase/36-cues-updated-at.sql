-- =============================================================================
-- 36: cues get updated_at, and their (show, dept, number) check waits for the
--     end of each statement.
--
-- The app now saves only the rows that changed (src/rowDiff.js) and checks
-- updated_at first, so it doesn't write over a row somebody else saved after
-- this screen loaded it. Every other table the app saves already had
-- updated_at; cues didn't, because each save used to delete a show's whole
-- sheet and insert it again.
--
-- Saving changed cues in place means renumbering is an update, and swapping
-- two cues' numbers in one update breaks (show_id, dept, num) halfway through
-- when the check runs row by row. As deferrable (initially immediate), it
-- runs once at the end of the statement instead, which is when the numbers
-- are unique again. Nothing else about the rule changes.
--
-- Until this runs, the app still works: the clash check is off for cues, and
-- a renumber that trips the check falls back to rewriting that show's sheet.
--
-- Safe to run more than once.
-- =============================================================================

alter table public.cues add column if not exists updated_at timestamptz not null default now();

drop trigger if exists set_updated_at on public.cues;
create trigger set_updated_at before update on public.cues
  for each row execute function public.set_updated_at();

do $$
declare
  c record;
begin
  -- The unique constraint on (show_id, dept, num), whatever it's called.
  for c in
    select con.conname, con.condeferrable
    from pg_constraint con
    where con.conrelid = 'public.cues'::regclass
      and con.contype = 'u'
      and (
        select array_agg(att.attname::text order by att.attname)
        from unnest(con.conkey) k(attnum)
        join pg_attribute att on att.attrelid = con.conrelid and att.attnum = k.attnum
      ) = array['dept', 'num', 'show_id']
  loop
    if not c.condeferrable then
      execute format('alter table public.cues drop constraint %I', c.conname);
    end if;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.cues'::regclass and conname = 'cues_show_id_dept_num_key'
  ) then
    alter table public.cues
      add constraint cues_show_id_dept_num_key unique (show_id, dept, num)
      deferrable initially immediate;
  end if;
end $$;

-- To check by hand: one row, deferrable = true.
-- select conname, condeferrable as deferrable
-- from pg_constraint
-- where conrelid = 'public.cues'::regclass and contype = 'u';
