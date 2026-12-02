-- Apply after 0013_garbage_day.sql. Safe to re-run.
-- Allows manual/backfilled Garbage Day entries without a photo (live check-ins
-- via submit_garbage_day_check_in still require an uploaded photo) and records
-- the two collection days completed before Garbage Day check-ins went live:
--   - 2026-12-01 (this week): Jiayi + Vincent
--   - 2026-11-24 (last week): Jiayi + Kevin
begin;

alter table public.garbage_day_check_ins
  alter column photo_path drop not null;

insert into public.garbage_day_check_ins (collection_on, roommate_id, photo_path, created_at)
select v.collection_on, r.id, null, v.created_at
from (
  values
    (date '2026-12-01', 'Jiayi',   timestamptz '2026-11-30 21:00:00-05'),
    (date '2026-12-01', 'Vincent', timestamptz '2026-11-30 21:00:00-05'),
    (date '2026-11-24', 'Jiayi',   timestamptz '2026-11-23 21:00:00-05'),
    (date '2026-11-24', 'Kevin',   timestamptz '2026-11-23 21:00:00-05')
) as v(collection_on, roommate_name, created_at)
join public.roommates r on r.name = v.roommate_name
on conflict (collection_on, roommate_id) do nothing;

commit;
