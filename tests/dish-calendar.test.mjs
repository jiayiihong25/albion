import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { addDays, breakForDay, breakForWeek, buildDishLeaderboard, DISH_ROTATION, dishStatus, effectiveRoommate, houseDishDay, houseToday, resolveWeekSchedule, scheduledRoommate, startOfWeek, weekLabel } = require("../src/lib/dish-calendar.ts");

test("the alphabetical rotation runs Monday–Saturday, with a shared Sunday", () => {
  const names = ["Alex", "Anson", "Brandon", "Jiayi", "Kevin", "Vincent"];
  assert.deepEqual(DISH_ROTATION.map((person) => person.name), names);
  names.forEach((name, index) => assert.equal(scheduledRoommate(addDays("2026-10-19", index)).name, name));
  assert.equal(scheduledRoommate("2026-10-25"), null);
  assert.equal(scheduledRoommate("2026-10-26").name, "Alex");
});

test("week navigation anchors on Monday and crosses month/year boundaries", () => {
  assert.equal(startOfWeek("2026-10-19"), "2026-10-19");
  assert.equal(startOfWeek("2026-10-25"), "2026-10-19");
  assert.equal(startOfWeek("2027-01-01"), "2026-12-28");
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(addDays("2027-01-04", -7), "2026-12-28");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

test("calendar arithmetic does not skip or repeat days around daylight saving", () => {
  assert.equal(addDays("2026-03-07", 1), "2026-03-08");
  assert.equal(addDays("2026-03-08", 1), "2026-03-09");
  assert.equal(addDays("2026-10-31", 1), "2026-11-01");
  assert.equal(addDays("2026-11-01", 1), "2026-11-02");
});

test("today follows Toronto midnight, including its changing UTC offset", () => {
  assert.equal(houseToday(new Date("2026-10-19T03:59:59Z")), "2026-10-18");
  assert.equal(houseToday(new Date("2026-10-19T04:00:00Z")), "2026-10-19");
  assert.equal(houseToday(new Date("2026-11-02T04:59:59Z")), "2026-11-01");
  assert.equal(houseToday(new Date("2026-11-02T05:00:00Z")), "2026-11-02");
});

test("the dish day rolls over at 8am Toronto, not midnight, across daylight saving", () => {
  assert.equal(houseDishDay(new Date("2026-10-20T11:59:59Z")), "2026-10-19");
  assert.equal(houseDishDay(new Date("2026-10-20T12:00:00Z")), "2026-10-20");
  assert.equal(houseDishDay(new Date("2026-10-20T04:30:00Z")), "2026-10-19");
  // Clocks fall back at 2am on Nov 1, so 8am EST is 13:00 UTC.
  assert.equal(houseDishDay(new Date("2026-11-01T12:59:59Z")), "2026-10-31");
  assert.equal(houseDishDay(new Date("2026-11-01T13:00:00Z")), "2026-11-01");
  assert.equal(houseDishDay(new Date("2026-03-08T11:59:59Z")), "2026-03-07");
  assert.equal(houseDishDay(new Date("2026-03-08T12:00:00Z")), "2026-03-08");
});

test("unfinished past/today days are red states, future days grey, completions green", () => {
  assert.equal(dishStatus("2026-10-18", "2026-10-19", false), "missed");
  assert.equal(dishStatus("2026-10-19", "2026-10-19", false), "due");
  assert.equal(dishStatus("2026-10-20", "2026-10-19", false), "upcoming");
  assert.equal(dishStatus("2026-10-18", "2026-10-19", true), "done");
  assert.equal(dishStatus("2026-10-19", "2026-10-19", true), "done");
});

test("week headings identify the full range across months and years", () => {
  assert.equal(weekLabel("2026-10-19"), "October 19–25, 2026");
  assert.equal(weekLabel("2026-10-26"), "October 26 – November 1, 2026");
  assert.match(weekLabel("2026-12-28"), /Dec 28, 2026.*Jan 3, 2027/);
});

test("the leaderboard awards 3 until 8am Toronto the next morning and 1 after", () => {
  const people = DISH_ROTATION.map((person) => ({ id: person.name.toLowerCase(), name: person.name }));
  const entries = [
    { performed_on: "2026-10-19", roommate_id: "alex", created_at: "2026-10-20T11:59:59Z" },
    { performed_on: "2026-10-18", roommate_id: "anson", created_at: "2026-10-19T12:00:00Z" },
    { performed_on: "2026-10-17", roommate_id: "kevin", created_at: "2026-10-18T05:13:00Z" },
    { performed_on: "2026-10-16", roommate_id: "kevin", created_at: "2026-10-18T16:00:00Z" },
    { performed_on: "2026-10-31", roommate_id: "vincent", created_at: "2026-11-01T12:59:59Z" },
    { performed_on: "2026-10-22", roommate_id: "jiayi", created_at: "2026-10-22T11:00:00Z" },
  ];
  const scores = buildDishLeaderboard(people, entries, new Date("2026-10-25T16:00:00Z"));
  assert.equal(scores.find((person) => person.name === "Kevin").points, 4);
  assert.equal(scores.find((person) => person.name === "Kevin").onTime, 1);
  assert.equal(scores.find((person) => person.name === "Kevin").late, 1);
  assert.equal(scores.find((person) => person.name === "Alex").points, 3);
  assert.equal(scores.find((person) => person.name === "Anson").points, 1);
  assert.equal(scores.find((person) => person.name === "Vincent").points, 3);
  // An early-morning check-in for the same calendar day is on time, not lost.
  assert.equal(scores.find((person) => person.name === "Jiayi").points, 3);
  assert.equal(scores.find((person) => person.name === "Brandon").points, 0);
});

test("skipping all dish check-ins in a closed week costs 2 points; doing any wash that week clears it", () => {
  const people = DISH_ROTATION.map((person) => ({ id: person.name.toLowerCase(), name: person.name }));
  const entries = [
    // Kevin covers Alex's Monday, so Kevin did his part, but Alex did 0 washes all week -> Alex is docked -2.
    { performed_on: "2026-10-19", roommate_id: "kevin", created_at: "2026-10-19T23:00:00Z" },
    // Anson checks in late but before Monday 8am -> +1 late and week is cleared.
    { performed_on: "2026-10-20", roommate_id: "anson", created_at: "2026-10-26T11:59:59Z" },
    // Jiayi checks in after the week closed (Monday 8am) -> +1 late, still docked -2 (net -1).
    { performed_on: "2026-10-22", roommate_id: "jiayi", created_at: "2026-10-26T12:00:00Z" },
    // Vincent washes Sunday (not his usual Saturday) -> +3 on time and week is cleared.
    { performed_on: "2026-10-25", roommate_id: "vincent", created_at: "2026-10-25T23:00:00Z" },
  ];
  const before = buildDishLeaderboard(people, entries, new Date("2026-10-26T11:59:59Z"));
  assert.ok(before.every((person) => person.missed === 0));
  const after = buildDishLeaderboard(people, entries, new Date("2026-10-26T12:00:00Z"));
  const find = (name) => after.find((person) => person.name === name);
  assert.equal(find("Alex").missed, 1);
  assert.equal(find("Alex").points, -2);
  assert.equal(find("Brandon").missed, 1);
  assert.equal(find("Brandon").points, -2);
  assert.equal(find("Jiayi").missed, 1);
  assert.equal(find("Jiayi").points, -1);
  assert.equal(find("Anson").missed, 0);
  assert.equal(find("Anson").points, 1);
  assert.equal(find("Kevin").missed, 0);
  assert.equal(find("Kevin").points, 3);
  assert.equal(find("Vincent").missed, 0);
  assert.equal(find("Vincent").points, 3);
});

test("missed weeks before scoring started never count", () => {
  const people = DISH_ROTATION.map((person) => ({ id: person.name.toLowerCase(), name: person.name }));
  // Only the first scored week (Oct 19–25) has closed, so each person is docked once (-2), not for earlier weeks.
  const scores = buildDishLeaderboard(people, [], new Date("2026-10-26T12:00:00Z"));
  assert.ok(scores.every((person) => person.missed === 1 && person.points === -2));
  assert.ok(buildDishLeaderboard([], [], new Date("2026-11-30T12:00:00Z")).every((person) => person.points === 0));
});

test("equal scores share a rank and sort alphabetically; covering credits the washer", () => {
  const people = [{ id: "a", name: "Alex" }, { id: "b", name: "Anson" }];
  const scores = buildDishLeaderboard(people, [
    { performed_on: "2026-10-20", roommate_id: "a", created_at: "2026-10-20T16:00:00Z" },
    { performed_on: "2026-10-19", roommate_id: "b", created_at: "2026-10-19T16:00:00Z" },
  ], new Date("2026-10-25T16:00:00Z"));
  assert.deepEqual(scores.slice(0, 2).map((person) => [person.name, person.points, person.rank]), [
    ["Alex", 3, 1], ["Anson", 3, 1],
  ]);
  assert.equal(scores.find((person) => person.name === "Brandon").points, 0);
});

test("a split day gives both washers 2 on time or 1 late, and clears the week for both", () => {
  const people = DISH_ROTATION.map((person) => ({ id: person.name.toLowerCase(), name: person.name }));
  const entries = [
    // Alex and Brandon split Monday on time.
    { performed_on: "2026-10-19", roommate_id: "alex", partner_id: "brandon", created_at: "2026-10-19T23:00:00Z" },
    // Anson and Jiayi split Tuesday after the 8am cutoff.
    { performed_on: "2026-10-20", roommate_id: "anson", partner_id: "jiayi", created_at: "2026-10-21T13:00:00Z" },
    // Solo check-ins, with and without an explicit null partner, score as before.
    { performed_on: "2026-10-23", roommate_id: "kevin", partner_id: null, created_at: "2026-10-23T23:00:00Z" },
    { performed_on: "2026-10-24", roommate_id: "vincent", created_at: "2026-10-25T13:00:00Z" },
  ];
  const scores = buildDishLeaderboard(people, entries, new Date("2026-10-25T16:00:00Z"));
  const points = Object.fromEntries(scores.map((person) => [person.name, person.points]));
  assert.deepEqual(points, { Alex: 2, Brandon: 2, Anson: 1, Jiayi: 1, Kevin: 3, Vincent: 1 });
  const alex = scores.find((person) => person.name === "Alex");
  assert.equal(alex.splitOnTime, 1);
  assert.equal(alex.onTime, 0);
  // Both washer and partner contributed that week, so nobody is docked when the week closes.
  const later = buildDishLeaderboard(people, entries, new Date("2026-10-26T13:00:00Z"));
  assert.ok(later.every((person) => person.missed === 0));
});

test("resolveWeekSchedule and effectiveRoommate apply day swaps in order and leave Sunday shared", () => {
  const week = "2026-10-19"; // Mon=Alex, Tue=Anson, Wed=Brandon, Thu=Jiayi, Fri=Kevin, Sat=Vincent
  const swaps = [
    { day_a: "2026-10-19", day_b: "2026-10-22" }, // Alex <-> Jiayi
    { day_a: "2026-10-22", day_b: "2026-10-23" }, // Alex (now on Thu) <-> Kevin (Fri)
  ];
  const schedule = resolveWeekSchedule(week, swaps);
  assert.equal(schedule.get("2026-10-19").name, "Jiayi");
  assert.equal(schedule.get("2026-10-20").name, "Anson");
  assert.equal(schedule.get("2026-10-22").name, "Kevin");
  assert.equal(schedule.get("2026-10-23").name, "Alex");
  assert.equal(effectiveRoommate("2026-10-19", swaps).name, "Jiayi");
  assert.equal(effectiveRoommate("2026-10-25", swaps), null);
});

test("breakForDay and breakForWeek cover Winter Break (Dec 16–Jan 3) and Reading Week (Feb 15–21)", () => {
  assert.equal(breakForDay("2026-12-15"), null);
  assert.equal(breakForDay("2026-12-16")?.label, "Winter Break");
  assert.equal(breakForDay("2027-01-03")?.label, "Winter Break");
  assert.equal(breakForDay("2027-01-04"), null);
  assert.equal(breakForDay("2027-02-14"), null);
  assert.equal(breakForDay("2027-02-15")?.label, "Reading Week");
  assert.equal(breakForDay("2027-02-21")?.label, "Reading Week");
  assert.equal(breakForDay("2027-02-22"), null);

  // Week-level overlap exempts the partial week Dec 14–20 as well as Dec 21–27, Dec 28–Jan 3, and Feb 15–21.
  assert.equal(breakForWeek("2026-12-07"), null);
  assert.equal(breakForWeek("2026-12-14")?.label, "Winter Break");
  assert.equal(breakForWeek("2026-12-21")?.label, "Winter Break");
  assert.equal(breakForWeek("2026-12-28")?.label, "Winter Break");
  assert.equal(breakForWeek("2027-01-04"), null);
  assert.equal(breakForWeek("2027-02-08"), null);
  assert.equal(breakForWeek("2027-02-15")?.label, "Reading Week");
  assert.equal(breakForWeek("2027-02-22"), null);
});

test("no one is docked during Winter Break or Reading Week, while washes during break still earn points", () => {
  const people = DISH_ROTATION.map((person) => ({ id: person.name.toLowerCase(), name: person.name }));
  // Closed weeks from Oct 19 through Dec 13 = 8 normal weeks (Oct 19, Oct 26, Nov 2, Nov 9, Nov 16, Nov 23, Nov 30, Dec 7).
  const beforeBreak = buildDishLeaderboard(people, [], new Date("2026-12-14T13:00:00Z"));
  assert.ok(beforeBreak.every((person) => person.missed === 8));

  // After all three Winter Break weeks close (Mon Jan 4 8am EST = 13:00Z), missed count is STILL 8.
  const afterWinterBreak = buildDishLeaderboard(people, [], new Date("2027-01-04T13:00:00Z"));
  assert.ok(afterWinterBreak.every((person) => person.missed === 8));

  // Washes completed during Winter Break still earn full points.
  const withBreakWash = buildDishLeaderboard(
    people,
    [
      { performed_on: "2026-12-23", roommate_id: "alex", created_at: "2026-12-23T23:00:00Z" },
      { performed_on: "2027-02-17", roommate_id: "anson", partner_id: "brandon", created_at: "2027-02-17T23:00:00Z" },
    ],
    new Date("2027-02-22T13:00:00Z"),
  );
  // Normal closed weeks Oct 19..Feb 21: 8 (before winter) + 6 (Jan 4, 11, 18, 25, Feb 1, 8) = 14.
  // Winter Break (3 weeks) and Reading Week (1 week) are all skipped.
  const find = (name) => withBreakWash.find((person) => person.name === name);
  assert.equal(find("Alex").missed, 14);
  assert.equal(find("Alex").onTime, 1);
  assert.equal(find("Alex").points, 3 - 14 * 2);
  assert.equal(find("Anson").missed, 14);
  assert.equal(find("Anson").splitOnTime, 1);
  assert.equal(find("Anson").points, 2 - 14 * 2);
  assert.equal(find("Brandon").missed, 14);
  assert.equal(find("Brandon").points, 2 - 14 * 2);
  assert.equal(find("Kevin").missed, 14);
  assert.equal(find("Kevin").points, -14 * 2);
});
