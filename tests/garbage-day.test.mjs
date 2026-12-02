import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

// Runs the real migrations in an isolated PostgreSQL; never touches the house database.
const require = createRequire(import.meta.url);
const { buildHouseLeaderboard } = require("../src/lib/bin-runs.ts");
const {
  ALBION_COLLECTION_SCHEDULE,
  currentGarbageEvent,
  garbageDayPointsForCount,
  scoreGarbageDayCheckIns,
  upcomingGarbageEvents,
} = require("../src/lib/garbage-day.ts");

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
];
const names = ["Alex", "Anson", "Brandon", "Jiayi", "Kevin", "Vincent"];
const userId = (name) => `10000000-0000-0000-0000-${String(names.indexOf(name) + 1).padStart(12, "0")}`;
let people;
let activeNight;
let tomorrowCollection;
let uploadNumber = 0;

before(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text unique, owner_id text, created_at timestamptz default now());
    create function storage.foldername(path text) returns text[] language sql immutable as $$
      select (string_to_array(path, '/'))[1:array_length(string_to_array(path, '/'), 1)-1];
    $$;
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage, public to anon, authenticated;
    grant select, insert, delete on storage.objects to authenticated;
  `);
  for (const filename of migrations) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${filename}`, import.meta.url), "utf8"));
  }
  // Re-running 0013 and 0014 must be safe for dashboard setup retries.
  await db.exec(await readFile(new URL("../supabase/migrations/0013_garbage_day.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/0014_garbage_day_backfill.sql", import.meta.url), "utf8"));
  people = Object.fromEntries((await db.query("select id, name from public.roommates")).rows.map((row) => [row.name, row.id]));
  for (const name of names) {
    await db.query("insert into auth.users(id) values ($1)", [userId(name)]);
    await db.query("update public.roommates set auth_user_id = $1 where id = $2", [userId(name), people[name]]);
  }
  const clock = (await db.query(`
    select
      (((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date)::text as night,
      ((((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date) + 1)::text as collection
  `)).rows[0];
  activeNight = clock.night;
  tomorrowCollection = clock.collection;
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback; reset role"); });
after(async () => { await db.close(); });

async function as(name) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId(name)]);
}
async function ensureTomorrowScheduled() {
  await db.exec("reset role");
  await db.query(
    "insert into public.garbage_collection_days(collection_on, has_garbage, has_yard_waste, holiday_shifted) values ($1, true, false, false) on conflict (collection_on) do nothing",
    [tomorrowCollection],
  );
}
async function upload(name = "Kevin", collectionOn = tomorrowCollection, bucket = "garbage-day-photos") {
  await as(name);
  const path = `${people[name]}/${collectionOn}/test-${++uploadNumber}.jpg`;
  await db.query("insert into storage.objects(bucket_id,name,owner_id) values ($1,$2,$3)", [bucket, path, userId(name)]);
  return path;
}
async function checkIn(name = "Kevin", collectionOn = tomorrowCollection) {
  const path = await upload(name, collectionOn);
  return (await db.query("select * from public.submit_garbage_day_check_in($1, $2)", [collectionOn, path])).rows[0];
}
async function denied(query, args, code) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(query, args), (error) => error.code === code);
  await db.exec("rollback to savepoint expected_failure; release savepoint expected_failure");
}

test("38 Albion St schedule opens the night before collection and stays open until 8am pickup morning", () => {
  // Dec 8, 2026 (Tuesday) is a Garbage + Recycling + Green Bin collection day.
  // Monday Dec 7 at 7:00 PM EST (UTC-5 -> 2026-12-08T00:00:00Z): open!
  const mondayEvening = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE, new Date("2026-12-08T00:00:00Z"));
  assert.equal(mondayEvening?.collection_on, "2026-12-08");
  assert.equal(mondayEvening?.put_out_on, "2026-12-07");
  assert.equal(mondayEvening?.has_garbage, true);

  // Tuesday Dec 8 at 7:30 AM EST (12:30Z): still open before 8am cutoff.
  const tuesdayEarly = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE, new Date("2026-12-08T12:30:00Z"));
  assert.equal(tuesdayEarly?.collection_on, "2026-12-08");

  // Tuesday Dec 8 at 8:05 AM EST (13:05Z): closed!
  const tuesdayAfter8 = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE, new Date("2026-12-08T13:05:00Z"));
  assert.equal(tuesdayAfter8, null);

  // Holiday shift: Christmas shifts Tue Dec 29 -> Wed Dec 30, so set-out night is Tue Dec 29.
  const dec29Night = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE, new Date("2026-12-30T01:00:00Z"));
  assert.equal(dec29Night?.collection_on, "2026-12-30");
  assert.equal(dec29Night?.put_out_on, "2026-12-29");
  assert.equal(dec29Night?.holiday_shifted, true);
  assert.equal(dec29Night?.has_garbage, false);

  // Upcoming list after Dec 1 morning starts with Dec 8.
  const next = upcomingGarbageEvents(ALBION_COLLECTION_SCHEDULE, new Date("2026-12-01T15:00:00Z"), 3);
  assert.deepEqual(next.map((e) => e.collection_on), ["2026-12-08", "2026-12-15", "2026-12-22"]);
});

test("scoring awards 4 points solo and 2 points each for any number of helpers (2, 3, 4+)", () => {
  assert.equal(garbageDayPointsForCount(0), 0);
  assert.equal(garbageDayPointsForCount(1), 4);
  assert.equal(garbageDayPointsForCount(2), 2);
  assert.equal(garbageDayPointsForCount(3), 2);
  assert.equal(garbageDayPointsForCount(6), 2);

  const checkIns = [
    // Solo event -> Kevin gets 4
    { collection_on: "2026-12-08", roommate_id: "kevin" },
    // 2-person split -> Alex and Brandon get 2 each
    { collection_on: "2026-12-15", roommate_id: "alex" },
    { collection_on: "2026-12-15", roommate_id: "brandon" },
    // 3-person split -> Alex, Jiayi, Vincent get 2 each
    { collection_on: "2026-12-22", roommate_id: "alex" },
    { collection_on: "2026-12-22", roommate_id: "jiayi" },
    { collection_on: "2026-12-22", roommate_id: "vincent" },
  ];
  const totals = scoreGarbageDayCheckIns(checkIns);
  assert.deepEqual(totals.get("kevin"), { events: 1, points: 4 });
  assert.deepEqual(totals.get("alex"), { events: 2, points: 4 });
  assert.deepEqual(totals.get("brandon"), { events: 1, points: 2 });
  assert.deepEqual(totals.get("jiayi"), { events: 1, points: 2 });
  assert.deepEqual(totals.get("vincent"), { events: 1, points: 2 });

  const roommates = names.map((name) => ({ id: name.toLowerCase(), name }));
  const board = buildHouseLeaderboard(roommates, [], [], [], new Date("2026-10-25T16:00:00Z"), checkIns);
  assert.deepEqual(
    board.map((p) => [p.name, p.garbageDayPoints, p.points, p.rank]),
    [
      ["Alex", 4, 4, 1],
      ["Kevin", 4, 4, 1],
      ["Brandon", 2, 2, 3],
      ["Jiayi", 2, 2, 3],
      ["Vincent", 2, 2, 3],
      ["Anson", 0, 0, 6],
    ],
  );
});

test("seeded garbage_collection_days matches the 38 Albion St schedule", async () => {
  await as("Alex");
  const rows = (await db.query("select collection_on::text, has_garbage, has_yard_waste, holiday_shifted from public.garbage_collection_days order by collection_on")).rows;
  assert.equal(rows.length, ALBION_COLLECTION_SCHEDULE.length);
  assert.deepEqual(rows, ALBION_COLLECTION_SCHEDULE);
});

test("multiple housemates can contribute to the same garbage night, once per person", async () => {
  await ensureTomorrowScheduled();
  const first = await checkIn("Kevin");
  const second = await checkIn("Alex");
  const third = await checkIn("Brandon");
  assert.equal(first.roommate_id, people.Kevin);
  assert.equal(second.roommate_id, people.Alex);
  assert.equal(third.roommate_id, people.Brandon);
  assert.equal(first.collection_on.toISOString().slice(0, 10), tomorrowCollection);

  // Same person cannot check in twice for the same collection night.
  const dupPhoto = await upload("Kevin");
  await denied("select public.submit_garbage_day_check_in($1, $2)", [tomorrowCollection, dupPhoto], "23505");
  // Rejected draft photo can still be cleaned up by the uploader.
  assert.equal((await db.query("delete from storage.objects where name=$1 returning id", [dupPhoto])).rows.length, 1);

  await as("Jiayi");
  assert.equal((await db.query("select * from public.garbage_day_check_ins where collection_on = $1", [tomorrowCollection])).rows.length, 3);
});

test("manual backfill records 2026-12-01 (Jiayi + Vincent) and 2026-11-24 (Jiayi + Kevin) without photos", async () => {
  await as("Jiayi");
  const rows = (await db.query(`
    select c.collection_on::text, r.name, c.photo_path
    from public.garbage_day_check_ins c
    join public.roommates r on r.id = c.roommate_id
    where c.collection_on in ('2026-12-01', '2026-11-24')
    order by c.collection_on, r.name
  `)).rows;
  assert.deepEqual(rows, [
    { collection_on: "2026-11-24", name: "Jiayi", photo_path: null },
    { collection_on: "2026-11-24", name: "Kevin", photo_path: null },
    { collection_on: "2026-12-01", name: "Jiayi", photo_path: null },
    { collection_on: "2026-12-01", name: "Vincent", photo_path: null },
  ]);

  const checkIns = (await db.query("select collection_on::text, roommate_id from public.garbage_day_check_ins")).rows;
  const totals = scoreGarbageDayCheckIns(checkIns);
  assert.deepEqual(totals.get(people.Jiayi), { events: 2, points: 4 });
  assert.deepEqual(totals.get(people.Vincent), { events: 1, points: 2 });
  assert.deepEqual(totals.get(people.Kevin), { events: 1, points: 2 });
});

test("check-ins are only accepted on the night before a scheduled collection day", async () => {
  await ensureTomorrowScheduled();
  // Unscheduled date
  const unscheduled = "2099-01-01";
  const p1 = await upload("Kevin", unscheduled);
  await denied("select public.submit_garbage_day_check_in($1, $2)", [unscheduled, p1], "22023");

  // Scheduled date that is not tomorrow (pick a different date from the seeded schedule)
  const wrongDay = ALBION_COLLECTION_SCHEDULE.find((d) => d.collection_on !== tomorrowCollection && d.collection_on !== activeNight).collection_on;
  const p2 = await upload("Kevin", wrongDay);
  await denied("select public.submit_garbage_day_check_in($1, $2)", [wrongDay, p2], "22023");
});

test("photos are required, private until recorded, and check-ins cannot be forged or deleted", async () => {
  await ensureTomorrowScheduled();
  await as("Kevin");
  await denied("select public.submit_garbage_day_check_in($1, null)", [tomorrowCollection], "42501");

  const wrongBucket = await upload("Kevin", tomorrowCollection, "bin-run-photos");
  await denied("select public.submit_garbage_day_check_in($1, $2)", [tomorrowCollection, wrongBucket], "42501");

  const draft = await upload("Kevin");
  await as("Alex");
  assert.equal((await db.query("select * from storage.objects where name=$1", [draft])).rows.length, 0);
  await denied("select public.submit_garbage_day_check_in($1, $2)", [tomorrowCollection, draft], "42501");

  await as("Kevin");
  const saved = (await db.query("select * from public.submit_garbage_day_check_in($1, $2)", [tomorrowCollection, draft])).rows[0];
  await as("Alex");
  assert.equal((await db.query("select * from storage.objects where name=$1", [draft])).rows.length, 1);

  // Direct mutations are blocked and recorded photos cannot be deleted.
  await denied("insert into public.garbage_day_check_ins(collection_on,roommate_id,photo_path) values ($1,$2,'x.jpg')", [tomorrowCollection, people.Alex], "42501");
  await denied("update public.garbage_day_check_ins set roommate_id=$1", [people.Alex], "42501");
  await denied("delete from public.garbage_day_check_ins", [], "42501");
  assert.equal((await db.query("delete from storage.objects where name=$1 returning id", [saved.photo_path])).rows.length, 0);

  // Anon and non-members see nothing.
  await db.exec("reset role; set role anon");
  await denied("select * from public.garbage_day_check_ins", [], "42501");
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", ["20000000-0000-0000-0000-000000000001"]);
  assert.equal((await db.query("select * from public.garbage_day_check_ins")).rows.length, 0);
});
