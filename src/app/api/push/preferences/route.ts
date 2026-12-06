import { NextResponse, type NextRequest } from "next/server";
import { getHouseAccess } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";
import { resolvePreferences, type ReminderPreferences } from "@/lib/reminders";

export async function PATCH(request: NextRequest) {
  const access = await getHouseAccess();
  if (!access.member) {
    return NextResponse.json({ error: "Sign in as a house member first." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const input = body as Partial<Record<keyof ReminderPreferences, unknown>> | null;
  if (!input || typeof input !== "object") {
    return NextResponse.json({ error: "Invalid preferences payload." }, { status: 400 });
  }

  const patch: Partial<ReminderPreferences> = {};
  for (const key of ["dishes", "garbage", "fridge", "snipes"] as const) {
    if (typeof input[key] === "boolean") {
      patch[key] = input[key];
    }
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No valid preference fields provided." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("reminder_preferences")
    .select("dishes,garbage,fridge,snipes")
    .eq("roommate_id", access.member.id)
    .maybeSingle();

  const next = resolvePreferences({ ...existing, ...patch });

  const { error } = await supabase
    .from("reminder_preferences")
    .upsert(
      {
        roommate_id: access.member.id,
        ...next,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "roommate_id" },
    );

  if (error) {
    return NextResponse.json({ error: "Could not save reminder preferences." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, preferences: next });
}
