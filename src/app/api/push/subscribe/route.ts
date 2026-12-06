import { NextResponse, type NextRequest } from "next/server";
import { getHouseAccess } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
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

  const sub = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint.trim() : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh.trim() : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth.trim() : "";

  if (!endpoint.startsWith("https://") || !p256dh || !auth) {
    return NextResponse.json({ error: "Invalid push subscription payload." }, { status: 400 });
  }

  const supabase = await createClient();
  const userAgent = request.headers.get("user-agent") ?? null;
  const { error } = await supabase.rpc("upsert_push_subscription", {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: userAgent,
  });

  if (error) {
    return NextResponse.json({ error: "Could not save notification subscription." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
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

  const endpoint = typeof (body as { endpoint?: unknown } | null)?.endpoint === "string"
    ? (body as { endpoint: string }).endpoint.trim()
    : "";

  if (!endpoint) {
    return NextResponse.json({ error: "Missing subscription endpoint." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_push_subscription", {
    p_endpoint: endpoint,
  });

  if (error) {
    return NextResponse.json({ error: "Could not remove notification subscription." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
