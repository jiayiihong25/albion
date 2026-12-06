-- Apply after 0015_dish_swaps.sql. Safe to re-run.
-- Web Push PWA subscriptions, per-member reminder preferences, and deduplication log.
begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  roommate_id uuid not null references public.roommates(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_https_endpoint check (endpoint ~ '^https://')
);

create index if not exists push_subscriptions_roommate_idx
  on public.push_subscriptions (roommate_id);

alter table public.push_subscriptions enable row level security;

revoke all on table public.push_subscriptions from public, anon, authenticated;
grant select, delete on table public.push_subscriptions to authenticated;

drop policy if exists "Members read own push subscriptions" on public.push_subscriptions;
create policy "Members read own push subscriptions"
  on public.push_subscriptions
  for select
  to authenticated
  using (roommate_id = (select public.house_member_id()));

drop policy if exists "Members delete own push subscriptions" on public.push_subscriptions;
create policy "Members delete own push subscriptions"
  on public.push_subscriptions
  for delete
  to authenticated
  using (roommate_id = (select public.house_member_id()));

create or replace function public.upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns public.push_subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_id uuid := public.house_member_id();
  cleaned_endpoint text := btrim(coalesce(p_endpoint, ''));
  cleaned_p256dh text := btrim(coalesce(p_p256dh, ''));
  cleaned_auth text := btrim(coalesce(p_auth, ''));
  cleaned_ua text := nullif(left(btrim(coalesce(p_user_agent, '')), 300), '');
  result public.push_subscriptions;
begin
  if member_id is null then
    raise exception 'House membership required' using errcode = '42501';
  end if;
  if cleaned_endpoint !~ '^https://' or length(cleaned_endpoint) > 2048 then
    raise exception 'Invalid push endpoint' using errcode = '22023';
  end if;
  if length(cleaned_p256dh) = 0 or length(cleaned_auth) = 0 then
    raise exception 'Missing push encryption keys' using errcode = '22023';
  end if;

  insert into public.push_subscriptions (roommate_id, endpoint, p256dh, auth, user_agent, updated_at)
  values (member_id, cleaned_endpoint, cleaned_p256dh, cleaned_auth, cleaned_ua, now())
  on conflict (endpoint) do update set
    roommate_id = excluded.roommate_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    user_agent = excluded.user_agent,
    updated_at = now()
  returning * into result;

  insert into public.reminder_preferences (roommate_id)
  values (member_id)
  on conflict (roommate_id) do nothing;

  return result;
end
$$;

revoke all on function public.upsert_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.upsert_push_subscription(text, text, text, text) to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_id uuid := public.house_member_id();
  deleted_count integer := 0;
begin
  if member_id is null then
    raise exception 'House membership required' using errcode = '42501';
  end if;
  if p_endpoint is null or length(btrim(p_endpoint)) = 0 then
    return false;
  end if;

  delete from public.push_subscriptions
  where endpoint = btrim(p_endpoint)
    and roommate_id = member_id;
  get diagnostics deleted_count = row_count;
  return deleted_count > 0;
end
$$;

revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;

create table if not exists public.reminder_preferences (
  roommate_id uuid primary key references public.roommates(id) on delete cascade,
  dishes boolean not null default true,
  garbage boolean not null default true,
  fridge boolean not null default true,
  snipes boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.reminder_preferences enable row level security;

revoke all on table public.reminder_preferences from public, anon, authenticated;
grant select, insert, update on table public.reminder_preferences to authenticated;

drop policy if exists "Members read own reminder preferences" on public.reminder_preferences;
create policy "Members read own reminder preferences"
  on public.reminder_preferences
  for select
  to authenticated
  using (roommate_id = (select public.house_member_id()));

drop policy if exists "Members insert own reminder preferences" on public.reminder_preferences;
create policy "Members insert own reminder preferences"
  on public.reminder_preferences
  for insert
  to authenticated
  with check (roommate_id = (select public.house_member_id()));

drop policy if exists "Members update own reminder preferences" on public.reminder_preferences;
create policy "Members update own reminder preferences"
  on public.reminder_preferences
  for update
  to authenticated
  using (roommate_id = (select public.house_member_id()))
  with check (roommate_id = (select public.house_member_id()));

-- Server-only deduplication log so cron retries never double-notify.
create table if not exists public.reminder_log (
  reminder_key text primary key,
  roommate_id uuid not null references public.roommates(id) on delete cascade,
  kind text not null check (kind in ('dishes', 'garbage', 'fridge', 'snipes')),
  sent_at timestamptz not null default now()
);

create index if not exists reminder_log_sent_at_idx
  on public.reminder_log (sent_at);

alter table public.reminder_log enable row level security;
revoke all on table public.reminder_log from public, anon, authenticated;

commit;
