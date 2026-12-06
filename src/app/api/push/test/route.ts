import { NextResponse } from "next/server";
import { getHouseAccess } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";
import { isWebPushConfigured, sendPushToSubscriptions } from "@/lib/push";

export async function POST() {
  const access = await getHouseAccess();
  if (!access.member) {
    return NextResponse.json({ error: "Sign in as a house member first." }, { status: 401 });
  }

  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Push notifications aren’t configured on this server yet (missing VAPID keys)." },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const { data: subs, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint,p256dh,auth")
    .eq("roommate_id", access.member.id);

  if (error) {
    return NextResponse.json({ error: "Could not load your devices." }, { status: 500 });
  }

  if (!subs || subs.length === 0) {
    return NextResponse.json({ error: "Turn on notifications on this device first." }, { status: 400 });
  }

  const result = await sendPushToSubscriptions(subs, {
    title: "Albion reminders are on 🔔",
    body: `Hey ${access.member.name}! You’ll get phone pings for dish duty, garbage night, and house alerts.`,
    url: "/reminders",
    tag: "albion-test",
  });

  if (result.expiredEndpoints.length > 0) {
    await Promise.all(
      result.expiredEndpoints.map((endpoint) =>
        supabase.rpc("delete_push_subscription", { p_endpoint: endpoint }),
      ),
    );
  }

  if (result.sent === 0) {
    return NextResponse.json(
      { error: "Notification failed to deliver. Try turning notifications off and back on." },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, sent: result.sent, pruned: result.expiredEndpoints.length });
}
