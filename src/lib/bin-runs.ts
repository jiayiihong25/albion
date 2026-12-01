import type { SupabaseClient } from "@supabase/supabase-js";
import type { BinRun, BinKind, GarbageDayCheckIn, Roommate } from "./types";
import { buildDishLeaderboard } from "./dish-calendar.ts";
import { scoreGarbageDayCheckIns } from "./garbage-day.ts";
import { savePhotoCheckIn } from "./photo-check-in.ts";

export const BIN_RUN_PHOTO_BUCKET = "bin-run-photos";
export const BIN_RUN_POINTS = 2;
export const BIN_RUN_COLUMNS = "id,bin,run_on,roommate_id,photo_path,created_at";

export const BINS: Record<BinKind, { label: string; icon: string; hint: string }> = {
  garbage: { label: "Garbage", icon: "🗑️", hint: "Kitchen garbage into the outside cart" },
  compost: { label: "Compost", icon: "🍌", hint: "Kitchen compost into the green bin" },
};

/**
 * The overall house score: dish points (3 on time, 1 late, 2 / 1 each for a split
 * day, −1 missed), plus 2 per bin run, plus Garbage Day points (4 solo, 2 each
 * when split), minus 1 per guilty snipe (`snipes` comes from dish_snipe_deductions(),
 * already capped at 2 a day).
 */
export function buildHouseLeaderboard(
  roommates: Pick<Roommate, "id" | "name">[],
  completions: Parameters<typeof buildDishLeaderboard>[1],
  runs: Pick<BinRun, "roommate_id">[],
  snipes: { roommate_id: string; counted: number }[] = [],
  now = new Date(),
  garbageDay: Pick<GarbageDayCheckIn, "collection_on" | "roommate_id">[] = [],
) {
  const garbageScores = scoreGarbageDayCheckIns(garbageDay);
  const scores = buildDishLeaderboard(roommates, completions, now).map((person) => {
    const roommate = roommates.find((r) => r.name === person.name);
    const binRuns = roommate ? runs.filter((run) => run.roommate_id === roommate.id).length : 0;
    const dishPoints = person.points;
    const binPoints = binRuns * BIN_RUN_POINTS;
    const garbage = roommate ? garbageScores.get(roommate.id) ?? { events: 0, points: 0 } : { events: 0, points: 0 };
    const guiltySnipes = roommate ? snipes.find((entry) => entry.roommate_id === roommate.id)?.counted ?? 0 : 0;
    return {
      ...person,
      dishPoints,
      binRuns,
      binPoints,
      garbageDayEvents: garbage.events,
      garbageDayPoints: garbage.points,
      guiltySnipes,
      points: dishPoints + binPoints + garbage.points - guiltySnipes,
    };
  }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  return scores.map((person) => ({
    ...person,
    rank: scores.findIndex((entry) => entry.points === person.points) + 1,
  }));
}

export async function saveBinRun(
  client: SupabaseClient,
  input: { file: File; bin: BinKind; day: string; roommateId: string },
  onStage?: (stage: "uploading" | "saving") => void,
) {
  return savePhotoCheckIn<BinRun>(client, {
    file: input.file, day: input.day, roommateId: input.roommateId,
    bucket: BIN_RUN_PHOTO_BUCKET, rpc: "submit_bin_run",
    args: (path) => ({ p_bin: input.bin, p_photo_path: path }),
    table: "bin_runs", columns: BIN_RUN_COLUMNS,
    duplicateMessage: `Someone already took the ${BINS[input.bin].label.toLowerCase()} out today. Refreshing…`,
  }, onStage);
}
