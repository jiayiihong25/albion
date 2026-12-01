-- Apply after 0012_dish_collabs.sql. Safe to re-run.
-- Garbage Day: 38 Albion St, London ON (Zone B1) curbside collection schedule.
-- Check-ins open the night before collection day (8am the day before through
-- 8am collection morning, Toronto time). Multiple housemates can contribute to
-- the same collection event (once per person): 4 pts solo, 2 pts each when split.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('garbage-day-photos', 'garbage-day-photos', false, 20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.garbage_collection_days (
  collection_on date primary key,
  has_garbage boolean not null default false,
  has_yard_waste boolean not null default false,
  holiday_shifted boolean not null default false
);
alter table public.garbage_collection_days enable row level security;
revoke all on public.garbage_collection_days from anon, authenticated;
grant select on public.garbage_collection_days to authenticated;
drop policy if exists "Members read garbage collection days" on public.garbage_collection_days;
create policy "Members read garbage collection days" on public.garbage_collection_days for select to authenticated
  using ((select public.house_member_id()) is not null);

-- 38 Albion Street, London ON — City of London Zone B1 (2026-2027 schedule).
insert into public.garbage_collection_days (collection_on, has_garbage, has_yard_waste, holiday_shifted) values
  ('2026-10-05', true,  true,  true),
  ('2026-10-13', true,  false, true),
  ('2026-10-20', false, false, false),
  ('2026-10-27', true,  false, false),
  ('2026-11-03', false, true,  false),
  ('2026-11-10', true,  false, false),
  ('2026-11-17', false, false, false),
  ('2026-11-24', true,  true,  false),
  ('2026-12-01', false, false, false),
  ('2026-12-08', true,  false, false),
  ('2026-12-15', false, false, false),
  ('2026-12-22', true,  false, false),
  ('2026-12-30', false, false, true),
  ('2027-01-07', true,  false, true),
  ('2027-01-14', false, false, false),
  ('2027-01-21', true,  false, false),
  ('2027-01-28', false, false, false),
  ('2027-02-04', true,  false, false),
  ('2027-02-11', false, false, false),
  ('2027-02-19', true,  false, true),
  ('2027-02-26', false, false, false),
  ('2027-03-05', true,  false, false),
  ('2027-03-12', false, false, false),
  ('2027-03-19', true,  false, false),
  ('2027-03-29', true,  false, true),
  ('2027-04-05', false, true,  false),
  ('2027-04-12', true,  false, false),
  ('2027-04-19', false, false, false),
  ('2027-04-26', true,  false, false),
  ('2027-05-03', false, false, false),
  ('2027-05-10', true,  true,  false),
  ('2027-05-17', false, false, false),
  ('2027-05-25', true,  false, true),
  ('2027-06-01', false, true,  false),
  ('2027-06-08', true,  false, false),
  ('2027-06-15', false, false, false),
  ('2027-06-22', true,  false, false),
  ('2027-06-29', false, true,  false),
  ('2027-07-07', true,  false, true),
  ('2027-07-14', false, false, false),
  ('2027-07-21', true,  false, false),
  ('2027-07-28', false, false, false),
  ('2027-08-05', true,  false, true),
  ('2027-08-12', false, false, false),
  ('2027-08-19', true,  false, false),
  ('2027-08-26', false, false, false),
  ('2027-09-02', true,  false, false),
  ('2027-09-10', false, false, true),
  ('2027-09-17', true,  false, false),
  ('2027-09-24', false, false, false)
on conflict (collection_on) do update set
  has_garbage = excluded.has_garbage,
  has_yard_waste = excluded.has_yard_waste,
  holiday_shifted = excluded.holiday_shifted;

-- Multiple housemates can contribute to the same collection event, once per person.
create table if not exists public.garbage_day_check_ins (
  id uuid primary key default gen_random_uuid(),
  collection_on date not null references public.garbage_collection_days(collection_on),
  roommate_id uuid not null references public.roommates(id),
  photo_path text not null unique,
  created_at timestamptz not null default now(),
  unique (collection_on, roommate_id)
);
alter table public.garbage_day_check_ins enable row level security;
revoke all on public.garbage_day_check_ins from anon, authenticated;
grant select on public.garbage_day_check_ins to authenticated;
drop policy if exists "Members read garbage day check-ins" on public.garbage_day_check_ins;
create policy "Members read garbage day check-ins" on public.garbage_day_check_ins for select to authenticated
  using ((select public.house_member_id()) is not null);

create or replace function public.garbage_day_photo_is_recorded(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.garbage_day_check_ins c where c.photo_path = p_path);
$$;
revoke all on function public.garbage_day_photo_is_recorded(text) from public, anon;
grant execute on function public.garbage_day_photo_is_recorded(text) to authenticated;

drop policy if exists "Members upload their garbage day photos" on storage.objects;
create policy "Members upload their garbage day photos" on storage.objects for insert to authenticated with check (
  bucket_id = 'garbage-day-photos' and (select public.house_member_id()) is not null
  and (storage.foldername(name))[1] = (select public.house_member_id())::text
  and array_length(storage.foldername(name), 1) = 2
);
drop policy if exists "Members read house garbage day photos" on storage.objects;
create policy "Members read house garbage day photos" on storage.objects for select to authenticated using (
  bucket_id = 'garbage-day-photos' and (select public.house_member_id()) is not null
  and (public.garbage_day_photo_is_recorded(name)
    or (storage.foldername(name))[1] = (select public.house_member_id())::text)
);
drop policy if exists "Members clean up unused garbage day photos" on storage.objects;
create policy "Members clean up unused garbage day photos" on storage.objects for delete to authenticated using (
  bucket_id = 'garbage-day-photos' and (select public.house_member_id()) is not null
  and owner_id = (select auth.uid())::text
  and (storage.foldername(name))[1] = (select public.house_member_id())::text
  and not public.garbage_day_photo_is_recorded(name)
);

-- The server decides the active garbage night (8am the day before through 8am
-- collection morning in Toronto time) and the credited member.
create or replace function public.submit_garbage_day_check_in(p_collection_on date, p_photo_path text)
returns public.garbage_day_check_ins language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid := public.house_member_id();
  active_night date := ((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date;
  result public.garbage_day_check_ins;
begin
  if member_id is null then raise exception 'House membership required' using errcode = '42501'; end if;
  if p_collection_on is null
    or not exists (select 1 from public.garbage_collection_days d where d.collection_on = p_collection_on) then
    raise exception 'That date is not a scheduled collection day' using errcode = '22023';
  end if;
  if active_night <> (p_collection_on - 1) then
    raise exception 'Check-ins open the night before collection day' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'garbage-day-photos' and o.name = p_photo_path
    and o.owner_id = auth.uid()::text and (storage.foldername(o.name))[1] = member_id::text
    and (storage.foldername(o.name))[2] = p_collection_on::text) then
    raise exception 'Upload your photo first' using errcode = '42501';
  end if;
  if public.garbage_day_photo_is_recorded(p_photo_path) then
    raise exception 'This photo is already attached to a check-in' using errcode = '23505';
  end if;
  insert into public.garbage_day_check_ins(collection_on, roommate_id, photo_path)
    values (p_collection_on, member_id, p_photo_path) returning * into result;
  return result;
end $$;
revoke all on function public.submit_garbage_day_check_in(date, text) from public, anon;
grant execute on function public.submit_garbage_day_check_in(date, text) to authenticated;

commit;
