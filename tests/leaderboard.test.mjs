import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { DISH_ROTATION } = require("../src/lib/dish-calendar.ts");
const { dishBreakdownSummary, loadHouseLeaderboard, signedPoints } = require("../src/lib/leaderboard.ts");

function makeFakeSupabase({
  roommates = DISH_ROTATION.map((p, index) => ({ id: `r-${index + 1}`, name: p.name })),
  dishes = [],
  bins = [],
  garbageDay = [],
  snipes = [],
  missingTables = new Set(),
  missingRpc = false,
} = {}) {
  const tables = {
    dish_completions: dishes,
    bin_runs: bins,
    garbage_day_check_ins: garbageDay,
  };
  return {
    from(table) {
      if (table === "roommates") {
        const result = { data: roommates, error: null };
        const builder = {
          select() { return builder; },
          in() { return builder; },
          abortSignal() { return builder; },
          then(resolve) { resolve(result); },
        };
        return builder;
      }
      let fromIndex = 0;
      let toIndex = 499;
      const builder = {
        select() { return builder; },
        order() { return builder; },
        range(start, end) {
          fromIndex = start;
          toIndex = end;
          return builder;
        },
        abortSignal() { return builder; },
        then(resolve) {
          if (missingTables.has(table)) {
            resolve({ data: null, count: null, error: { code: "PGRST205", message: `Missing ${table}` } });
            return;
          }
          const rows = tables[table] ?? [];
          resolve({
            data: rows.slice(fromIndex, toIndex + 1),
            count: rows.length,
            error: null,
          });
        },
      };
      return builder;
    },
    rpc(name) {
      const result = missingRpc
        ? { data: null, error: { code: "PGRST202", message: `Missing ${name}` } }
        : { data: snipes, error: null };
      const builder = {
        abortSignal() { return builder; },
        then(resolve) { resolve(result); },
      };
      return builder;
    },
  };
}

test("signedPoints uses typographic minus for negatives", () => {
  assert.equal(signedPoints(12), "12");
  assert.equal(signedPoints(0), "0");
  assert.equal(signedPoints(-3), "−3");
});

test("dishBreakdownSummary formats active dish counts cleanly", () => {
  assert.equal(
    dishBreakdownSummary({ onTime: 0, late: 0, splitOnTime: 0, splitLate: 0, missed: 0 }),
    "No shifts yet",
  );
  assert.equal(
    dishBreakdownSummary({ onTime: 4, late: 1, splitOnTime: 2, splitLate: 0, missed: 1 }),
    "4 on time · 2 split · 1 late · 1 missed week",
  );
  assert.equal(
    dishBreakdownSummary({ onTime: 0, late: 0, splitOnTime: 0, splitLate: 0, missed: 2 }),
    "2 missed weeks",
  );
});

test("loadHouseLeaderboard aggregates paginated dishes, bins, garbage day, and snipes", async () => {
  const alexId = "r-1";
  const ansonId = "r-2";
  // 505 bin runs verifies pagination beyond the 500-row page window.
  const manyBins = Array.from({ length: 505 }, () => ({ roommate_id: alexId }));
  const supabase = makeFakeSupabase({
    dishes: [
      { performed_on: "2026-10-19", roommate_id: alexId, created_at: "2026-10-19T23:00:00Z", partner_id: null },
      { performed_on: "2026-10-20", roommate_id: ansonId, created_at: "2026-10-20T23:00:00Z", partner_id: null },
    ],
    bins: manyBins,
    garbageDay: [
      { collection_on: "2026-10-20", roommate_id: ansonId },
    ],
    snipes: [
      { roommate_id: alexId, counted: 1 },
    ],
  });

  const board = await loadHouseLeaderboard(supabase, { now: new Date("2026-10-21T15:00:00Z") });
  const alex = board.find((entry) => entry.name === "Alex");
  const anson = board.find((entry) => entry.name === "Anson");

  assert.equal(alex.rank, 1);
  assert.equal(alex.binRuns, 505);
  assert.equal(alex.binPoints, 1010);
  assert.equal(alex.dishPoints, 3);
  assert.equal(alex.guiltySnipes, 1);
  assert.equal(alex.points, 1012);

  assert.equal(anson.rank, 2);
  assert.equal(anson.dishPoints, 3);
  assert.equal(anson.garbageDayEvents, 1);
  assert.equal(anson.garbageDayPoints, 4);
  assert.equal(anson.points, 7);
});

test("loadHouseLeaderboard tolerates unmigrated optional tables and RPCs", async () => {
  const supabase = makeFakeSupabase({
    dishes: [
      { performed_on: "2026-10-19", roommate_id: "r-1", created_at: "2026-10-19T23:00:00Z", partner_id: null },
    ],
    missingTables: new Set(["bin_runs", "garbage_day_check_ins"]),
    missingRpc: true,
  });

  const board = await loadHouseLeaderboard(supabase, { now: new Date("2026-10-20T15:00:00Z") });
  assert.equal(board[0].name, "Alex");
  assert.equal(board[0].points, 3);
  assert.equal(board[0].binRuns, 0);
  assert.equal(board[0].garbageDayEvents, 0);
  assert.equal(board[0].guiltySnipes, 0);
});
