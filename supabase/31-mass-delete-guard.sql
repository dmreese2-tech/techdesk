-- 31-mass-delete-guard.sql
--
-- RECOVERED. Never committed; copied from the live project (schema
-- inventory, 2026-12-24). The number is a best guess from the gap.
--
-- A safety net: one statement may not delete more than a set number of
-- rows from these tables, because a bulk delete here almost always means a
-- bug (see the review's finding on whole-list saves). The limit per table is
-- the trigger's argument. Safe to run again.

CREATE OR REPLACE FUNCTION public.block_mass_delete()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  deleted_count int;
  max_allowed int := coalesce(nullif(TG_ARGV[0], '')::int, 25);
begin
  select count(*) into deleted_count from deleted_rows;
  if deleted_count > max_allowed then
    raise exception
      'Refusing to delete % rows from % in one statement (limit %). '
      'This almost always means a bug, not an intentional bulk delete. '
      'If it is intentional: alter table public.% disable trigger trg_block_mass_delete; '
      'run the delete; then re-enable the trigger.',
      deleted_count, TG_TABLE_NAME, max_allowed, TG_TABLE_NAME;
  end if;
  return null;
end;
$function$;

drop trigger if exists trg_block_mass_delete on public.cues;
create trigger trg_block_mass_delete AFTER DELETE ON public.cues REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('1000');
drop trigger if exists trg_block_mass_delete on public.people;
create trigger trg_block_mass_delete AFTER DELETE ON public.people REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('40');
drop trigger if exists trg_block_mass_delete on public.shows;
create trigger trg_block_mass_delete AFTER DELETE ON public.shows REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('3');
drop trigger if exists trg_block_mass_delete on public.inventory_items;
create trigger trg_block_mass_delete AFTER DELETE ON public.inventory_items REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('50');
drop trigger if exists trg_block_mass_delete on public.calls;
create trigger trg_block_mass_delete AFTER DELETE ON public.calls REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('75');
drop trigger if exists trg_block_mass_delete on public.show_items;
create trigger trg_block_mass_delete AFTER DELETE ON public.show_items REFERENCING OLD TABLE AS deleted_rows FOR EACH STATEMENT EXECUTE FUNCTION block_mass_delete('1000');
