-- 21-position-lists.sql
--
-- RECOVERED. This file was never committed. It is rebuilt from what the live
-- project holds (schema inventory, 2026-12-24), so a new database matches it.
-- The number is a best guess from the gap; what it holds is exact.
--
-- The lists of positions a company offers for crew, musicians and staff,
-- read by persistence.js as settings.positions. Safe to run again.

alter table public.org_settings add column if not exists crew_positions jsonb default '[]'::jsonb;
alter table public.org_settings add column if not exists musician_positions jsonb default '[]'::jsonb;
alter table public.org_settings add column if not exists staff_positions jsonb default '[]'::jsonb;
