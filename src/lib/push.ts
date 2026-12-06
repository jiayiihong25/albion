import * as webpush from "web-push";

export type StoredPushSubscription = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
};

export function isWebPushConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
      process.env.VAPID_PRIVATE_KEY,
  );
}

let vapidInitialized = false;

function ensureVapidConfigured() {
  if (vapidInitialized) return;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:albion@example.com";
  if (!publicKey || !privateKey) {
    throw new Error("Web Push VAPID keys are not configured.");
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidInitialized = true;
}

export type SendPushResult = {
  sent: number;
  failed: number;
  expiredEndpoints: string[];
};

/**
 * Sends a Web Push notification to one or more browser subscriptions.
 * Subscriptions that return HTTP 404 or 410 (uninstalled / revoked) are
 * returned in `expiredEndpoints` so callers can prune them from Supabase.
 */
export async function sendPushToSubscriptions(
  subscriptions: StoredPushSubscription[],
  payload: PushPayload,
): Promise<SendPushResult> {
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, expiredEndpoints: [] };
  }
  ensureVapidConfigured();

  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url ?? "/",
    tag: payload.tag,
    icon: payload.icon ?? "/icons/icon-192.png",
  });

  const results = await Promise.allSettled(
    subscriptions.map((sub) =>
      webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        serialized,
        { TTL: 60 * 60 * 6 },
      ),
    ),
  );

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      sent += 1;
      return;
    }
    failed += 1;
    const statusCode = (result.reason as { statusCode?: number } | null)?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      expiredEndpoints.push(subscriptions[index].endpoint);
    }
  });

  return { sent, failed, expiredEndpoints };
}
