"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { DISH_POINTS } from "@/lib/dish-calendar";
import { BIN_RUN_POINTS, buildHouseLeaderboard } from "@/lib/bin-runs";
import { GARBAGE_DAY_POINTS } from "@/lib/garbage-day";
import { loadHouseLeaderboard, signedPoints, type HouseLeaderboard as Scores } from "@/lib/leaderboard";
import styles from "./dishes.module.css";
import { Avatar } from "./avatar";
import { HouseArt } from "@/components/house-art";

export function HouseLeaderboard({ refreshKey }: { refreshKey: number }) {
  const supabase = useMemo(() => isSupabaseConfigured ? createClient() : null, []);
  const [scores, setScores] = useState<Scores | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let active = true;
    async function load() {
      try {
        const nextScores = await loadHouseLeaderboard(supabase!, { signal: controller.signal });
        if (active) { setScores(nextScores); setError(null); }
      } catch {
        if (active) setError("Scores couldn’t refresh. Try again in a moment.");
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [supabase, refreshKey, retry]);

  const rows = scores ?? buildHouseLeaderboard([], [], []);
  // Rank everyone, negatives included, once anyone has a score.
  const ranked = Boolean(scores?.some((person) => person.points !== 0));
  return (
    <aside className={styles.leaderboard} aria-labelledby="leaderboard-heading">
      <div className={styles.leaderboardHeading}>
        <h2 id="leaderboard-heading">
          <Link href="/leaderboard" className={styles.leaderboardTitleLink}>House score</Link>
          <HouseArt name="trophy" size={46} />
        </h2>
        <p>All-time · dishes, bins, garbage day and snipes</p>
      </div>
      <ol className={styles.leaderboardRows}>
        {rows.map((person) => (
          <li key={person.name} className={ranked && person.points > 0 && person.rank === 1 ? styles.firstPlace : undefined}>
            <span className={styles.rank} aria-label={ranked ? `Rank ${person.rank}` : undefined}>{ranked ? person.rank.toString().padStart(2, "0") : "—"}</span>
            <Avatar name={person.name} />
            <div className={styles.scorePerson}>
              <strong>{person.name}{person.guiltySnipes > 0 && <Link href={`/snipes?person=${person.name}`} className={styles.snipeChip} aria-label={`${person.name}, ${person.guiltySnipes} guilty ${person.guiltySnipes === 1 ? "snipe" : "snipes"}`}>📸 −{person.guiltySnipes}</Link>}</strong>
              <small>{scores ? `🍽️ ${signedPoints(person.dishPoints)} · 🗑️ ${person.binPoints}${person.garbageDayPoints ? ` · 🚛 ${person.garbageDayPoints}` : ""}${person.guiltySnipes ? ` · 📸 −${person.guiltySnipes}` : ""}${person.missed ? ` · ${person.missed} missed ${person.missed === 1 ? "wk" : "wks"}` : ""}` : "Waiting for scores"}</small>
            </div>
            <span className={`${styles.points}${scores && person.points < 0 ? ` ${styles.negativePoints}` : ""}`}><strong>{scores ? signedPoints(person.points) : "—"}</strong><small>PTS</small></span>
          </li>
        ))}
      </ol>
      <div className={styles.scoringKey}><span><strong>+{DISH_POINTS.onTime}</strong> Dishes on time</span><span><strong>+{DISH_POINTS.late}</strong> Dishes late</span><span><strong>+{DISH_POINTS.splitOnTime}</strong> Each, split on time</span><span><strong>+{DISH_POINTS.splitLate}</strong> Each, split late</span><span><strong>−{DISH_POINTS.missedWeek}</strong> Missed week</span><span><strong>+{BIN_RUN_POINTS}</strong> Bin run</span><span><strong>+{GARBAGE_DAY_POINTS.solo}</strong> Garbage day solo</span><span><strong>+{GARBAGE_DAY_POINTS.split}</strong> Garbage day split</span><span><strong>−1</strong> Guilty snipe</span></div>
      <p className={styles.scoringNote}>Dishes: check in by 8am Toronto time the next morning for full points; covering or swapping a shift earns the washer the points; skipping all dish check-ins for a week costs 2 points when the week closes (Monday 8am), paused for Winter Break (Dec 16–Jan 3) and Reading Week (Feb 15–21) while washes still earn points. Bins: take a full garbage or compost out with a photo, first each per day. Garbage day: put the curb bins out the night before collection (4 pts solo, 2 pts each when split). Snipes: a point off only if it isn’t cleaned up and the house votes guilty. Ties share a rank.</p>
      {!supabase ? <p className={styles.scoreError}>Connect the calendar to load scores.</p> : error ? <div className={styles.scoreError} role="status"><p>{scores ? "Showing the last loaded scores. " : ""}{error}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>Refresh scores</button></div> : null}
    </aside>
  );
}
