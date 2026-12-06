import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";
import { isWebPushConfigured, sendPushToSubscriptions, type StoredPushSubscription } from "@/lib/push";
import { houseDishDay, startOfWeek } from "@/lib/dish-calendar";
import { ALBION_COLLECTION_SCHEDULE, currentGarbageEvent } from "@/lib/garbage-day";
import { planReminders, type ReminderPreferences, type ReminderSlot } from "@/lib/reminders";

export const dynamic = "force-dynamic";

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const authHeader = request.headers.get("authorization");
  return authHeader === `Bearer ${secret}`;
}

function parseSlot(request: NextRequest): ReminderSlot {
  const param = request.nextUrl.searchParams.get("slot");
  if (param === "morning") return "morning";
  return "evening";
}

async function handleCron(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isWebPushConfigured() || !isAdminConfigured()) {
    return NextResponse.json(
      { error: "Server push or Supabase service role env vars are not configured." },
      { status: 503 },
    );
  }

  const now = new Date();
  const slot = parseSlot(request);
  const dishDay = houseDishDay(now);
  const weekStart = startOfWeek(dishDay);
  const garbageEvent = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE, now);
  const admin = createAdminClient();

  const [
    roommatesRes,
    subsRes,
    prefsRes,
    swapsRes,
    dishDoneRes,
    garbageCheckInsRes,
    fridgeRes,
    snipesRes,
    recentLogsRes,
  ] = await Promise.all([
    admin.from("roommates").select("id,name"),
    admin.from("push_subscriptions").select("roommate_id,endpoint,p256dh,auth"),
    admin.from("reminder_preferences").select("roommate_id,dishes,garbage,fridge,snipes"),
    admin.from("dish_swaps").select("day_a,day_b").eq("week_start", weekStart).order("created_at").order("id"),
    admin.from("dish_completions").select("performed_on").eq("performed_on", dishDay).maybeSingle(),
    garbageEvent
      ? admin
          .from("garbage_day_check_ins")
          .select("id", { count: "exact", head: true })
          .eq("collection_on", garbageEvent.collection_on)
      : Promise.resolve({ count: 0, error: null }),
    admin.from("fridge_items").select("name,expires_at,consumed_at").is("consumed_at", null),
    admin
      .from("dish_snipe_targets")
      .select("roommate_id,dish_snipes!inner(sniped_on,withdrawn_at)")
      .eq("status", "pending")
      .eq("dish_snipes.sniped_on", dishDay)
      .is("dish_snipes.withdrawn_at", null),
    admin
      .from("reminder_log")
      .select("reminder_key")
      .gte("sent_at", new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString()),
  ]);

  if (roommatesRes.error || subsRes.error) {
    return NextResponse.json({ error: "Failed to load house state for reminders." }, { status: 500 });
  }

  const subsByRoommate = new Map<string, StoredPushSubscription[]>();
  for (const row of subsRes.data ?? []) {
    const list = subsByRoommate.get(row.roommate_id) ?? [];
    list.push({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth });
    subsByRoommate.set(row.roommate_id, list);
  }

  if (subsByRoommate.size === 0) {
    return NextResponse.json({ ok: true, slot, planned: 0, sent: 0, note: "No subscribed devices." });
  }

  const preferencesByRoommate = new Map<string, Partial<ReminderPreferences>>();
  for (const row of prefsRes.data ?? []) {
    preferencesByRoommate.set(row.roommate_id, {
      dishes: row.dishes,
      garbage: row.garbage,
      fridge: row.fridge,
      snipes: row.snipes,
    });
  }

  const snipeCounts = new Map<string, number>();
  for (const row of snipesRes.data ?? []) {
    snipeCounts.set(row.roommate_id, (snipeCounts.get(row.roommate_id) ?? 0) + 1);
  }

  const alreadySentKeys = new Set<string>(
    (recentLogsRes.data ?? []).map((row) => row.reminder_key as string),
  );

  const planned = planReminders({
    now,
    slot,
    roommates: roommatesRes.data ?? [],
    swaps: swapsRes.data ?? [],
    dishCompletedForDay: Boolean(dishDoneRes.data),
    garbageCheckInCount: garbageCheckInsRes.count ?? 0,
    fridgeItems: fridgeRes.data ?? [],
    pendingSnipeTargets: [...snipeCounts.entries()].map(([roommate_id, count]) => ({ roommate_id, count })),
    preferencesByRoommate,
    alreadySentKeys,
  });

  let totalSent = 0;
  let totalFailed = 0;
  const expiredEndpoints = new Set<string>();
  const deliveredLogs: { reminder_key: string; roommate_id: string; kind: string }[] = [];

  for (const reminder of planned) {
    const subs = subsByRoommate.get(reminder.roommateId);
    if (!subs || subs.length === 0) continue;

    const result = await sendPushToSubscriptions(subs, {
      title: reminder.title,
      body: reminder.body,
      url: reminder.url,
      tag: reminder.tag,
    });

    totalSent += result.sent;
    totalFailed += result.failed;
    for (const ep of result.expiredEndpoints) expiredEndpoints.add(ep);

    if (result.sent > 0) {
      deliveredLogs.push({
        reminder_key: reminder.key,
        roommate_id: reminder.roommateId,
        kind: reminder.kind,
      });
    }
  }

  if (deliveredLogs.length > 0) {
    await admin.from("reminder_log").upsert(deliveredLogs, { onConflict: "reminder_key" });
  }

  if (expiredEndpoints.size > 0) {
    await admin.from("push_subscriptions").delete().in("endpoint", [...expiredEndpoints]);
  }

  return NextResponse.json({
    ok: true,
    slot,
    dishDay,
    planned: planned.length,
    deliveredReminders: deliveredLogs.length,
    sent: totalSent,
    failed: totalFailed,
    prunedSubscriptions: expiredEndpoints.size,
  });
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
