import type { SupabaseClient } from "@supabase/supabase-js";
import { DISH_ROTATION } from "./dish-calendar.ts";
import { buildHouseLeaderboard } from "./bin-runs.ts";
import type { BinRun, DishCompletion, GarbageDayCheckIn } from "./types";
import type { SnipeDeduction } from "./dish-snipes";

export type HouseLeaderboard = ReturnType<typeof buildHouseLeaderboard>;
export type HouseLeaderboardRow = HouseLeaderboard[number];

export function signedPoints(points: number) {
  return points < 0 ? `−${-points}` : `${points}`;
}

export function dishBreakdownSummary(person: Pick<HouseLeaderboardRow, "onTime" | "late" | "splitOnTime" | "splitLate" | "missed">) {
  const parts: string[] = [];
  if (person.onTime) parts.push(`${person.onTime} on time`);
  if (person.splitOnTime) parts.push(`${person.splitOnTime} split`);
  if (person.late) parts.push(`${person.late} late`);
  if (person.splitLate) parts.push(`${person.splitLate} split late`);
  if (person.missed) parts.push(`${person.missed} missed ${person.missed === 1 ? "week" : "weeks"}`);
  return parts.length ? parts.join(" · ") : "No shifts yet";
}

// Page through all history: an all-time leaderboard must not stop at the API row limit.
async function loadAll<Row>(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  order: string,
  signal?: AbortSignal,
) {
  const rows: Row[] = [];
  let total = Infinity;
  while (rows.length < total) {
    let query = supabase
      .from(table)
      .select(columns, { count: "exact" })
      .order(order)
      .range(rows.length, rows.length + 499);
    if (signal) query = query.abortSignal(signal);
    const page = await query;
    if (page.error) return { rows, error: page.error };
    total = page.count ?? page.data.length;
    if (!page.data.length) break;
    rows.push(...(page.data as unknown as Row[]));
  }
  return { rows, error: null };
}

export async function loadHouseLeaderboard(
  supabase: SupabaseClient,
  options: { signal?: AbortSignal; now?: Date } = {},
): Promise<HouseLeaderboard> {
  const { signal, now = new Date() } = options;

  let peopleQuery = supabase
    .from("roommates")
    .select("id,name")
    .in("name", DISH_ROTATION.map((person) => person.name));
  if (signal) peopleQuery = peopleQuery.abortSignal(signal);
  const people = await peopleQuery;
  if (people.error) throw new Error(people.error.message);
  if (people.data.length !== DISH_ROTATION.length) {
    throw new Error("The house rotation needs to be connected first.");
  }

  let snipesQuery = supabase.rpc("dish_snipe_deductions");
  if (signal) snipesQuery = snipesQuery.abortSignal(signal);

  const [dishes, bins, snipes, garbageDay] = await Promise.all([
    loadAll<Pick<DishCompletion, "performed_on" | "roommate_id" | "created_at" | "partner_id">>(
      supabase,
      "dish_completions",
      "performed_on,roommate_id,created_at,partner_id",
      "performed_on",
      signal,
    ),
    loadAll<Pick<BinRun, "roommate_id">>(
      supabase,
      "bin_runs",
      "roommate_id,created_at",
      "created_at",
      signal,
    ),
    snipesQuery,
    loadAll<Pick<GarbageDayCheckIn, "collection_on" | "roommate_id">>(
      supabase,
      "garbage_day_check_ins",
      "collection_on,roommate_id,created_at",
      "created_at",
      signal,
    ),
  ]);

  if (dishes.error) throw new Error(dishes.error.message);
  // Before 0010_bin_runs.sql is applied, the house score is just dishes.
  if (bins.error && !["PGRST205", "42P01"].includes(bins.error.code)) {
    throw new Error(bins.error.message);
  }
  // Before 0011_dish_snipes.sql is applied, there are no snipes to count.
  if (snipes.error && snipes.error.code !== "PGRST202") {
    throw new Error(snipes.error.message);
  }
  // Before 0013_garbage_day.sql is applied, there are no garbage day check-ins to count.
  if (garbageDay.error && !["PGRST205", "42P01"].includes(garbageDay.error.code)) {
    throw new Error(garbageDay.error.message);
  }

  const guilty = (snipes.data ?? []) as SnipeDeduction[];
  return buildHouseLeaderboard(people.data, dishes.rows, bins.rows, guilty, now, garbageDay.rows);
}
