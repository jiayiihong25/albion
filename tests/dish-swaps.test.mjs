import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

// Runs the real migrations in an isolated PostgreSQL; never touches the house database.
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
];
const names = ["Alex", "Anson", "Brandon", "Jiayi", "Kevin", "Vincent"];
const userId = (name) => `10000000-0000-0000-0000-${String(names.indexOf(name) + 1).padStart(12, "0")}`;
let people;
let openWeekMonday;
let today;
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
  // Re-running from the dashboard must be safe.
  await db.exec(await readFile(new URL("../supabase/migrations/0015_dish_swaps.sql", import.meta.url), "utf8"));
  people = Object.fromEntries((await db.query("select id, name from public.roommates")).rows.map((row) => [row.name, row.id]));
  for (const name of names) {
    await db.query("insert into auth.users(id) values ($1)", [userId(name)]);
    await db.query("update public.roommates set auth_user_id = $1 where id = $2", [userId(name), people[name]]);
  }
  const dates = (await db.query(`
    select
      (date_trunc('week', ((current_timestamp at time zone 'America/Toronto') - interval '8 hours')::date)::date)::text as monday,
      ((current_timestamp at time zone 'America/Toronto')::date)::text as today
  `)).rows[0];
  openWeekMonday = dates.monday;
  today = dates.today;
});

beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback; reset role"); });
after(async () => { await db.close(); });

function addDays(date, days) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

async function as(name) {
  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId(name)]);
}

async function uploadDish(name, day) {
  await as(name);
  const path = `${people[name]}/${day}/swap-test-${++uploadNumber}.jpg`;
  await db.query("insert into storage.objects(bucket_id,name,owner_id) values ('dish-photos',$1,$2)", [path, userId(name)]);
  return path;
}

async function denied(query, args, code) {
  await db.exec("savepoint expected_failure");
  await assert.rejects(db.query(query, args), (error) => error.code === code);
  await db.exec("rollback to savepoint expected_failure; release savepoint expected_failure");
}

test("house members can record and undo a same-week Mon–Sat day swap", async () => {
  await as("Alex");
  const mon = openWeekMonday;
  const thu = addDays(openWeekMonday, 3);
  // Passing dates in reverse order normalizes day_a < day_b.
  const swap = (await db.query("select * from public.swap_dish_days($1, $2)", [thu, mon])).rows[0];
  assert.equal(swap.week_start.toISOString().slice(0, 10), mon);
  assert.equal(swap.day_a.toISOString().slice(0, 10), mon);
  assert.equal(swap.day_b.toISOString().slice(0, 10), thu);
  assert.equal(swap.created_by, people.Alex);

  // Other house members can see and undo it.
  await as("Jiayi");
  assert.equal((await db.query("select * from public.dish_swaps where week_start = $1", [mon])).rows.length, 1);
  const undone = (await db.query("select public.undo_dish_swap($1) as ok", [swap.id])).rows[0].ok;
  assert.equal(undone, true);
  assert.equal((await db.query("select * from public.dish_swaps where week_start = $1", [mon])).rows.length, 0);
});

test("swaps reject Sundays, cross-week dates, same-day, and closed past weeks", async () => {
  await as("Alex");
  const mon = openWeekMonday;
  const tue = addDays(openWeekMonday, 1);
  const sun = addDays(openWeekMonday, 6);
  const nextMon = addDays(openWeekMonday, 7);
  const lastMon = addDays(openWeekMonday, -7);
  const lastTue = addDays(openWeekMonday, -6);

  await denied("select public.swap_dish_days($1, $2)", [mon, mon], "22023");
  await denied("select public.swap_dish_days($1, $2)", [mon, sun], "22023");
  await denied("select public.swap_dish_days($1, $2)", [mon, nextMon], "22023");
  await denied("select public.swap_dish_days($1, $2)", [lastMon, lastTue], "22023");
  // Future weeks are allowed.
  const futureSwap = (await db.query("select * from public.swap_dish_days($1, $2)", [nextMon, addDays(nextMon, 2)])).rows[0];
  assert.equal(futureSwap.week_start.toISOString().slice(0, 10), nextMon);
  // Sanity: valid same-week pair works.
  assert.ok((await db.query("select * from public.swap_dish_days($1, $2)", [mon, tue])).rows[0].id);
});

test("already-washed days cannot be swapped or have their swap undone", async () => {
  const mon = openWeekMonday;
  const thu = addDays(openWeekMonday, 3);
  await as("Alex");
  const swap = (await db.query("select * from public.swap_dish_days($1, $2)", [mon, thu])).rows[0];

  // Wash Monday (if today >= mon, which is always true for openWeekMonday).
  const dayToWash = today >= mon ? mon : today;
  const path = await uploadDish("Jiayi", dayToWash);
  await db.query("select public.submit_dish_check_in($1, $2)", [dayToWash, path]);

  if (dayToWash === mon) {
    await denied("select public.undo_dish_swap($1)", [swap.id], "22023");
    await denied("select public.swap_dish_days($1, $2)", [mon, addDays(mon, 1)], "22023");
  }
});

test("direct table writes and non-members are denied", async () => {
  const mon = openWeekMonday;
  const tue = addDays(openWeekMonday, 1);
  await as("Alex");
  await denied("insert into public.dish_swaps(week_start, day_a, day_b, created_by) values ($1, $1, $2, $3)", [mon, tue, people.Alex], "42501");

  await db.exec("reset role; set role anon");
  await denied("select * from public.dish_swaps", [], "42501");
  await denied("select public.swap_dish_days($1, $2)", [mon, tue], "42501");

  await db.exec("reset role; set role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", ["20000000-0000-0000-0000-000000000001"]);
  assert.equal((await db.query("select * from public.dish_swaps")).rows.length, 0);
  await denied("select public.swap_dish_days($1, $2)", [mon, tue], "42501");
});
