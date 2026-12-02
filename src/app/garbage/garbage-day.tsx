"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { GarbageCollectionDay, GarbageDayCheckIn, Roommate } from "@/lib/types";
import { formatCalendarDate, HOUSE_TIME_ZONE } from "@/lib/dish-calendar";
import {
  activeGarbageNight,
  ALBION_COLLECTION_SCHEDULE,
  currentGarbageEvent,
  daysBetween,
  GARBAGE_DAY_COLUMNS,
  GARBAGE_DAY_PHOTO_BUCKET,
  GARBAGE_DAY_POINTS,
  garbageDayPointsForCount,
  HOUSE_COLLECTION_LABEL,
  saveGarbageDayCheckIn,
  streamSummary,
  upcomingGarbageEvents,
} from "@/lib/garbage-day";
import { PHOTO_TYPES, validatePhoto } from "@/lib/photo-check-in";
import { HouseArt } from "@/components/house-art";
import { Avatar } from "../dishes/avatar";
import { DishPhoto } from "../dishes/dish-photo";
import styles from "../dishes/dishes.module.css";
import own from "./garbage.module.css";

function subscribeToNight(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  window.addEventListener("focus", onChange);
  return () => { window.clearInterval(timer); window.removeEventListener("focus", onChange); };
}
function serverNight() { return ""; }

const timeFormat = new Intl.DateTimeFormat("en-CA", { hour: "numeric", minute: "2-digit", timeZone: HOUSE_TIME_ZONE });

type GarbageDayData = {
  schedule: GarbageCollectionDay[];
  checkIns: GarbageDayCheckIn[];
  error: string | null;
  needsMigration: boolean;
};

export function GarbageDaySection({
  member,
  roommates,
  reloadKey,
  onScoreChange,
}: {
  member: Roommate;
  roommates: Roommate[];
  reloadKey: number;
  onScoreChange: () => void;
}) {
  const supabase = useMemo(() => isSupabaseConfigured ? createClient() : null, []);
  const night = useSyncExternalStore(subscribeToNight, activeGarbageNight, serverNight);
  const [data, setData] = useState<GarbageDayData | null>(null);
  const [localReload, setLocalReload] = useState(0);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState<"uploading" | "saving">("uploading");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoRequest = useRef(0);
  const submitting = useRef(false);

  const ready = Boolean(data && !data.error && !data.needsMigration);
  const schedule = data?.schedule.length ? data.schedule : ALBION_COLLECTION_SCHEDULE;
  const checkIns = useMemo(() => data?.checkIns ?? [], [data]);
  const nameOf = (id: string) => roommates.find((r) => r.id === id)?.name ?? "A housemate";

  const nowForSchedule = useMemo(() => (night ? new Date(`${night}T16:00:00Z`) : null), [night]);
  const liveEvent = useMemo(
    () => (nowForSchedule ? currentGarbageEvent(schedule, nowForSchedule) : null),
    [schedule, nowForSchedule],
  );
  const upcoming = useMemo(
    () => (nowForSchedule ? upcomingGarbageEvents(schedule, nowForSchedule, 5) : []),
    [schedule, nowForSchedule],
  );
  const nextEvent = liveEvent ?? upcoming[0] ?? null;

  const liveCheckIns = useMemo(
    () => (liveEvent
      ? checkIns
        .filter((entry) => entry.collection_on === liveEvent.collection_on)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
      : []),
    [checkIns, liveEvent],
  );
  const myLiveCheckIn = liveCheckIns.find((entry) => entry.roommate_id === member.id) ?? null;
  const livePointsEach = garbageDayPointsForCount(liveCheckIns.length);
  const previewPoints = garbageDayPointsForCount(liveCheckIns.length + 1);

  const pastEvents = useMemo(() => {
    const grouped = new Map<string, GarbageDayCheckIn[]>();
    for (const entry of checkIns) {
      if (liveEvent && entry.collection_on === liveEvent.collection_on) continue;
      const list = grouped.get(entry.collection_on) ?? [];
      list.push(entry);
      grouped.set(entry.collection_on, list);
    }
    return [...grouped.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 6)
      .map(([collectionOn, entries]) => ({
        collectionOn,
        day: schedule.find((d) => d.collection_on === collectionOn) ?? null,
        entries: entries.sort((a, b) => a.created_at.localeCompare(b.created_at)),
        pointsEach: garbageDayPointsForCount(entries.length),
      }));
  }, [checkIns, liveEvent, schedule]);

  useEffect(() => {
    if (!supabase) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let active = true;
    async function load() {
      try {
        const [daysPage, checkInsPage] = await Promise.all([
          supabase!.from("garbage_collection_days")
            .select("collection_on,has_garbage,has_yard_waste,holiday_shifted")
            .order("collection_on")
            .abortSignal(controller.signal),
          (async () => {
            const rows: GarbageDayCheckIn[] = [];
            let total = Infinity;
            while (rows.length < total) {
              const page = await supabase!.from("garbage_day_check_ins")
                .select(GARBAGE_DAY_COLUMNS, { count: "exact" })
                .order("created_at")
                .range(rows.length, rows.length + 499)
                .abortSignal(controller.signal);
              if (page.error) return { rows, error: page.error };
              total = page.count ?? page.data.length;
              if (!page.data.length) break;
              rows.push(...(page.data as unknown as GarbageDayCheckIn[]));
            }
            return { rows, error: null };
          })(),
        ]);
        const missingCode = daysPage.error?.code ?? checkInsPage.error?.code ?? "";
        if (["PGRST205", "42P01"].includes(missingCode)) {
          if (active) setData({ schedule: [...ALBION_COLLECTION_SCHEDULE], checkIns: [], error: null, needsMigration: true });
          return;
        }
        if (daysPage.error) throw new Error(daysPage.error.message);
        if (checkInsPage.error) throw new Error(checkInsPage.error.message);
        if (active) {
          setData({
            schedule: (daysPage.data as GarbageCollectionDay[]) ?? [...ALBION_COLLECTION_SCHEDULE],
            checkIns: checkInsPage.rows,
            error: null,
            needsMigration: false,
          });
        }
      } catch {
        if (active) {
          setData((previous) => ({
            schedule: previous?.schedule ?? [...ALBION_COLLECTION_SCHEDULE],
            checkIns: previous?.checkIns ?? [],
            error: "Couldn’t load Garbage Day check-ins. Check your connection and try again.",
            needsMigration: false,
          }));
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [supabase, reloadKey, localReload]);

  useEffect(() => {
    const url = photo?.url;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo?.url]);

  useEffect(() => () => { photoRequest.current += 1; }, []);

  function clearPhoto() {
    setPhoto(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function attachPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const request = ++photoRequest.current;
    setPhoto(null);
    setFormError(null);
    const invalid = validatePhoto(file);
    if (invalid) { setFormError(invalid); event.target.value = ""; return; }
    setCheckingPhoto(true);
    const url = URL.createObjectURL(file);
    try {
      const image = new window.Image();
      image.src = url;
      await image.decode();
      if (request !== photoRequest.current) { URL.revokeObjectURL(url); return; }
      setPhoto({ file, url });
    } catch {
      URL.revokeObjectURL(url);
      if (request === photoRequest.current) {
        setFormError("We couldn’t open that photo. Try a JPG, PNG, or WebP image.");
        clearPhoto();
      }
    } finally {
      if (request === photoRequest.current) setCheckingPhoto(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !supabase || !ready || !photo || !liveEvent || myLiveCheckIn) return;
    submitting.current = true;
    setSaving(true);
    setSaveStage("uploading");
    setFormError(null);
    try {
      const result = await saveGarbageDayCheckIn(
        supabase,
        { file: photo.file, collectionOn: liveEvent.collection_on, roommateId: member.id },
        setSaveStage,
      );
      if (!result.ok) {
        setFormError(result.message);
        if (result.duplicate) setLocalReload((value) => value + 1);
        return;
      }
      const nextCount = liveCheckIns.length + 1;
      const pts = garbageDayPointsForCount(nextCount);
      setData((previous) => previous ? { ...previous, checkIns: [...previous.checkIns, result.record] } : previous);
      onScoreChange();
      setNotice(
        nextCount === 1
          ? `Curb bins are out! +${pts} pts for ${member.name} (solo — +${GARBAGE_DAY_POINTS.split} each if others help too).`
          : `Checked in! +${pts} pts each for everyone who helped tonight.`,
      );
      clearPhoto();
    } catch {
      setFormError("The connection was interrupted. Try again; your check-in will only be counted once.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  const daysUntilNext = nextEvent && night ? daysBetween(night, nextEvent.put_out_on) : null;
  const countdownLabel = liveEvent
    ? "OPEN TONIGHT"
    : daysUntilNext === 1
      ? "TOMORROW NIGHT"
      : daysUntilNext !== null && daysUntilNext > 1
        ? `IN ${daysUntilNext} DAYS`
        : "SCHEDULED";

  return (
    <div className={own.garbageDayBlock}>
      {data?.needsMigration ? (
        <div className={styles.errorBanner} role="status">
          <strong>One quick setup step for Garbage Day</strong>
          <p>Run <code>supabase/migrations/0013_garbage_day.sql</code> in your project’s Supabase SQL editor to turn on Garbage Day check-ins.</p>
          <button type="button" onClick={() => { setData(null); setLocalReload((value) => value + 1); }}>I’ve run it — reconnect</button>
        </div>
      ) : data?.error ? (
        <div className={styles.errorBanner} role="alert">
          <strong>Garbage Day couldn’t load</strong>
          <p>{data.error}</p>
          <button type="button" onClick={() => setLocalReload((value) => value + 1)}>Try again</button>
        </div>
      ) : null}

      {notice && <div className={styles.notice} role="status" aria-live="polite">{notice}</div>}

      <section className={`${styles.checkIn} ${liveEvent ? own.liveCard : ""}`} aria-labelledby="garbage-day-heading">
        <div className={styles.checkInDetails}>
          <div className={own.dayEyebrowRow}>
            <p className={styles.eyebrow}>{HOUSE_COLLECTION_LABEL}</p>
            <span className={`${own.statusPill} ${liveEvent ? own.statusPillLive : ""}`}>{countdownLabel}</span>
          </div>

          <h2 id="garbage-day-heading">
            {liveEvent
              ? myLiveCheckIn
                ? "You’re checked in for tonight."
                : "Garbage night — bins to the curb."
              : nextEvent
                ? `Next set-out: ${formatCalendarDate(nextEvent.put_out_on, { weekday: "short", month: "short", day: "numeric" })}`
                : "Garbage day"}
          </h2>

          {nextEvent && (
            <p className={styles.selectedDate}>
              <HouseArt name="calendar" size={25} />
              Pickup {formatCalendarDate(nextEvent.collection_on, { weekday: "long", month: "long", day: "numeric" })} · put out {formatCalendarDate(nextEvent.put_out_on, { weekday: "short", month: "short", day: "numeric" })} night
            </p>
          )}

          {nextEvent && (
            <div className={own.streamBadges} aria-label="What goes to the curb">
              {nextEvent.has_garbage && <span className={`${own.streamBadge} ${own.streamGarbage}`}>🗑️ Garbage</span>}
              <span className={`${own.streamBadge} ${own.streamRecycling}`}>♻️ Recycling</span>
              <span className={`${own.streamBadge} ${own.streamGreen}`}>🍌 Green Bin</span>
              {nextEvent.has_yard_waste && <span className={`${own.streamBadge} ${own.streamYard}`}>🍂 Yard Waste week</span>}
              {nextEvent.holiday_shifted && <span className={`${own.streamBadge} ${own.streamShift}`}>Holiday shift</span>}
            </div>
          )}

          <p className={styles.checkInCopy}>
            Synced to the City of London Zone B1 calendar. Put bins at the curb the night before (after 6pm, before 7am pickup).
            {" "}<strong>+{GARBAGE_DAY_POINTS.solo} pts</strong> if one person handles the whole thing, or <strong>+{GARBAGE_DAY_POINTS.split} pts each</strong> when multiple housemates pitch in.
          </p>

          {liveEvent && (
            <div className={own.contributorsBox}>
              <div className={own.contributorsHeader}>
                <span>TONIGHT’S CREW ({liveCheckIns.length})</span>
                <span className={own.bounty}>
                  {liveCheckIns.length === 0
                    ? `+${GARBAGE_DAY_POINTS.solo} PTS SOLO · +${GARBAGE_DAY_POINTS.split} SPLIT`
                    : liveCheckIns.length === 1
                      ? `+${livePointsEach} PTS SOLO`
                      : `+${livePointsEach} PTS EACH`}
                </span>
              </div>
              {liveCheckIns.length === 0 ? (
                <p className={own.contributorsEmpty}>Nobody has checked in yet tonight. Be the first to roll the bins out!</p>
              ) : (
                <ul className={own.contributorsList}>
                  {liveCheckIns.map((entry) => {
                    const name = nameOf(entry.roommate_id);
                    return (
                      <li key={entry.id}>
                        <div className={own.recentRow}>
                          <Avatar name={name} />
                          <span>
                            <strong>{name}</strong>
                            <small>{entry.photo_path ? timeFormat.format(new Date(entry.created_at)) : "Manual entry"} · +{livePointsEach} pts</small>
                          </span>
                          {entry.photo_path && (
                            <button type="button" aria-expanded={openPhoto === entry.id} onClick={() => setOpenPhoto((current) => current === entry.id ? null : entry.id)}>
                              {openPhoto === entry.id ? "Hide photo" : "Photo"}
                            </button>
                          )}
                        </div>
                        {entry.photo_path && openPhoto === entry.id && (
                          <div className={own.recentPhoto}>
                            <DishPhoto photoPath={entry.photo_path} bucket={GARBAGE_DAY_PHOTO_BUCKET} alt={`${name}’s garbage night photo`} />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className={styles.checkInAction}>
          {!liveEvent ? (
            <div className={own.standbyPanel}>
              <span className={own.standbyIcon} aria-hidden="true">🚛</span>
              <span className={styles.eyebrow}>NEXT EVENT</span>
              <h3>
                {nextEvent
                  ? `Opens ${formatCalendarDate(nextEvent.put_out_on, { weekday: "long", month: "short", day: "numeric" })}`
                  : "No upcoming dates loaded"}
              </h3>
              <p>
                {nextEvent
                  ? `${streamSummary(nextEvent)} for ${formatCalendarDate(nextEvent.collection_on, { weekday: "long", month: "short", day: "numeric" })} morning.`
                  : "Add the next City of London Zone B1 calendar when it’s released."}
              </p>
              <div className={own.pointsRuleRow}>
                <span><strong>+{GARBAGE_DAY_POINTS.solo}</strong> Solo</span>
                <span><strong>+{GARBAGE_DAY_POINTS.split}</strong> Split (2+ people)</span>
              </div>
            </div>
          ) : myLiveCheckIn ? (
            <div className={styles.completedPanel}>
              <span className={styles.bigCheck}><HouseArt name="clean-sink" size={112} /></span>
              <span className={styles.eyebrow}>CURB READY</span>
              <h3>Thanks, {member.name}!</h3>
              <p>
                {liveCheckIns.length === 1
                  ? `You’re currently earning +${GARBAGE_DAY_POINTS.solo} pts solo. Anyone else who helped can still check in for +${GARBAGE_DAY_POINTS.split} pts each.`
                  : `Split between ${liveCheckIns.length} housemates — everyone gets +${GARBAGE_DAY_POINTS.split} pts.`}
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className={styles.form}>
              <div className={styles.formHeading}>
                <h3>{liveCheckIns.length === 0 ? "Put the bins out" : "Helped take them out?"}</h3>
                <span>PHOTO REQUIRED</span>
              </div>
              <input
                ref={fileInput}
                id="garbage-day-photo"
                className={styles.fileInput}
                type="file"
                accept={Object.keys(PHOTO_TYPES).join(",")}
                disabled={saving || !ready}
                onChange={(event) => void attachPhoto(event)}
                aria-label="Attach a photo of the bins at the curb"
                aria-describedby="garbage-day-photo-hint garbage-day-photo-error"
              />
              {photo ? (
                <div className={styles.photoPreview}>
                  <Image src={photo.url} alt="Your attached photo of the curb bins" width={640} height={360} unoptimized />
                  <div>
                    <span>Photo ready</span>
                    <button type="button" disabled={saving} onClick={() => fileInput.current?.click()}>Replace</button>
                    <button type="button" disabled={saving} aria-label="Remove attached photo" onClick={clearPhoto}>Remove</button>
                  </div>
                </div>
              ) : (
                <label htmlFor="garbage-day-photo" className={`${styles.photoDrop} ${!ready ? styles.photoDisabled : ""}`}>
                  <HouseArt name="camera" size={72} />
                  <strong>{checkingPhoto ? "Getting your photo ready…" : "Snap a photo of the bins at the curb"}</strong>
                  <span>Take a photo or choose from your library</span>
                  <small id="garbage-day-photo-hint">JPG, PNG, WebP, AVIF, GIF · up to 20 MB</small>
                </label>
              )}
              <p id="garbage-day-photo-error" className={styles.formError} role={formError ? "alert" : undefined}>{formError}</p>
              <button type="submit" className={styles.submitButton} disabled={!ready || !photo || saving || checkingPhoto}>
                {saving
                  ? saveStage === "uploading" ? "Uploading your photo…" : "Saving your check-in…"
                  : liveCheckIns.length === 0
                    ? `Bins are at the curb · +${previewPoints}`
                    : `I helped too · +${previewPoints} each`}
              </button>
              <p className={styles.formFootnote}>
                {!ready
                  ? "Check-ins open once Garbage Day is connected."
                  : `Checking in as ${member.name}. Open until 8am ${formatCalendarDate(liveEvent.collection_on, { weekday: "long" })} morning.`}
              </p>
            </form>
          )}
        </div>
      </section>

      {upcoming.length > 0 && (
        <section className={own.scheduleSection} aria-labelledby="upcoming-schedule-heading">
          <div className={own.scheduleHeader}>
            <div>
              <p className={styles.eyebrow}>UPCOMING COLLECTION</p>
              <h3 id="upcoming-schedule-heading">38 Albion St schedule</h3>
            </div>
            <span className={own.scheduleHint}>Put out the night before</span>
          </div>
          <ol className={own.scheduleList}>
            {upcoming.map((item) => {
              const isLive = liveEvent?.collection_on === item.collection_on;
              return (
                <li key={item.collection_on} className={isLive ? own.scheduleItemLive : undefined}>
                  <div className={own.scheduleDates}>
                    <strong>
                      {formatCalendarDate(item.put_out_on, { weekday: "short", month: "short", day: "numeric" })} night
                      {isLive && <span className={own.liveDot}>Tonight</span>}
                    </strong>
                    <small>
                      Pickup {formatCalendarDate(item.collection_on, { weekday: "short", month: "short", day: "numeric" })}
                      {item.holiday_shifted ? " · holiday shift" : ""}
                    </small>
                  </div>
                  <div className={own.scheduleStreams} aria-label={streamSummary(item)}>
                    {item.has_garbage && <span className={`${own.miniTag} ${own.streamGarbage}`}>🗑️ Garbage</span>}
                    <span className={`${own.miniTag} ${own.streamRecycling}`}>♻️ Recycling</span>
                    <span className={`${own.miniTag} ${own.streamGreen}`}>🍌 Green</span>
                    {item.has_yard_waste && <span className={`${own.miniTag} ${own.streamYard}`}>🍂 Yard</span>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {pastEvents.length > 0 && (
        <section className={own.pastSection} aria-labelledby="past-garbage-heading">
          <p className={styles.eyebrow}>GARBAGE DAY LOG</p>
          <h3 id="past-garbage-heading">Recent collection nights</h3>
          <ul className={own.recentList}>
            {pastEvents.map((group) => (
              <li key={group.collectionOn}>
                <div className={own.pastHeader}>
                  <strong>{formatCalendarDate(group.collectionOn, { weekday: "short", month: "short", day: "numeric" })} pickup</strong>
                  <span className={own.bounty}>
                    {group.entries.length === 1
                      ? `Solo · +${group.pointsEach} pts`
                      : `${group.entries.length} helpers · +${group.pointsEach} pts each`}
                  </span>
                </div>
                <div className={own.pastContributors}>
                  {group.entries.map((entry) => {
                    const name = nameOf(entry.roommate_id);
                    return (
                      <div key={entry.id} className={own.pastRowWrap}>
                        <div className={own.recentRow}>
                          <Avatar name={name} />
                          <span>
                            <strong>{name}</strong>
                            <small>{entry.photo_path ? timeFormat.format(new Date(entry.created_at)) : "Manual entry"} · +{group.pointsEach} pts</small>
                          </span>
                          {entry.photo_path && (
                            <button type="button" aria-expanded={openPhoto === entry.id} onClick={() => setOpenPhoto((current) => current === entry.id ? null : entry.id)}>
                              {openPhoto === entry.id ? "Hide photo" : "Photo"}
                            </button>
                          )}
                        </div>
                        {entry.photo_path && openPhoto === entry.id && (
                          <div className={own.recentPhoto}>
                            <DishPhoto photoPath={entry.photo_path} bucket={GARBAGE_DAY_PHOTO_BUCKET} alt={`${name}’s garbage night photo`} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
