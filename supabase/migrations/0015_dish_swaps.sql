-- Apply after 0014_garbage_day_backfill.sql. Safe to re-run.
-- Instant day swaps within a Mon–Sat dish week, replacing verbal agreements.
-- Swaps are applied in chronological order to resolve who is on duty each day.
begin;

create table if not exists public.dish_swaps (
  id uuid primary key default gen_random_uuid(),
  week_start date not null,
  day_a date not null,
  day_b date not null,
  created_by uuid not null references public.roommates(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint dish_swaps_ordered_days check (day_a < day_b),
  constraint dish_swaps_mon_to_sat check (
    extract(isodow from day_a) between 1 and 6
    and extract(isodow from day_b) between 1 and 6
  ),
  constraint dish_swaps_same_week check (
    extract(isodow from week_start) = 1
    and day_a >= week_start
    and day_b <= week_start + 5
  )
);

create index if not exists dish_swaps_week_order_idx
  on public.dish_swaps (week_start, created_at, id);

alter table public.dish_swaps enable row level security;

revoke all on table public.dish_swaps from public, anon, authenticated;
grant select on table public.dish_swaps to authenticated;

drop policy if exists "House members can read dish swaps" on public.dish_swaps;
create policy "House members can read dish swaps"
  on public.dish_swaps
  for select
  to authenticated
  using ((select public.house_member_id()) is not null);

create or replace function public.swap_dish_days(p_day_a date, p_day_b date)
returns public.dish_swaps
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_id uuid := public.house_member_id();
  first_day date;
  second_day date;
  monday date;
  open_dish_day date;
  open_week_start date;
  result public.dish_swaps;
begin
  if member_id is null then
    raise exception 'House membership required' using errcode = '42501';
  end if;
  if p_day_a is null or p_day_b is null or p_day_a = p_day_b then
    raise exception 'Pick two different days to swap' using errcode = '22023';
  end if;

  first_day := least(p_day_a, p_day_b);
  second_day := greatest(p_day_a, p_day_b);

  if extract(isodow from first_day) not between 1 and 6
     or extract(isodow from second_day) not between 1 and 6 then
    raise exception 'Only Monday through Saturday shifts can be swapped' using errcode = '22023';
  end if;

  monday := date_trunc('week', first_day)::date;
  if date_trunc('week', second_day)::date <> monday then
    raise exception 'Swapped days must be in the same week' using errcode = '22023';
  end if;

  open_dish_day := ((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date;
  open_week_start := date_trunc('week', open_dish_day)::date;
  if monday < open_week_start then
    raise exception 'That week has already closed' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.dish_completions c
    where c.performed_on in (first_day, second_day)
  ) then
    raise exception 'Can''t swap a day that''s already been washed' using errcode = '22023';
  end if;

  insert into public.dish_swaps(week_start, day_a, day_b, created_by)
    values (monday, first_day, second_day, member_id)
    returning * into result;
  return result;
end
$$;

revoke all on function public.swap_dish_days(date, date) from public, anon;
grant execute on function public.swap_dish_days(date, date) to authenticated;

create or replace function public.undo_dish_swap(p_swap_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_id uuid := public.house_member_id();
  swap_row public.dish_swaps;
  open_dish_day date;
  open_week_start date;
begin
  if member_id is null then
    raise exception 'House membership required' using errcode = '42501';
  end if;
  if p_swap_id is null then
    return false;
  end if;

  select * into swap_row from public.dish_swaps where id = p_swap_id;
  if not found then
    return false;
  end if;

  open_dish_day := ((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date;
  open_week_start := date_trunc('week', open_dish_day)::date;
  if swap_row.week_start < open_week_start then
    raise exception 'That week has already closed' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.dish_completions c
    where c.performed_on in (swap_row.day_a, swap_row.day_b)
  ) then
    raise exception 'Can''t undo a swap after a day has been washed' using errcode = '22023';
  end if;

  delete from public.dish_swaps where id = p_swap_id;
  return true;
end
$$;

revoke all on function public.undo_dish_swap(uuid) from public, anon;
grant execute on function public.undo_dish_swap(uuid) to authenticated;

commit;
