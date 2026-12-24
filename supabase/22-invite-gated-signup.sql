-- 22-invite-gated-signup.sql
--
-- RECOVERED. This file was never committed. The function below is copied
-- from the live project (schema inventory, 2026-12-24). The file name is the
-- one src/Auth.jsx already points to.
--
-- A Supabase "before user created" Auth hook: an account may only be made
-- with an invite code that matches a company. Creating the function does
-- nothing by itself. To turn it on, open the Supabase dashboard,
-- Authentication > Hooks, add a "Before User Created" hook, choose Postgres,
-- and pick public.hook_require_invite_code. On 2026-12-24 the live project
-- had the function but no hook turned on, so sign-up was not gated.
--
-- Only Supabase Auth should call it. Left callable by anyone, it would let a
-- stranger test guesses at invite codes through the API, so the grants below
-- follow Supabase's own instructions for hook functions. Safe to run again.

CREATE OR REPLACE FUNCTION public.hook_require_invite_code(event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  raw_code text;
  target public.orgs;
begin
  raw_code := event -> 'user' -> 'user_metadata' ->> 'invite_code';

  if raw_code is null or trim(raw_code) = '' then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'An invite code is required to create an account.'
      )
    );
  end if;

  -- Same normalization join_org_by_code uses, so the code someone was
  -- actually handed (spaces, mixed case) matches without being fussy about
  -- it. Deliberately the same vague failure message as join_org_by_code,
  -- for the same reason: a message that distinguished "no such code" from
  -- "expired" or "wrong company" turns this into an oracle for guessing.
  select * into target from public.orgs
    where upper(replace(invite_code, ' ', '')) = upper(replace(trim(raw_code), ' ', ''));

  if not found then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'That invite code does not match a company.'
      )
    );
  end if;

  -- Valid code. Allow the signup — the client joins the matching org with
  -- the same code via join_org_by_code right after, using the session this
  -- creates. This hook only decides whether an account gets to exist.
  return '{}'::jsonb;
end;
$function$;

revoke execute on function public.hook_require_invite_code(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function public.hook_require_invite_code(jsonb) to supabase_auth_admin;
  end if;
end $$;
