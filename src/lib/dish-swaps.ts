import type { SupabaseClient } from "@supabase/supabase-js";
import type { DishSwap } from "./types";

export const DISH_SWAP_COLUMNS = "id,week_start,day_a,day_b,created_by,created_at";

type SwapResult =
  | { ok: true; swap: DishSwap }
  | { ok: false; message: string; missingMigration?: boolean };

type UndoResult =
  | { ok: true }
  | { ok: false; message: string };

function swapErrorMessage(error: { code?: string; message?: string } | null | undefined, fallback: string) {
  if (error?.code === "22023" && error.message) {
    return error.message.endsWith(".") ? error.message : `${error.message}.`;
  }
  if (error?.code === "42501") {
    return "You need to be signed in as a house member to swap days.";
  }
  return fallback;
}

export async function swapDishDays(
  client: SupabaseClient,
  dayA: string,
  dayB: string,
): Promise<SwapResult> {
  const { data, error } = await client
    .rpc("swap_dish_days", { p_day_a: dayA, p_day_b: dayB })
    .abortSignal(AbortSignal.timeout(15_000));

  if (error) {
    if (error.code === "PGRST202") {
      return {
        ok: false,
        missingMigration: true,
        message: "Run supabase/migrations/0015_dish_swaps.sql in Supabase to enable day swaps.",
      };
    }
    return { ok: false, message: swapErrorMessage(error, "We couldn’t save that swap. Try again.") };
  }

  return { ok: true, swap: data as DishSwap };
}

export async function undoDishSwap(
  client: SupabaseClient,
  swapId: string,
): Promise<UndoResult> {
  const { error } = await client
    .rpc("undo_dish_swap", { p_swap_id: swapId })
    .abortSignal(AbortSignal.timeout(15_000));

  if (error) {
    return { ok: false, message: swapErrorMessage(error, "We couldn’t undo that swap. Try again.") };
  }

  return { ok: true };
}
