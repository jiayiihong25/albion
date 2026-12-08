import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { planReminders } from "../src/lib/reminders.ts";

// ── Unit tests for planReminders ─────────────────────────────────────────────

const ROOMMATES = [
  { id: "r-alex", name: "Alex" },
  { id: "r-anson", name: "Anson" },
  { id: "r-brandon", name: "Brandon" },
  { id: "r-jiayi", name: "Jiayi" },
  { id: "r-kevin", name: "Kevin" },
  { id: "r-vincent", name: "Vincent" },
];

test("evening dish reminder targets only the assigned roommate and respects swaps", () => {
  // Monday 2026-12-07 19:00 EST (2026-12-08T00:00:00Z): Alex is normally on Monday.
  const mondayEvening = new Date("2026-12-08T00:00:00Z");

  const base = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: false,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
  });
  assert.equal(base.length, 1);
  assert.equal(base[0].roommateId, "r-alex");
  assert.equal(base[0].kind, "dishes");
  assert.equal(base[0].url, "/dishes");

  // After Alex and Jiayi swap Mon <-> Thu, Jiayi gets the reminder instead.
  const swapped = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [{ day_a: "2026-12-07", day_b: "2026-12-10" }],
    dishCompletedForDay: false,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
  });
  assert.equal(swapped.length, 1);
  assert.equal(swapped[0].roommateId, "r-jiayi");

  // Once tonight's dishes are checked in, nobody gets pinged.
  const done = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: true,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
  });
  assert.equal(done.length, 0);
});

test("shared Sunday pings everyone with dish reminders enabled on evening only", () => {
  // Sunday 2026-12-06 19:00 EST (2026-12-07T00:00:00Z)
  const sundayEvening = new Date("2026-12-07T00:00:00Z");
  const prefs = new Map([["r-kevin", { dishes: false }]]);

  const planned = planReminders({
    now: sundayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: false,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
    preferencesByRoommate: prefs,
  });

  assert.equal(planned.length, 5);
  assert.ok(planned.every((r) => r.roommateId !== "r-kevin"));
  assert.match(planned[0].title, /Sunday/);
});

test("garbage night pings everyone when nobody has checked in yet, and stays quiet once logged", () => {
  // Monday 2026-12-07 19:00 EST is the night before 2026-12-08 (Garbage + Recycling + Green Bin)
  const mondayEvening = new Date("2026-12-08T00:00:00Z");
  const schedule = [{ collection_on: "2026-12-08", has_garbage: true, has_yard_waste: false, holiday_shifted: false }];
  const prefs = new Map([["r-anson", { garbage: false }]]);

  const planned = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: true,
    garbageSchedule: schedule,
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
    preferencesByRoommate: prefs,
  });

  assert.equal(planned.length, 5);
  assert.ok(planned.every((r) => r.kind === "garbage" && r.url === "/garbage"));
  assert.match(planned[0].body, /Garbage · Recycling · Green Bin/);

  // Once someone checks in, no garbage reminder goes out.
  const checkedIn = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: true,
    garbageSchedule: schedule,
    garbageCheckInCount: 1,
    fridgeItems: [],
    pendingSnipeTargets: [],
  });
  assert.equal(checkedIn.length, 0);
});

test("fridge expiry, pending snipes, morning last-call, and deduplication keys work", () => {
  const mondayEvening = new Date("2026-12-08T00:00:00Z"); // 2026-12-07 Toronto

  const planned = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES.slice(0, 2),
    swaps: [],
    dishCompletedForDay: true,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [
      { name: "Milk", expires_at: "2026-12-07", consumed_at: null },
      { name: "Spinach", expires_at: "2026-12-09", consumed_at: null },
      { name: "Cheese", expires_at: "2026-12-20", consumed_at: null },
      { name: "Old Yogurt", expires_at: "2026-12-01", consumed_at: "2026-12-02T00:00:00Z" },
    ],
    pendingSnipeTargets: [{ roommate_id: "r-anson", count: 2 }],
  });

  const fridgeReminders = planned.filter((r) => r.kind === "fridge");
  const snipeReminders = planned.filter((r) => r.kind === "snipes");
  assert.equal(fridgeReminders.length, 2);
  assert.equal(fridgeReminders[0].title, "Fridge check: 2 items to use soon");
  assert.equal(snipeReminders.length, 1);
  assert.equal(snipeReminders[0].roommateId, "r-anson");
  assert.match(snipeReminders[0].title, /2 dish snipes/);

  // Deduplication skips keys already present in reminder_log
  const deduped = planReminders({
    now: mondayEvening,
    slot: "evening",
    roommates: ROOMMATES.slice(0, 2),
    swaps: [],
    dishCompletedForDay: true,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [{ name: "Milk", expires_at: "2026-12-07", consumed_at: null }],
    pendingSnipeTargets: [{ roommate_id: "r-anson", count: 1 }],
    alreadySentKeys: new Set(planned.map((r) => r.key)),
  });
  assert.equal(deduped.length, 0);

  // Morning last-call (Tue 7:00am EST = 2026-12-08T12:00:00Z) still targets Monday's dish washer (Alex)
  const tuesdayMorning = new Date("2026-12-08T12:00:00Z");
  const morning = planReminders({
    now: tuesdayMorning,
    slot: "morning",
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: false,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [{ name: "Milk", expires_at: "2026-12-08", consumed_at: null }],
    pendingSnipeTargets: [{ roommate_id: "r-anson", count: 1 }],
  });
  assert.equal(morning.length, 1);
  assert.equal(morning[0].roommateId, "r-alex");
  assert.match(morning[0].title, /Last call/);
});

test("dish duty reminders pause during Winter Break (Dec 16–Jan 3) and Reading Week (Feb 15–21)", () => {
  const baseInput = {
    roommates: ROOMMATES,
    swaps: [],
    dishCompletedForDay: false,
    garbageSchedule: [],
    garbageCheckInCount: 0,
    fridgeItems: [],
    pendingSnipeTargets: [],
  };

  // Tue Dec 15 19:00 EST (2026-12-16T00:00:00Z): still a normal day -> Anson gets pinged.
  const dec15Evening = planReminders({ ...baseInput, now: new Date("2026-12-16T00:00:00Z"), slot: "evening" });
  assert.equal(dec15Evening.length, 1);
  assert.equal(dec15Evening[0].roommateId, "r-anson");

  // Wed Dec 16 19:00 EST (2026-12-17T00:00:00Z): first day of Winter Break -> no dish reminder.
  assert.equal(planReminders({ ...baseInput, now: new Date("2026-12-17T00:00:00Z"), slot: "evening" }).length, 0);
  // Thu Dec 17 7:00am EST (2026-12-17T12:00:00Z): morning last-call for Dec 16 -> paused.
  assert.equal(planReminders({ ...baseInput, now: new Date("2026-12-17T12:00:00Z"), slot: "morning" }).length, 0);
  // Sun Jan 3 19:00 EST (2027-01-04T00:00:00Z): last day of Winter Break (shared Sunday) -> paused.
  assert.equal(planReminders({ ...baseInput, now: new Date("2027-01-04T00:00:00Z"), slot: "evening" }).length, 0);

  // Mon Jan 4 19:00 EST (2027-01-05T00:00:00Z): back from break -> Alex gets pinged.
  const jan4Evening = planReminders({ ...baseInput, now: new Date("2027-01-05T00:00:00Z"), slot: "evening" });
  assert.equal(jan4Evening.length, 1);
  assert.equal(jan4Evening[0].roommateId, "r-alex");

  // Mon Feb 15 19:00 EST (2027-02-16T00:00:00Z): Reading Week -> paused.
  assert.equal(planReminders({ ...baseInput, now: new Date("2027-02-16T00:00:00Z"), slot: "evening" }).length, 0);
  // Mon Feb 22 19:00 EST (2027-02-23T00:00:00Z): back from Reading Week -> Alex gets pinged.
  const feb22Evening = planReminders({ ...baseInput, now: new Date("2027-02-23T00:00:00Z"), slot: "evening" });
  assert.equal(feb22Evening.length, 1);
  assert.equal(feb22Evening[0].roommateId, "r-alex");
});

// ── Migration & RLS tests in PGlite ──────────────────────────────────────────

const db = new PGlite();
const migrations = [
  "0001_init.sql",
  "0002_dish_calendar.sql",
  "0003_house_auth.sql",
  "0004_dish_reviews.sql",
  "0005_direct_dish_check_ins.sql",
  "0006_virtual_fridge.sql",
  "0007_house_join.sql",
  "0008_dish_shares.sql",
  "0009_dish_day_8am.sql",
  "0010_bin_runs.sql",
  "0011_dish_snipes.sql",
  "0012_dish_collabs.sql",
  "0013_garbage_day.sql",
  "0014_garbage_day_backfill.sql",
  "0015_dish_swaps.sql",
  "0016_push_reminders.sql",
];
const names = ["Alex", "Anson", "Brandon", "Jiayi", "Kevin", "Vincent"];
const userId = (name) => `10000000-0000-0000-0000-${String(names.indexOf(name) + 1).padStart(12, "0")}`;
let people;

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text unique,
      owner uuid, owner_id text, created_at timestamptz not null default now());
    create function storage.foldername(path text) returns text[] language sql immutable as $$
      select (string_to_array(path, '/'))[1:array_length(string_to_array(path, '/'), 1)-1];
    $$;
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage, public to anon, authenticated;
    grant select, insert, delete on storage.objects to authenticated;
    create publication supabase_realtime;
  `);
  for (const filename of migrations) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${filename}`, import.meta.url), "utf8"));
  }
  // Safe to re-run from the Supabase SQL editor.
  await db.exec(await readFile(new URL("../supabase/migrations/0016_push_reminders.sql", import.meta.url), "utf8"));
  people = Object.fromEntries((await db.query("select id, name from public.roommates")).rows.map((row) => [row.name, row.id]));
  for (const name of names) {
    await db.query("insert into auth.users(id) values ($1)", [userId(name)]);
    await db.query("update public.roommates set auth_user_id = $1 where id = $2", [userId(name), people[name]]);
  }
});

beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback; reset role"); });
after(async () => { await db.close(); });

async function as(name) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId(name)]);
}

async function denied(query, args, code) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(query, args), (error) => error.code === code);
  await db.exec("rollback to savepoint expected_failure; release savepoint expected_failure");
}

test("members can subscribe, update preferences, and cannot access other members' subscriptions or reminder_log", async () => {
  await as("Alex");
  const endpoint = "https://web.push.apple.com/QABCD123456";
  const sub = (await db.query(
    "select * from public.upsert_push_subscription($1, $2, $3, $4)",
    [endpoint, "p256dh-key", "auth-secret", "Mozilla/5.0 iPhone"],
  )).rows[0];
  assert.equal(sub.roommate_id, people.Alex);
  assert.equal(sub.endpoint, endpoint);

  // Default preferences row is created automatically
  const prefs = (await db.query("select * from public.reminder_preferences")).rows;
  assert.equal(prefs.length, 1);
  assert.equal(prefs[0].dishes, true);

  // Alex can update own preferences
  await db.query("update public.reminder_preferences set fridge = false where roommate_id = $1", [people.Alex]);
  const updated = (await db.query("select fridge from public.reminder_preferences where roommate_id = $1", [people.Alex])).rows[0];
  assert.equal(updated.fridge, false);

  // Non-HTTPS endpoints are rejected
  await denied(
    "select * from public.upsert_push_subscription($1, $2, $3)",
    ["http://insecure.example/push", "p256dh", "auth"],
    "22023",
  );

  // Jiayi cannot see Alex's subscription or preferences, and cannot delete Alex's endpoint
  await as("Jiayi");
  assert.equal((await db.query("select * from public.push_subscriptions")).rows.length, 0);
  assert.equal((await db.query("select * from public.reminder_preferences")).rows.length, 0);
  const deletedByOther = (await db.query("select public.delete_push_subscription($1) as ok", [endpoint])).rows[0].ok;
  assert.equal(deletedByOther, false);

  // Authenticated members cannot read reminder_log
  await denied("select * from public.reminder_log", [], "42501");

  // Alex can delete their own subscription
  await as("Alex");
  const deletedByOwner = (await db.query("select public.delete_push_subscription($1) as ok", [endpoint])).rows[0].ok;
  assert.equal(deletedByOwner, true);
  assert.equal((await db.query("select * from public.push_subscriptions")).rows.length, 0);
});
