-- 22b-calls-into-schedule-helpers.sql
--
-- RECOVERED. Never committed; copied from the live project (schema
-- inventory, 2026-12-24). The number is a best guess: code comments say
-- migration 22 folded the old callboard into the schedule.
--
-- Helpers that turned old call slots ({filledBy, attendance}) into schedule
-- positions with sign-ups, and 12-hour times into 24-hour ones. The one-off
-- data rewrite that used them is not recoverable and a new database does not
-- need it; the app still folds any old calls in when it loads
-- (foldCallsIntoSchedule in src/shared.jsx). They are kept so a rebuilt
-- database matches the live one. Safe to run again.

CREATE OR REPLACE FUNCTION public.tdx_convert_slots(slots jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(jsonb_agg(
    case
      when s ? 'signups' then s          -- already converted; leave alone
      else jsonb_build_object(
        'id',         coalesce(s->>'id', 'slot-' || (ord - 1)::text),
        'personType', coalesce(s->>'personType', 'crew'),
        'role',       coalesce(s->>'role', ''),
        'needed',     1,
        'signups',    case
                        when s->>'filledBy' is null then '[]'::jsonb
                        else jsonb_build_array(jsonb_build_object(
                          'id',       coalesce(s->>'id', 'slot') || '-su0',
                          'personId', s->>'filledBy',
                          'from',     '',
                          'to',       ''
                        ))
                      end
      )
    end
    order by ord
  ), '[]'::jsonb)
  from jsonb_array_elements(coalesce(slots, '[]'::jsonb)) with ordinality as t(s, ord);
$function$;

CREATE OR REPLACE FUNCTION public.tdx_slots_to_roll(slots jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(jsonb_object_agg(s->>'filledBy', s->>'attendance'), '{}'::jsonb)
  from jsonb_array_elements(coalesce(slots, '[]'::jsonb)) s
  where s->>'filledBy' is not null
    and s->>'attendance' is not null
    and s->>'attendance' <> 'pending';
$function$;

CREATE OR REPLACE FUNCTION public.tdx_time12_to_24(t text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  m text[];
  h int;
begin
  if t is null then return null; end if;
  -- Already 24-hour?
  if t ~ '^\d{1,2}:\d{2}$' then
    return lpad(split_part(t, ':', 1), 2, '0') || ':' || split_part(t, ':', 2);
  end if;
  m := regexp_match(t, '(\d{1,2}):(\d{2})\s*([AaPp])[Mm]');
  if m is null then return null; end if;
  h := m[1]::int;
  if upper(m[3]) = 'P' and h <> 12 then h := h + 12; end if;
  if upper(m[3]) = 'A' and h = 12 then h := 0; end if;
  return lpad(h::text, 2, '0') || ':' || m[2];
end;
$function$;
