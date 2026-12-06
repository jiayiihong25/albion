"use client";

import { useEffect, useState } from "react";
import type { ReminderKind, ReminderPreferences } from "@/lib/reminders";
import styles from "./reminders.module.css";

type Props = {
  memberName: string;
  vapidPublicKey: string;
  initialDeviceCount: number;
  initialPreferences: ReminderPreferences;
  upcoming: {
    dishSummary: string;
    dishDetail: string;
    garbageSummary: string;
    garbageDetail: string;
  };
};

type DeviceState = "checking" | "ios-browser" | "unsupported" | "denied" | "unsubscribed" | "subscribed";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectIos() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function detectStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const PREF_ITEMS: { key: ReminderKind; label: string; description: string }[] = [
  {
    key: "dishes",
    label: "Dish duty",
    description: "Evening ping when it’s your shift (follows swaps) and Sunday if nobody’s checked in yet.",
  },
  {
    key: "garbage",
    label: "Garbage night",
    description: "Night-before curb reminder for 38 Albion St (Zone B1) if bins aren’t logged yet.",
  },
  {
    key: "fridge",
    label: "Fridge expiring soon",
    description: "Daily heads-up when items in the fridge are about to turn.",
  },
  {
    key: "snipes",
    label: "Dish snipes",
    description: "Reminder when you have a pending snipe to clean up before tonight’s check-in.",
  },
];

export function RemindersClient({
  memberName,
  vapidPublicKey,
  initialDeviceCount,
  initialPreferences,
  upcoming,
}: Props) {
  const [deviceState, setDeviceState] = useState<DeviceState>("checking");
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [deviceCount, setDeviceCount] = useState(initialDeviceCount);
  const [preferences, setPreferences] = useState<ReminderPreferences>(initialPreferences);
  const [busy, setBusy] = useState<"subscribing" | "unsubscribing" | "testing" | null>(null);
  const [savingPref, setSavingPref] = useState<ReminderKind | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    let active = true;

    async function inspect() {
      const isIos = detectIos();
      const isStandalone = detectStandalone();

      if (isIos && !isStandalone) {
        if (active) setDeviceState("ios-browser");
        return;
      }

      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        if (active) setDeviceState("unsupported");
        return;
      }

      if (Notification.permission === "denied") {
        if (active) setDeviceState("denied");
        return;
      }

      try {
        const registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        const existing = await registration.pushManager.getSubscription();
        if (!active) return;
        setSubscription(existing);
        setDeviceState(existing ? "subscribed" : "unsubscribed");
      } catch {
        if (active) setDeviceState("unsupported");
      }
    }

    void inspect();
    return () => {
      active = false;
    };
  }, []);

  async function enableNotifications() {
    if (!vapidPublicKey) {
      setFeedback({ text: "Server push keys aren’t set up yet. Add VAPID keys in Vercel env vars.", error: true });
      return;
    }

    setBusy("subscribing");
    setFeedback(null);

    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setDeviceState(permission === "denied" ? "denied" : "unsubscribed");
        setFeedback({
          text: permission === "denied"
            ? "Notifications were blocked. Enable them in iPhone Settings → Notifications → Albion."
            : "Permission dismissed. Tap again whenever you’re ready.",
          error: permission === "denied",
        });
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      const sub = existing ?? (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      }));

      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Could not save subscription.");
      }

      setSubscription(sub);
      setDeviceState("subscribed");
      setDeviceCount((count) => Math.max(1, existing ? count : count + 1));
      setFeedback({ text: `Notifications are on for this device, ${memberName}! Try sending a test ping.` });
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : "Could not turn on notifications.",
        error: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function disableNotifications() {
    setBusy("unsubscribing");
    setFeedback(null);

    try {
      const endpoint = subscription?.endpoint;
      if (subscription) {
        await subscription.unsubscribe();
      }
      if (endpoint) {
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
      }
      setSubscription(null);
      setDeviceState("unsubscribed");
      setDeviceCount((count) => Math.max(0, count - 1));
      setFeedback({ text: "Turned off notifications on this device." });
    } catch {
      setFeedback({ text: "Could not turn off notifications. Try again.", error: true });
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy("testing");
    setFeedback(null);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const data = (await res.json().catch(() => null)) as { error?: string; sent?: number } | null;
      if (!res.ok) {
        throw new Error(data?.error || "Could not send test notification.");
      }
      setFeedback({ text: "Test notification sent! Check your lock screen or notification banner." });
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : "Could not send test notification.",
        error: true,
      });
    } finally {
      setBusy(null);
    }
  }

  async function togglePreference(key: ReminderKind) {
    const previous = preferences;
    const nextValue = !preferences[key];
    setPreferences({ ...preferences, [key]: nextValue });
    setSavingPref(key);
    setFeedback(null);

    try {
      const res = await fetch("/api/push/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: nextValue }),
      });
      if (!res.ok) {
        throw new Error("Could not save preference.");
      }
    } catch {
      setPreferences(previous);
      setFeedback({ text: "Couldn’t save your reminder settings. Try again.", error: true });
    } finally {
      setSavingPref(null);
    }
  }

  return (
    <div className={styles.grid}>
      <section className={styles.card}>
        <div>
          <h2>Phone notifications<span>.</span></h2>
          <p className={styles.copy}>
            Get iPhone lock-screen reminders for your dish nights, garbage nights, and house alerts — no App Store needed.
          </p>
        </div>

        {deviceState === "subscribed" ? (
          <span className={styles.statusPill}>
            <span className={styles.dot} aria-hidden="true" />
            On for this device{deviceCount > 1 ? ` · ${deviceCount} devices total` : ""}
          </span>
        ) : deviceState === "ios-browser" ? (
          <span className={`${styles.statusPill} ${styles.statusPillWarn}`}>
            <span className={`${styles.dot} ${styles.dotWarn}`} aria-hidden="true" />
            Add to Home Screen required on iPhone
          </span>
        ) : deviceState === "denied" ? (
          <span className={`${styles.statusPill} ${styles.statusPillWarn}`}>
            <span className={`${styles.dot} ${styles.dotWarn}`} aria-hidden="true" />
            Blocked in device settings
          </span>
        ) : (
          <span className={`${styles.statusPill} ${styles.statusPillOff}`}>
            <span className={`${styles.dot} ${styles.dotOff}`} aria-hidden="true" />
            {deviceState === "checking" ? "Checking device…" : "Off on this device"}
          </span>
        )}

        {deviceState === "ios-browser" && (
          <div className={styles.iosGuide}>
            <h3>One-time iPhone setup (10 seconds)</h3>
            <ol className={styles.steps}>
              <li>
                <span className={styles.stepNum}>1</span>
                <span>Tap the <strong>Share</strong> button at the bottom of Safari (the square with an up arrow).</span>
              </li>
              <li>
                <span className={styles.stepNum}>2</span>
                <span>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</span>
              </li>
              <li>
                <span className={styles.stepNum}>3</span>
                <span>Open <strong>Albion</strong> from your Home Screen icon, come back here, and tap <strong>Turn on notifications</strong>.</span>
              </li>
            </ol>
          </div>
        )}

        {deviceState === "denied" && (
          <p className={styles.copy}>
            Notifications are currently blocked for Albion. On iPhone, open <strong>Settings → Notifications → Albion</strong> and enable <strong>Allow Notifications</strong>, then reload the app.
          </p>
        )}

        {deviceState === "unsupported" && (
          <p className={styles.copy}>
            This browser doesn’t support Web Push notifications. Open Albion in Safari on iPhone (iOS 16.4+) and add it to your Home Screen, or use Chrome/Edge/Safari on desktop.
          </p>
        )}

        {(deviceState === "unsubscribed" || deviceState === "subscribed") && (
          <div className={styles.actions}>
            {deviceState === "unsubscribed" ? (
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={busy !== null}
                onClick={() => void enableNotifications()}
              >
                {busy === "subscribing" ? "Turning on…" : "Turn on notifications"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={busy !== null}
                  onClick={() => void sendTest()}
                >
                  {busy === "testing" ? "Sending…" : "Send test notification"}
                </button>
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={busy !== null}
                  onClick={() => void disableNotifications()}
                >
                  {busy === "unsubscribing" ? "Turning off…" : "Turn off on this device"}
                </button>
              </>
            )}
          </div>
        )}

        {feedback && (
          <p
            role={feedback.error ? "alert" : "status"}
            className={feedback.error ? `${styles.feedback} ${styles.feedbackError}` : styles.feedback}
          >
            {feedback.text}
          </p>
        )}

        <div className={styles.prefList}>
          {PREF_ITEMS.map((item) => {
            const on = preferences[item.key];
            return (
              <div key={item.key} className={styles.prefRow}>
                <div className={styles.prefText}>
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`${item.label} reminders`}
                  disabled={savingPref === item.key}
                  className={on ? `${styles.switch} ${styles.switchOn}` : styles.switch}
                  onClick={() => void togglePreference(item.key)}
                >
                  <span className={styles.switchThumb} />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <aside className={styles.card}>
        <div>
          <h2>Schedule<span>.</span></h2>
          <p className={styles.copy}>
            Reminders go out in the evening (Toronto time) — and automatically stay quiet if the task is already checked in.
          </p>
        </div>

        <div className={styles.upcomingList}>
          <div className={styles.upcomingItem}>
            <span className={styles.upcomingIcon} aria-hidden="true">🍽️</span>
            <div className={styles.upcomingText}>
              <strong>{upcoming.dishSummary}</strong>
              <small>{upcoming.dishDetail}</small>
            </div>
          </div>

          <div className={styles.upcomingItem}>
            <span className={styles.upcomingIcon} aria-hidden="true">🚛</span>
            <div className={styles.upcomingText}>
              <strong>{upcoming.garbageSummary}</strong>
              <small>{upcoming.garbageDetail}</small>
            </div>
          </div>
        </div>

        <p className={styles.metaNote}>
          Daily evening check runs automatically around 7–8pm Toronto time via Vercel Cron. Swaps on the dish calendar are picked up automatically.
        </p>
      </aside>
    </div>
  );
}
