"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { DISH_POINTS } from "@/lib/dish-calendar";
import { BIN_RUN_POINTS, buildHouseLeaderboard } from "@/lib/bin-runs";
import { GARBAGE_DAY_POINTS } from "@/lib/garbage-day";
import {
  dishBreakdownSummary,
  loadHouseLeaderboard,
  signedPoints,
  type HouseLeaderboard,
} from "@/lib/leaderboard";
import type { Roommate } from "@/lib/types";
import { Avatar } from "@/app/dishes/avatar";
import { HouseArt } from "@/components/house-art";
import styles from "./leaderboard.module.css";

function countLabel(count: number, singular: string, plural: string) {
  if (!count) return "None";
  return `${count} ${count === 1 ? singular : plural}`;
}

export function LeaderboardBoard({
  member,
  initialScores,
  initialError,
}: {
  member: Roommate;
  initialScores: HouseLeaderboard | null;
  initialError: string | null;
}) {
  const supabase = useMemo(() => (isSupabaseConfigured ? createClient() : null), []);
  const [scores, setScores] = useState<HouseLeaderboard | null>(initialScores);
  const [error, setError] = useState<string | null>(initialError);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase || refreshing) return;
    setRefreshing(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const next = await loadHouseLeaderboard(supabase, { signal: controller.signal });
      setScores(next);
      setError(null);
    } catch {
      setError("Scores couldn’t refresh. Try again in a moment.");
    } finally {
      window.clearTimeout(timeout);
      setRefreshing(false);
    }
  }, [supabase, refreshing]);

  const rows = scores ?? buildHouseLeaderboard([], [], []);
  const ranked = Boolean(scores?.some((person) => person.points !== 0));
  const maxPositivePoints = Math.max(0, ...rows.map((person) => person.points));

  return (
    <div className={styles.stack}>
      <section className={styles.board} aria-labelledby="standings-heading">
        <div className={styles.boardTop}>
          <div className={styles.boardTitle}>
            <HouseArt name="trophy" size={38} />
            <h2 id="standings-heading">Standings</h2>
          </div>
          {supabase && (
            <button
              type="button"
              className={styles.refreshButton}
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          )}
        </div>

        {error && (
          <div className={styles.errorBanner} role="status">
            <span>{scores ? "Showing the last loaded scores. " : ""}{error}</span>
            {supabase && (
              <button type="button" onClick={() => void refresh()} disabled={refreshing}>
                Try again
              </button>
            )}
          </div>
        )}

        <div className={styles.tableHeader} aria-hidden="true">
          <span>#</span>
          <span>Housemate</span>
          <span className={styles.alignRight}>🍽️ Dishes</span>
          <span className={styles.alignRight}>🗑️ Bins</span>
          <span className={styles.alignRight}>🚛 Curb</span>
          <span className={styles.alignRight}>📸 Snipes</span>
          <span className={styles.alignRight}>Total</span>
        </div>

        <ol className={styles.rows}>
          {rows.map((person) => {
            const isLeader = ranked && person.points > 0 && person.rank === 1;
            const isYou = person.name === member.name;
            const barWidth = maxPositivePoints > 0 && person.points > 0
              ? Math.max(6, Math.round((person.points / maxPositivePoints) * 100))
              : 0;
            const dishSummary = dishBreakdownSummary(person);

            return (
              <li
                key={person.name}
                className={`${styles.row}${isLeader ? ` ${styles.firstPlace}` : ""}`}
              >
                <div className={styles.mobileTop}>
                  <span
                    className={styles.rankCell}
                    aria-label={ranked ? `Rank ${person.rank}` : "Unranked"}
                  >
                    {ranked ? person.rank.toString().padStart(2, "0") : "—"}
                  </span>

                  <div className={styles.personCell}>
                    <span className={styles.avatarWrap}>
                      <Avatar name={person.name} />
                    </span>
                    <div className={styles.personMeta}>
                      <div className={styles.nameRow}>
                        <strong>{person.name}</strong>
                        {isYou && <span className={styles.youPill}>You</span>}
                        {isLeader && <span className={styles.leaderBadge}>1st</span>}
                      </div>
                      {ranked && maxPositivePoints > 0 && (
                        <div className={styles.barTrack} aria-hidden="true">
                          <div className={styles.barFill} style={{ width: `${barWidth}%` }} />
                        </div>
                      )}
                    </div>
                  </div>

                  <div className={styles.totalCell}>
                    <strong className={scores && person.points < 0 ? styles.negative : undefined}>
                      {scores ? signedPoints(person.points) : "—"}
                    </strong>
                    <small>PTS</small>
                  </div>
                </div>

                <div className={`${styles.metricCell} ${styles.desktopOnly}`}>
                  <span
                    className={`${styles.metricValue}${person.dishPoints < 0 ? ` ${styles.negative}` : person.dishPoints === 0 ? ` ${styles.metricMuted}` : ""}`}
                  >
                    {scores ? signedPoints(person.dishPoints) : "—"}
                  </span>
                  <span className={styles.metricDetail}>{scores ? dishSummary : "—"}</span>
                </div>

                <div className={`${styles.metricCell} ${styles.desktopOnly}`}>
                  <span
                    className={`${styles.metricValue}${person.binPoints === 0 ? ` ${styles.metricMuted}` : ""}`}
                  >
                    {scores ? (person.binPoints > 0 ? `+${person.binPoints}` : "0") : "—"}
                  </span>
                  <span className={styles.metricDetail}>
                    {scores ? countLabel(person.binRuns, "run", "runs") : "—"}
                  </span>
                </div>

                <div className={`${styles.metricCell} ${styles.desktopOnly}`}>
                  <span
                    className={`${styles.metricValue}${person.garbageDayPoints === 0 ? ` ${styles.metricMuted}` : ""}`}
                  >
                    {scores ? (person.garbageDayPoints > 0 ? `+${person.garbageDayPoints}` : "0") : "—"}
                  </span>
                  <span className={styles.metricDetail}>
                    {scores ? countLabel(person.garbageDayEvents, "night", "nights") : "—"}
                  </span>
                </div>

                <div className={`${styles.metricCell} ${styles.desktopOnly}`}>
                  {scores && person.guiltySnipes > 0 ? (
                    <Link
                      href={`/snipes?person=${person.name}`}
                      className={styles.snipeLink}
                      aria-label={`${person.name}, ${person.guiltySnipes} guilty ${person.guiltySnipes === 1 ? "snipe" : "snipes"}`}
                    >
                      📸 −{person.guiltySnipes}
                    </Link>
                  ) : (
                    <span className={`${styles.metricValue} ${styles.metricMuted}`}>
                      {scores ? "0" : "—"}
                    </span>
                  )}
                </div>

                <div className={styles.mobileBreakdown}>
                  <div className={styles.mobileStat}>
                    <span className={styles.mobileStatLabel}>🍽️ Dishes</span>
                    <span
                      className={`${styles.mobileStatValue}${person.dishPoints < 0 ? ` ${styles.negative}` : ""}`}
                    >
                      {scores ? signedPoints(person.dishPoints) : "—"}
                    </span>
                  </div>
                  <div className={styles.mobileStat}>
                    <span className={styles.mobileStatLabel}>🗑️ Bins</span>
                    <span className={styles.mobileStatValue}>
                      {scores ? (person.binPoints > 0 ? `+${person.binPoints}` : "0") : "—"}
                    </span>
                  </div>
                  <div className={styles.mobileStat}>
                    <span className={styles.mobileStatLabel}>🚛 Curb</span>
                    <span className={styles.mobileStatValue}>
                      {scores ? (person.garbageDayPoints > 0 ? `+${person.garbageDayPoints}` : "0") : "—"}
                    </span>
                  </div>
                  {scores && person.guiltySnipes > 0 ? (
                    <Link
                      href={`/snipes?person=${person.name}`}
                      className={`${styles.mobileStat} ${styles.mobileStatSnipe}`}
                      aria-label={`${person.name}, ${person.guiltySnipes} guilty ${person.guiltySnipes === 1 ? "snipe" : "snipes"}`}
                    >
                      <span className={styles.mobileStatLabel}>📸 Snipes</span>
                      <span className={styles.mobileStatValue}>−{person.guiltySnipes}</span>
                    </Link>
                  ) : (
                    <div className={styles.mobileStat}>
                      <span className={styles.mobileStatLabel}>📸 Snipes</span>
                      <span className={styles.mobileStatValue}>{scores ? "0" : "—"}</span>
                    </div>
                  )}
                </div>

                {scores && (
                  <p className={styles.mobileDishNote}>
                    {dishSummary}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <section className={styles.rulesSection} aria-labelledby="scoring-rules-heading">
        <div className={styles.rulesHeader}>
          <h2 id="scoring-rules-heading">How points work</h2>
          <span>Ties share a rank</span>
        </div>
        <div className={styles.rulesGrid}>
          <Link href="/dishes" className={styles.ruleCard}>
            <div className={styles.ruleCardTop}>
              <strong>🍽️ Dish duty</strong>
              <span className={styles.ruleGo} aria-hidden="true">→</span>
            </div>
            <div className={styles.rulePills}>
              <span className={styles.rulePill}>+{DISH_POINTS.onTime} <span>on time</span></span>
              <span className={styles.rulePill}>+{DISH_POINTS.late} <span>late</span></span>
              <span className={styles.rulePill}>+{DISH_POINTS.splitOnTime} <span>split</span></span>
              <span className={styles.rulePill}>+{DISH_POINTS.splitLate} <span>split late</span></span>
              <span className={`${styles.rulePill} ${styles.rulePillNeg}`}>−{DISH_POINTS.missedWeek} <span>missed wk</span></span>
            </div>
            <p>Check in by 8am Toronto time the next morning. Do at least one wash a week (or swap days) to avoid −{DISH_POINTS.missedWeek}. Paused for Winter Break (Dec 16–Jan 3) and Reading Week (Feb 15–21) — washes still earn points.</p>
          </Link>

          <Link href="/garbage" className={styles.ruleCard}>
            <div className={styles.ruleCardTop}>
              <strong>🗑️ Bin runs</strong>
              <span className={styles.ruleGo} aria-hidden="true">→</span>
            </div>
            <div className={styles.rulePills}>
              <span className={styles.rulePill}>+{BIN_RUN_POINTS} <span>per bin</span></span>
            </div>
            <p>Take out a full kitchen garbage or compost bag with a photo. First each per day.</p>
          </Link>

          <Link href="/garbage" className={styles.ruleCard}>
            <div className={styles.ruleCardTop}>
              <strong>🚛 Garbage day</strong>
              <span className={styles.ruleGo} aria-hidden="true">→</span>
            </div>
            <div className={styles.rulePills}>
              <span className={styles.rulePill}>+{GARBAGE_DAY_POINTS.solo} <span>solo</span></span>
              <span className={styles.rulePill}>+{GARBAGE_DAY_POINTS.split} <span>each split</span></span>
            </div>
            <p>Put the curb bins out the night before 38 Albion St collection.</p>
          </Link>

          <Link href="/snipes" className={styles.ruleCard}>
            <div className={styles.ruleCardTop}>
              <strong>📸 Snipes</strong>
              <span className={styles.ruleGo} aria-hidden="true">→</span>
            </div>
            <div className={styles.rulePills}>
              <span className={`${styles.rulePill} ${styles.rulePillNeg}`}>−1 <span>guilty</span></span>
            </div>
            <p>Only counts if the dish isn’t cleaned up in time and the house votes guilty.</p>
          </Link>
        </div>
      </section>
    </div>
  );
}
