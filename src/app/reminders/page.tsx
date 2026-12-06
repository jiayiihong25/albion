import { requireHouseMember } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";
import { HouseNav } from "@/components/house-nav";
import { effectiveRoommate, formatCalendarDate, houseDishDay, startOfWeek } from "@/lib/dish-calendar";
import { ALBION_COLLECTION_SCHEDULE, currentGarbageEvent, streamSummary, upcomingGarbageEvents } from "@/lib/garbage-day";
import { resolvePreferences } from "@/lib/reminders";
import { RemindersClient } from "./reminders-client";
import shell from "@/components/house-shell.module.css";

export default async function RemindersPage() {
  const member = await requireHouseMember("/reminders");
  const supabase = await createClient();
  const dishDay = houseDishDay();
  const weekStart = startOfWeek(dishDay);

  const [subsRes, prefsRes, swapsRes, dishDoneRes] = await Promise.all([
    supabase
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("roommate_id", member.id),
    supabase
      .from("reminder_preferences")
      .select("dishes,garbage,fridge,snipes")
      .eq("roommate_id", member.id)
      .maybeSingle(),
    supabase
      .from("dish_swaps")
      .select("day_a,day_b")
      .eq("week_start", weekStart)
      .order("created_at")
      .order("id"),
    supabase
      .from("dish_completions")
      .select("performed_on")
      .eq("performed_on", dishDay)
      .maybeSingle(),
  ]);

  const onDishes = effectiveRoommate(dishDay, swapsRes.data ?? []);
  const dishDone = Boolean(dishDoneRes.data);
  const dishSummary = dishDone
    ? "Tonight’s dishes are already done ✓"
    : onDishes
      ? onDishes.name === member.name
        ? "You’re on dishes tonight"
        : `${onDishes.name} is on dishes tonight`
      : "Shared Sunday dishes tonight";
  const dishDetail = dishDone
    ? "No dish reminder will fire tonight."
    : onDishes
      ? `Only ${onDishes.name} gets pinged if the sink isn’t checked in by evening.`
      : "Anyone with dish reminders on gets a gentle evening ping if unclaimed.";

  const liveGarbage = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE);
  const nextGarbage = liveGarbage ?? upcomingGarbageEvents(ALBION_COLLECTION_SCHEDULE, new Date(), 1)[0] ?? null;
  const garbageSummary = liveGarbage
    ? "Garbage night is tonight!"
    : nextGarbage
      ? `Next curb night: ${formatCalendarDate(nextGarbage.put_out_on, { weekday: "short", month: "short", day: "numeric" })}`
      : "No upcoming curb nights scheduled";
  const garbageDetail = nextGarbage
    ? `${streamSummary(nextGarbage)} · goes out the night before`
    : "Check /garbage for the schedule.";

  return (
    <main className={shell.page}>
      <div className={shell.shell}>
        <HouseNav member={member} section="reminders" />
        <header className={shell.header}>
          <div>
            <p className={shell.eyebrow}>PHONE NOTIFICATIONS · IPHONE PWA</p>
            <h1>Reminders<span>.</span></h1>
            <p className={shell.subtitle}>
              Set up lock-screen alerts on your phone so nobody forgets dish duty or garbage night.
            </p>
          </div>
        </header>

        <RemindersClient
          memberName={member.name}
          vapidPublicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
          initialDeviceCount={subsRes.count ?? 0}
          initialPreferences={resolvePreferences(prefsRes.data)}
          upcoming={{ dishSummary, dishDetail, garbageSummary, garbageDetail }}
        />

        <footer className={shell.footer}>
          <span>House time · Toronto</span>
        </footer>
      </div>
    </main>
  );
}
