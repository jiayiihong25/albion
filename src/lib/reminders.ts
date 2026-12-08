import type { DishSwap, FridgeItem, GarbageCollectionDay, Roommate } from "./types";
import { breakForDay, effectiveRoommate, houseDishDay, houseToday } from "./dish-calendar.ts";
import { ALBION_COLLECTION_SCHEDULE, currentGarbageEvent, streamSummary } from "./garbage-day.ts";
import { freshness } from "./expiry.ts";

export type ReminderKind = "dishes" | "garbage" | "fridge" | "snipes";
export type ReminderSlot = "evening" | "morning";

export type ReminderPreferences = {
  dishes: boolean;
  garbage: boolean;
  fridge: boolean;
  snipes: boolean;
};

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  dishes: true,
  garbage: true,
  fridge: true,
  snipes: true,
};

export type PlannedReminder = {
  key: string;
  roommateId: string;
  kind: ReminderKind;
  title: string;
  body: string;
  url: string;
  tag: string;
};

export type PlanRemindersInput = {
  now?: Date;
  slot: ReminderSlot;
  roommates: Pick<Roommate, "id" | "name">[];
  swaps: Pick<DishSwap, "day_a" | "day_b">[];
  dishCompletedForDay: boolean;
  garbageSchedule?: readonly GarbageCollectionDay[];
  garbageCheckInCount: number;
  fridgeItems: Pick<FridgeItem, "name" | "expires_at" | "consumed_at">[];
  pendingSnipeTargets: { roommate_id: string; count: number }[];
  preferencesByRoommate?: Map<string, Partial<ReminderPreferences>>;
  alreadySentKeys?: Set<string>;
};

export function resolvePreferences(
  override?: Partial<ReminderPreferences> | null,
): ReminderPreferences {
  return {
    dishes: override?.dishes ?? DEFAULT_REMINDER_PREFERENCES.dishes,
    garbage: override?.garbage ?? DEFAULT_REMINDER_PREFERENCES.garbage,
    fridge: override?.fridge ?? DEFAULT_REMINDER_PREFERENCES.fridge,
    snipes: override?.snipes ?? DEFAULT_REMINDER_PREFERENCES.snipes,
  };
}

function summarizeFridgeNames(names: string[]) {
  if (names.length === 1) return `${names[0]} is about to turn — eat or toss it soon.`;
  if (names.length === 2) return `${names[0]} and ${names[1]} need attention.`;
  return `${names[0]}, ${names[1]}, and ${names.length - 2} more to use soon.`;
}

/**
 * Pure planner that computes which push reminders should go out for a given
 * cron slot ("evening" or "morning") in Toronto time, applying swaps, check-in
 * state, per-member preferences, and deduplication keys.
 */
export function planReminders(input: PlanRemindersInput): PlannedReminder[] {
  const now = input.now ?? new Date();
  const today = houseToday(now);
  const dishDay = houseDishDay(now);
  const schedule = input.garbageSchedule ?? ALBION_COLLECTION_SCHEDULE;
  const prefsFor = (roommateId: string) => resolvePreferences(input.preferencesByRoommate?.get(roommateId));
  const alreadySent = input.alreadySentKeys ?? new Set<string>();
  const planned: PlannedReminder[] = [];

  const pushIfNew = (reminder: PlannedReminder) => {
    if (!alreadySent.has(reminder.key)) planned.push(reminder);
  };

  // 1. Dish duty reminder (respecting same-week swaps; paused during house breaks)
  if (!input.dishCompletedForDay && !breakForDay(dishDay)) {
    const assigned = effectiveRoommate(dishDay, input.swaps);
    if (assigned) {
      const target = input.roommates.find((r) => r.name === assigned.name);
      if (target && prefsFor(target.id).dishes) {
        pushIfNew({
          key: `dishes:${input.slot}:${dishDay}:${target.id}`,
          roommateId: target.id,
          kind: "dishes",
          title: input.slot === "morning" ? "Last call for dishes ⏰" : "You’re on dishes tonight",
          body: input.slot === "morning"
            ? "Check in with a clean sink photo before 8am to keep +3 on-time points."
            : "Snap a clean sink photo before 8am for +3 points.",
          url: "/dishes",
          tag: `albion-dishes-${dishDay}`,
        });
      }
    } else if (input.slot === "evening") {
      // Shared Sunday: gentle ping to everyone who wants dish reminders
      for (const roommate of input.roommates) {
        if (!prefsFor(roommate.id).dishes) continue;
        pushIfNew({
          key: `dishes:evening:${dishDay}:${roommate.id}`,
          roommateId: roommate.id,
          kind: "dishes",
          title: "Shared Sunday dishes",
          body: "Nobody’s checked in yet — anyone can take tonight’s sink for +3 points.",
          url: "/dishes",
          tag: `albion-dishes-${dishDay}`,
        });
      }
    }
  }

  // 2. Garbage night reminder (38 Albion St Zone B1)
  const garbageEvent = currentGarbageEvent(schedule, now);
  if (garbageEvent && input.garbageCheckInCount === 0) {
    const streams = streamSummary(garbageEvent);
    for (const roommate of input.roommates) {
      if (!prefsFor(roommate.id).garbage) continue;
      pushIfNew({
        key: `garbage:${input.slot}:${garbageEvent.collection_on}:${roommate.id}`,
        roommateId: roommate.id,
        kind: "garbage",
        title: input.slot === "morning" ? "Bins go out this morning 🚛" : "Garbage night tonight 🚛",
        body: input.slot === "morning"
          ? `${streams} pickup is today — put bins at the curb by 7am.`
          : `Put out ${streams} tonight (+4 pts solo / +2 split).`,
        url: "/garbage",
        tag: `albion-garbage-${garbageEvent.collection_on}`,
      });
    }
  }

  // 3. Fridge expiring soon (evening digest)
  if (input.slot === "evening") {
    const priority = { expired: 0, today: 1, soon: 2 } as const;
    const urgent = input.fridgeItems
      .filter((item) => !item.consumed_at)
      .map((item) => ({ name: item.name, state: freshness(item.expires_at, today) }))
      .filter((item): item is { name: string; state: "expired" | "today" | "soon" } =>
        item.state === "expired" || item.state === "today" || item.state === "soon",
      )
      .sort((a, b) => priority[a.state] - priority[b.state] || a.name.localeCompare(b.name));

    if (urgent.length > 0) {
      const title = urgent.length === 1
        ? "Fridge check: 1 item to use soon"
        : `Fridge check: ${urgent.length} items to use soon`;
      const body = summarizeFridgeNames(urgent.map((u) => u.name));
      for (const roommate of input.roommates) {
        if (!prefsFor(roommate.id).fridge) continue;
        pushIfNew({
          key: `fridge:evening:${today}:${roommate.id}`,
          roommateId: roommate.id,
          kind: "fridge",
          title,
          body,
          url: "/fridge",
          tag: `albion-fridge-${today}`,
        });
      }
    }

    // 4. Pending dish snipes awaiting cleanup
    for (const entry of input.pendingSnipeTargets) {
      if (entry.count <= 0 || !prefsFor(entry.roommate_id).snipes) continue;
      pushIfNew({
        key: `snipes:evening:${dishDay}:${entry.roommate_id}`,
        roommateId: entry.roommate_id,
        kind: "snipes",
        title: entry.count === 1
          ? "You have a dish snipe to clean 📸"
          : `You have ${entry.count} dish snipes to clean 📸`,
        body: "Post a cleanup photo before tonight’s dish check-in to erase it.",
        url: "/snipes",
        tag: `albion-snipes-${dishDay}`,
      });
    }
  }

  return planned;
}
