import type { SupabaseClient } from "@supabase/supabase-js";
import type { GarbageCollectionDay, GarbageDayCheckIn } from "./types";
import { addDays, calendarDate, houseDishDay } from "./dish-calendar.ts";
import { savePhotoCheckIn } from "./photo-check-in.ts";

export const GARBAGE_DAY_PHOTO_BUCKET = "garbage-day-photos";
export const GARBAGE_DAY_COLUMNS = "id,collection_on,roommate_id,photo_path,created_at";
export const GARBAGE_DAY_POINTS = { solo: 4, split: 2 } as const;
export const HOUSE_COLLECTION_LABEL = "38 Albion St · London Zone B1";

/**
 * City of London, Ontario — Zone B1 (38 Albion Street) 2026–2027 curbside schedule.
 * Recycling and Green Bin go out every collection day; Garbage is bi-weekly
 * (plus transition weeks). Put bins out the night before (after 6pm, by 7am).
 */
export const ALBION_COLLECTION_SCHEDULE: readonly GarbageCollectionDay[] = [
  { collection_on: "2026-10-05", has_garbage: true, has_yard_waste: true, holiday_shifted: true },
  { collection_on: "2026-10-13", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2026-10-20", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-10-27", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-11-03", has_garbage: false, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2026-11-10", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-11-17", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-11-24", has_garbage: true, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2026-12-01", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-12-08", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-12-15", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-12-22", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2026-12-30", has_garbage: false, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-01-07", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-01-14", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-01-21", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-01-28", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-02-04", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-02-11", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-02-19", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-02-26", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-03-05", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-03-12", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-03-19", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-03-29", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-04-05", has_garbage: false, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2027-04-12", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-04-19", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-04-26", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-05-03", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-05-10", has_garbage: true, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2027-05-17", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-05-25", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-06-01", has_garbage: false, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2027-06-08", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-06-15", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-06-22", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-06-29", has_garbage: false, has_yard_waste: true, holiday_shifted: false },
  { collection_on: "2027-07-07", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-07-14", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-07-21", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-07-28", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-08-05", has_garbage: true, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-08-12", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-08-19", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-08-26", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-09-02", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-09-10", has_garbage: false, has_yard_waste: false, holiday_shifted: true },
  { collection_on: "2027-09-17", has_garbage: true, has_yard_waste: false, holiday_shifted: false },
  { collection_on: "2027-09-24", has_garbage: false, has_yard_waste: false, holiday_shifted: false },
];

export type GarbageEvent = GarbageCollectionDay & {
  /** The night before collection day when bins go out to the curb. */
  put_out_on: string;
};

export function toGarbageEvent(day: GarbageCollectionDay): GarbageEvent {
  return { ...day, put_out_on: addDays(day.collection_on, -1) };
}

/**
 * The active "garbage night" in Toronto time: runs from 8am the day before
 * collection until 8am on collection morning (matching houseDishDay).
 */
export function activeGarbageNight(now = new Date()) {
  return houseDishDay(now);
}

/** Returns the collection event currently open for night-before check-ins, if any. */
export function currentGarbageEvent(
  schedule: readonly GarbageCollectionDay[] = ALBION_COLLECTION_SCHEDULE,
  now = new Date(),
): GarbageEvent | null {
  const night = activeGarbageNight(now);
  const collectionDay = addDays(night, 1);
  const match = schedule.find((day) => day.collection_on === collectionDay);
  return match ? toGarbageEvent(match) : null;
}

/** Returns upcoming collection events (including any event currently open tonight). */
export function upcomingGarbageEvents(
  schedule: readonly GarbageCollectionDay[] = ALBION_COLLECTION_SCHEDULE,
  now = new Date(),
  limit = 5,
): GarbageEvent[] {
  const night = activeGarbageNight(now);
  const minCollectionDay = addDays(night, 1);
  return schedule
    .filter((day) => day.collection_on >= minCollectionDay)
    .sort((a, b) => a.collection_on.localeCompare(b.collection_on))
    .slice(0, limit)
    .map(toGarbageEvent);
}

/** Whole calendar days from `fromDate` to `toDate`. */
export function daysBetween(fromDate: string, toDate: string) {
  return Math.round((calendarDate(toDate).getTime() - calendarDate(fromDate).getTime()) / 86_400_000);
}

/** Points each contributor earns for a collection event given total contributors. */
export function garbageDayPointsForCount(contributorCount: number) {
  if (contributorCount <= 0) return 0;
  return contributorCount === 1 ? GARBAGE_DAY_POINTS.solo : GARBAGE_DAY_POINTS.split;
}

/**
 * Totals Garbage Day points and event counts per roommate_id:
 * 4 points for a solo collection night, 2 points each when 2+ roommates contribute.
 */
export function scoreGarbageDayCheckIns(
  checkIns: Pick<GarbageDayCheckIn, "collection_on" | "roommate_id">[],
) {
  const byEvent = new Map<string, Set<string>>();
  for (const entry of checkIns) {
    let people = byEvent.get(entry.collection_on);
    if (!people) {
      people = new Set();
      byEvent.set(entry.collection_on, people);
    }
    people.add(entry.roommate_id);
  }
  const totals = new Map<string, { events: number; points: number }>();
  for (const people of byEvent.values()) {
    const pts = garbageDayPointsForCount(people.size);
    for (const roommateId of people) {
      const current = totals.get(roommateId) ?? { events: 0, points: 0 };
      current.events += 1;
      current.points += pts;
      totals.set(roommateId, current);
    }
  }
  return totals;
}

/** Human-readable list of streams going to the curb on a collection day. */
export function streamSummary(day: Pick<GarbageCollectionDay, "has_garbage" | "has_yard_waste">) {
  const items = day.has_garbage ? ["Garbage", "Recycling", "Green Bin"] : ["Recycling", "Green Bin"];
  if (day.has_yard_waste) items.push("Yard Waste");
  return items.join(" · ");
}

export async function saveGarbageDayCheckIn(
  client: SupabaseClient,
  input: { file: File; collectionOn: string; roommateId: string },
  onStage?: (stage: "uploading" | "saving") => void,
) {
  return savePhotoCheckIn<GarbageDayCheckIn>(client, {
    file: input.file,
    day: input.collectionOn,
    roommateId: input.roommateId,
    bucket: GARBAGE_DAY_PHOTO_BUCKET,
    rpc: "submit_garbage_day_check_in",
    args: (path) => ({ p_collection_on: input.collectionOn, p_photo_path: path }),
    table: "garbage_day_check_ins",
    columns: GARBAGE_DAY_COLUMNS,
    duplicateMessage: "You already checked in for this garbage night. Refreshing…",
  }, onStage);
}
