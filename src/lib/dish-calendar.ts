import type { DishCompletion, DishSwap, Roommate } from "./types";

export const HOUSE_TIME_ZONE = "America/Toronto";
/** A dish day runs until this hour the next morning, so after-midnight cleanups still count for the night before. */
export const DISH_DAY_ENDS_AT_HOUR = 8;

export const DISH_ROTATION = [
  { name: "Alex", day: "Monday", avatar: "/avatars/alex.png", color: "#dce8d2" },
  { name: "Anson", day: "Tuesday", avatar: "/avatars/anson.png", color: "#e5dfef" },
  { name: "Brandon", day: "Wednesday", avatar: "/avatars/brandon.png", color: "#f0dfcd" },
  { name: "Jiayi", day: "Thursday", avatar: "/avatars/jiayi.png", color: "#d8e7ed" },
  { name: "Kevin", day: "Friday", avatar: "/avatars/kevin.png", color: "#eee5bd" },
  { name: "Vincent", day: "Saturday", avatar: "/avatars/vincent.png", color: "#eedce2" },
] as const;

export type RotationPerson = (typeof DISH_ROTATION)[number];

/** The first week the leaderboard scores; missed weeks before this never count. */
export const DISH_SCORING_STARTS = "2026-10-19";

export type HouseBreak = {
  readonly label: string;
  /** Inclusive YYYY-MM-DD start date in Toronto time. */
  readonly start: string;
  /** Inclusive YYYY-MM-DD end date in Toronto time. */
  readonly end: string;
};

/**
 * House breaks where no one is docked the −2 weekly missed-dish deduction
 * (and dish duty push reminders pause). Washes completed during a break still earn points.
 */
export const DISH_BREAKS: readonly HouseBreak[] = [
  { label: "Winter Break", start: "2026-12-16", end: "2027-01-03" },
  { label: "Reading Week", start: "2027-02-15", end: "2027-02-21" },
];

/** Returns the active house break for a YYYY-MM-DD dish day, if any. */
export function breakForDay(date: string): HouseBreak | null {
  return DISH_BREAKS.find((entry) => date >= entry.start && date <= entry.end) ?? null;
}

/** Returns the house break overlapping the Mon–Sun week containing `date`, if any. */
export function breakForWeek(date: string): HouseBreak | null {
  const monday = startOfWeek(date);
  const sunday = addDays(monday, 6);
  return DISH_BREAKS.find((entry) => monday <= entry.end && sunday >= entry.start) ?? null;
}

export type DishStatus = "done" | "due" | "missed" | "upcoming";

export const DISH_POINTS = { onTime: 3, late: 1, splitOnTime: 2, splitLate: 1, missedWeek: 2 } as const;

type ScoredCompletion = Pick<DishCompletion, "performed_on" | "roommate_id" | "created_at"> & { partner_id?: string | null };

export function buildDishLeaderboard(roommates: Pick<Roommate, "id" | "name">[], completions: ScoredCompletion[], now = new Date()) {
  const missed = missedWeeks(roommates, completions, now);
  const scores = DISH_ROTATION.map((person) => {
    const roommate = roommates.find((r) => r.name === person.name);
    let onTime = 0;
    let late = 0;
    let splitOnTime = 0;
    let splitLate = 0;
    if (roommate) {
      for (const completion of completions) {
        if (completion.roommate_id !== roommate.id && completion.partner_id !== roommate.id) continue;
        const wasOnTime = houseDishDay(new Date(completion.created_at)) <= completion.performed_on;
        // A split day credits both washers at the split rate.
        if (completion.partner_id) { if (wasOnTime) splitOnTime += 1; else splitLate += 1; }
        else if (wasOnTime) onTime += 1;
        else late += 1;
      }
    }
    // A roommate who isn't connected yet can't be docked.
    const missedCount = roommate ? missed.get(person.name) ?? 0 : 0;
    const points = onTime * DISH_POINTS.onTime + late * DISH_POINTS.late
      + splitOnTime * DISH_POINTS.splitOnTime + splitLate * DISH_POINTS.splitLate
      - missedCount * DISH_POINTS.missedWeek;
    return { ...person, onTime, late, splitOnTime, splitLate, missed: missedCount, points };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return scores.map((person) => ({
    ...person,
    rank: scores.findIndex((entry) => entry.points === person.points) + 1,
  }));
}

/**
 * A closed week (ending 8am the Monday after) where a roommate didn't complete at
 * least one dish check-in (solo, covering, swapped, Sunday, or split partner)
 * costs them 2 points. Weeks overlapping a house break are skipped.
 */
function missedWeeks(
  roommates: Pick<Roommate, "id" | "name">[],
  completions: ScoredCompletion[],
  now: Date,
) {
  const missed = new Map<string, number>();
  const openWeek = startOfWeek(houseDishDay(now));
  const roommateByName = new Map(roommates.map((r) => [r.name, r.id]));
  for (let week = DISH_SCORING_STARTS; week < openWeek; week = addDays(week, 7)) {
    if (breakForWeek(week)) continue;
    const sunday = addDays(week, 6);
    for (const person of DISH_ROTATION) {
      const roommateId = roommateByName.get(person.name);
      if (!roommateId) continue;
      const contributed = completions.some(
        (c) =>
          c.performed_on >= week &&
          c.performed_on <= sunday &&
          (c.roommate_id === roommateId || c.partner_id === roommateId) &&
          houseDishDay(new Date(c.created_at)) <= sunday,
      );
      if (!contributed) missed.set(person.name, (missed.get(person.name) ?? 0) + 1);
    }
  }
  return missed;
}

/** Resolves a Mon–Sat week's effective dish assignments after applying swaps in order. */
export function resolveWeekSchedule(
  weekStart: string,
  swaps: Pick<DishSwap, "day_a" | "day_b">[],
): Map<string, RotationPerson> {
  const assignments = new Map<string, RotationPerson>();
  for (let i = 0; i < 6; i++) {
    assignments.set(addDays(weekStart, i), DISH_ROTATION[i]);
  }
  for (const swap of swaps) {
    const personA = assignments.get(swap.day_a);
    const personB = assignments.get(swap.day_b);
    if (!personA || !personB) continue;
    assignments.set(swap.day_a, personB);
    assignments.set(swap.day_b, personA);
  }
  return assignments;
}

/** Returns who is effectively on duty for `date` after applying that week's swaps (null on Sunday). */
export function effectiveRoommate(
  date: string,
  swaps: Pick<DishSwap, "day_a" | "day_b">[],
): RotationPerson | null {
  const base = scheduledRoommate(date);
  if (!base) return null;
  return resolveWeekSchedule(startOfWeek(date), swaps).get(date) ?? base;
}

/** Calendar math uses UTC noon so DST and the viewer's timezone cannot shift a day. */
export function calendarDate(date: string) {
  return new Date(`${date}T12:00:00Z`);
}

function houseClock(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: HOUSE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return { date: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")) };
}

export function houseToday(now = new Date()) {
  return houseClock(now).date;
}

/** The dish shift still open right now: before 8am Toronto, that's yesterday's. */
export function houseDishDay(now = new Date()) {
  const { date, hour } = houseClock(now);
  return hour < DISH_DAY_ENDS_AT_HOUR ? addDays(date, -1) : date;
}

export function addDays(date: string, days: number) {
  const next = calendarDate(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function startOfWeek(date: string) {
  const day = calendarDate(date).getUTCDay();
  return addDays(date, -(day === 0 ? 6 : day - 1));
}

export function scheduledRoommate(date: string) {
  const day = calendarDate(date).getUTCDay();
  return day === 0 ? null : DISH_ROTATION[day - 1];
}

export function dishStatus(date: string, today: string, completed: boolean): DishStatus {
  if (completed) return "done";
  if (date > today) return "upcoming";
  return date === today ? "due" : "missed";
}

export function formatCalendarDate(date: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" }).format(calendarDate(date));
}

export function weekLabel(start: string) {
  const end = addDays(start, 6);
  const first = calendarDate(start);
  const last = calendarDate(end);
  if (first.getUTCFullYear() !== last.getUTCFullYear()) {
    return `${formatCalendarDate(start, { month: "short", day: "numeric", year: "numeric" })} – ${formatCalendarDate(end, { month: "short", day: "numeric", year: "numeric" })}`;
  }
  if (first.getUTCMonth() !== last.getUTCMonth()) {
    return `${formatCalendarDate(start, { month: "long", day: "numeric" })} – ${formatCalendarDate(end, { month: "long", day: "numeric", year: "numeric" })}`;
  }
  return `${formatCalendarDate(start, { month: "long", day: "numeric" })}–${last.getUTCDate()}, ${last.getUTCFullYear()}`;
}

