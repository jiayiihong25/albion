import Link from "next/link";
import { requireHouseMember } from "@/lib/house-member";
import { createClient } from "@/lib/supabase/server";
import { breakForDay, effectiveRoommate, formatCalendarDate, houseDishDay, houseToday, startOfWeek } from "@/lib/dish-calendar";
import type { DishSwap } from "@/lib/types";
import { freshness } from "@/lib/expiry";
import { BIN_RUN_POINTS } from "@/lib/bin-runs";
import { ALBION_COLLECTION_SCHEDULE, currentGarbageEvent, GARBAGE_DAY_POINTS, streamSummary, upcomingGarbageEvents } from "@/lib/garbage-day";
import { HouseNav } from "@/components/house-nav";
import { HouseArt } from "@/components/house-art";
import { Avatar } from "./dishes/avatar";
import shell from "@/components/house-shell.module.css";
import styles from "./home.module.css";
import snipeStyles from "./snipes/snipes.module.css";
import { cleanupNight, type SnipeInbox } from "@/lib/dish-snipes";

async function fridgeStatus(today: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fridge_items").select("expires_at").is("consumed_at", null);
  if (error) return null;
  const states = data.map((item) => freshness(item.expires_at, today));
  return {
    total: data.length,
    expired: states.filter((state) => state === "expired").length,
    soon: states.filter((state) => state === "today" || state === "soon").length,
  };
}

async function binRunsToday(today: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("bin_runs").select("bin").eq("run_on", today);
  return error ? null : new Set(data.map((run) => run.bin as string));
}

async function garbageNightCount(collectionOn: string | null) {
  if (!collectionOn) return null;
  const supabase = await createClient();
  const { count, error } = await supabase.from("garbage_day_check_ins")
    .select("id", { count: "exact", head: true })
    .eq("collection_on", collectionOn);
  return error ? null : (count ?? 0);
}

/** Snipes waiting on you. Nothing before migration 0011. */
async function snipeInbox(): Promise<SnipeInbox> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("dish_snipe_inbox").maybeSingle<SnipeInbox>();
  return data ?? { to_clean: 0, to_vote: 0, clean_by: null };
}

/** Swaps for the current dish week. Empty before migration 0015. */
async function weekDishSwaps(weekStart: string): Promise<Pick<DishSwap, "day_a" | "day_b">[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("dish_swaps")
    .select("day_a,day_b")
    .eq("week_start", weekStart)
    .order("created_at")
    .order("id");
  return error ? [] : (data ?? []);
}

export default async function Home() {
  const member = await requireHouseMember("/");
  const today = houseToday();
  const dishDay = houseDishDay();
  const liveGarbageNight = currentGarbageEvent(ALBION_COLLECTION_SCHEDULE);
  const nextGarbageEvent = liveGarbageNight ?? upcomingGarbageEvents(ALBION_COLLECTION_SCHEDULE, new Date(), 1)[0] ?? null;
  const [fridge, binsOut, sniped, tonightHelpers, swaps] = await Promise.all([
    fridgeStatus(today),
    binRunsToday(today),
    snipeInbox(),
    garbageNightCount(liveGarbageNight?.collection_on ?? null),
    weekDishSwaps(startOfWeek(dishDay)),
  ]);
  const onDishes = effectiveRoommate(dishDay, swaps);
  const todayBreak = breakForDay(dishDay);
  const binsLine = liveGarbageNight
    ? {
      title: tonightHelpers ? `Garbage night · ${tonightHelpers} checked in` : "Garbage night tonight!",
      detail: `${streamSummary(liveGarbageNight)} · +${GARBAGE_DAY_POINTS.solo} solo / +${GARBAGE_DAY_POINTS.split} split`,
    }
    : !binsOut ? { title: "Log a bin run", detail: "" }
    : binsOut.size >= 2 ? {
      title: "Both bins out today ✓",
      detail: nextGarbageEvent
        ? `Next curb night: ${formatCalendarDate(nextGarbageEvent.put_out_on, { weekday: "short", month: "short", day: "numeric" })}`
        : "",
    }
    : binsOut.size === 1 ? { title: binsOut.has("garbage") ? "Garbage is out ✓" : "Compost is out ✓", detail: `${binsOut.has("garbage") ? "Compost" : "Garbage"} full? +${BIN_RUN_POINTS} points` }
    : {
      title: "Neither bin out yet",
      detail: nextGarbageEvent
        ? `Next curb night: ${formatCalendarDate(nextGarbageEvent.put_out_on, { weekday: "short", month: "short", day: "numeric" })}`
        : "",
    };
  const mood = !fridge || fridge.total === 0 ? "😶" : fridge.expired ? "🤢" : fridge.soon ? "😬" : "😊";
  const fridgeLine = !fridge ? { tone: "", title: "Fridge unavailable", detail: "" }
    : fridge.expired ? { tone: styles.statusRed, title: `${fridge.expired} expired${fridge.soon ? ` · ${fridge.soon} to use soon` : ""}`, detail: "" }
    : fridge.soon ? { tone: styles.statusAmber, title: `${fridge.soon} to use soon`, detail: "" }
    : { tone: "", title: fridge.total ? `${fridge.total} fresh item${fridge.total === 1 ? "" : "s"}` : "Fridge is empty", detail: "" };

  return (
    <main className={shell.page}>
      <div className={shell.shell}>
        <HouseNav member={member} section="home" />
        <header className={shell.header}>
          <div><p className={shell.eyebrow}>{formatCalendarDate(today, { weekday: "long", month: "long", day: "numeric" }).toUpperCase()}</p><h1>Hey, {member.name}<span>.</span></h1></div>
        </header>

        {sniped.to_clean > 0 && sniped.clean_by && <Link href="/snipes" className={snipeStyles.banner}><span aria-hidden="true">📸</span><span><strong>You got sniped{sniped.to_clean > 1 ? ` ${sniped.to_clean} times` : ""}</strong> · clean it up before {cleanupNight(sniped.clean_by)} dish check-in and it disappears</span><span>See it →</span></Link>}
        {sniped.to_vote > 0 && <Link href="/snipes" className={`${snipeStyles.banner} ${snipeStyles.bannerVote}`}><span aria-hidden="true">⚖️</span><span><strong>Snipe court needs you</strong> · {sniped.to_vote} {sniped.to_vote === 1 ? "snipe wasn’t" : "snipes weren’t"} cleaned up. Your vote is anonymous</span><span>Vote →</span></Link>}
        <div className={styles.cards}>
          <Link href="/dishes" className={styles.card}>
            <div className={styles.cardTop}>
              <div><h2>Dish duty<span>.</span></h2><p className={styles.cardCopy}>The weekly rotation. Check in with a photo of the clean sink.</p></div>
              <HouseArt name="dishes" size={104} className={styles.cardArt} />
            </div>
            <div className={styles.status}>
              <span className={styles.avatarRow}><Avatar name={todayBreak ? undefined : onDishes?.name} /></span>
              <span><strong>{todayBreak ? todayBreak.label : onDishes ? onDishes.name === member.name ? "You’re up today" : `${onDishes.name}’s on today` : "Shared Sunday"}</strong>{todayBreak ? <small>No points docked · washes still count</small> : !onDishes && <small>Anyone can take this one</small>}</span>
              <span className={styles.go} aria-hidden="true">→</span>
            </div>
          </Link>

          <Link href="/garbage" className={styles.card}>
            <div className={styles.cardTop}>
              <div><h2>Bins &amp; curb<span>.</span></h2><p className={styles.cardCopy}>38 Albion St pickup schedule (put out the night before) plus daily kitchen bin runs.</p></div>
              <span className={styles.binArt} aria-hidden="true">{liveGarbageNight ? "🚛" : "🗑️"}</span>
            </div>
            <div className={`${styles.status} ${liveGarbageNight ? styles.statusAmber : ""}`}>
              <span style={{ fontSize: 22 }} aria-hidden="true">{liveGarbageNight ? "🚛" : binsOut && binsOut.size >= 2 ? "✨" : "🍌"}</span>
              <span><strong>{binsLine.title}</strong>{binsLine.detail && <small>{binsLine.detail}</small>}</span>
              <span className={styles.go} aria-hidden="true">→</span>
            </div>
          </Link>

          <Link href="/fridge" className={styles.card}>
            <div className={styles.cardTop}>
              <div><h2>The fridge<span>.</span></h2><p className={styles.cardCopy}>Unpack a grocery run, see what’s about to turn, and tick off what you eat.</p></div>
              <span className={styles.miniFridge} aria-hidden="true">
                <span className={styles.miniFreezer} />
                <span className={styles.miniDoor}><span className={styles.miniDisplay}><span>{mood}</span><small>{fridge ? `${fridge.soon + fridge.expired} USE SOON` : "— —"}</small></span></span>
                <span className={styles.miniFeet}><i /><i /></span>
              </span>
            </div>
            <div className={`${styles.status} ${fridgeLine.tone}`}>
              <span style={{ fontSize: 22 }} aria-hidden="true">{mood}</span>
              <span><strong>{fridgeLine.title}</strong>{fridgeLine.detail && <small>{fridgeLine.detail}</small>}</span>
              <span className={styles.go} aria-hidden="true">→</span>
            </div>
          </Link>
        </div>

        <Link href="/reminders" className={styles.more} style={{ textDecoration: "none" }}>
          <span style={{ fontSize: 24 }} aria-hidden="true">🔔</span>
          <span>
            <strong>Phone reminders</strong>
            Get iPhone notifications on your dish nights, garbage nights, and expiring fridge items.
          </span>
          <span className={styles.go} aria-hidden="true">Set up →</span>
        </Link>

        <footer className={shell.footer}><span>House time · Toronto</span></footer>
      </div>
    </main>
  );
}
