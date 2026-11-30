-- Calendar feed links.
--
-- A person subscribes their phone's calendar to their own Tech Desk calls. A
-- calendar app cannot sign in, so the link carries a secret: anyone holding
-- it can read that person's calls, which is why it is a long random token,
-- shown only to its owner, and replaceable in one tap.
--
-- One link per person per company. Resetting replaces the token, so the old
-- link stops working at once.
--
-- The feed itself is served by the `calendar` Edge Function, which looks the
-- token up with the service role. This migration deliberately gives the
-- signed-in app NO way to read other people's tokens or to choose its own:
--   * the table can be read only for your own rows (RLS), and never written
--     directly;
--   * get_calendar_feed / reset_calendar_feed are the only ways in, and both
--     mint the token on the server.
--
-- Auth is untouched. This reads auth.uid() and nothing else.

create table if not exists public.calendar_feeds (
  user_id    uuid not null references auth.users(id) on delete cascade,
  org_id     uuid not null references public.orgs(id) on delete cascade,
  token      text not null unique check (token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  rotated_at timestamptz not null default now(),
  primary key (user_id, org_id)
);

alter table public.calendar_feeds enable row level security;

drop policy if exists calendar_feeds_select_own on public.calendar_feeds;
create policy calendar_feeds_select_own on public.calendar_feeds
  for select to authenticated
  using (user_id = auth.uid());

-- No insert / update / delete policies: with RLS on, that means no one but
-- the service role can write. Belt and braces on the grants as well.
revoke all on public.calendar_feeds from anon, authenticated;
grant select on public.calendar_feeds to authenticated;

-- 64 hex characters from two random UUIDs (about 240 bits). gen_random_uuid is
-- built in, so no extension is needed.
create or replace function public.new_calendar_token()
returns text
language sql
volatile
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

-- Your link for this company, made the first time you ask.
create or replace function public.get_calendar_feed(check_org_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  result text;
begin
  if auth.uid() is null or not is_org_member(check_org_id) then
    raise exception 'Not a member of this company' using errcode = '42501';
  end if;
  insert into calendar_feeds (user_id, org_id, token)
    values (auth.uid(), check_org_id, new_calendar_token())
    on conflict (user_id, org_id) do nothing;
  select token into result from calendar_feeds
    where user_id = auth.uid() and org_id = check_org_id;
  return result;
end;
$$;

-- Replace it. The old link is dead from this moment.
create or replace function public.reset_calendar_feed(check_org_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  result text;
begin
  if auth.uid() is null or not is_org_member(check_org_id) then
    raise exception 'Not a member of this company' using errcode = '42501';
  end if;
  insert into calendar_feeds (user_id, org_id, token)
    values (auth.uid(), check_org_id, new_calendar_token())
    on conflict (user_id, org_id)
    do update set token = excluded.token, rotated_at = now()
    returning token into result;
  return result;
end;
$$;

revoke execute on function public.get_calendar_feed(uuid) from public, anon;
revoke execute on function public.reset_calendar_feed(uuid) from public, anon;
revoke execute on function public.new_calendar_token() from public, anon, authenticated;
grant execute on function public.get_calendar_feed(uuid) to authenticated;
grant execute on function public.reset_calendar_feed(uuid) to authenticated;
