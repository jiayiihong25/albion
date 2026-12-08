"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/client";
import type { DishCompletion, DishSwap, Roommate } from "@/lib/types";
import {
  addDays, breakForDay, breakForWeek, calendarDate, DISH_POINTS, DISH_ROTATION, dishStatus, effectiveRoommate, formatCalendarDate, HOUSE_TIME_ZONE,
  houseDishDay, houseToday, resolveWeekSchedule, scheduledRoommate, startOfWeek, weekLabel,
} from "@/lib/dish-calendar";
import styles from "./dishes.module.css";
import { HouseLeaderboard } from "./leaderboard";
import { Avatar } from "./avatar";
import { HouseNav } from "@/components/house-nav";
import { HouseArt } from "@/components/house-art";
import { DISH_COMPLETION_COLUMNS, DISH_PHOTO_TYPES, saveDishCheckIn, validateDishPhoto } from "@/lib/dish-photos";
import { DISH_SWAP_COLUMNS, swapDishDays, undoDishSwap } from "@/lib/dish-swaps";
import { DishPhoto } from "./dish-photo";
import { AnimatePresence } from "motion/react";
import { DishShareSheet, type ShareRequest } from "./share-sheet";
import { SnipeSheet } from "@/app/snipes/snipe-sheet";

function subscribeToDate(onChange: () => void) {
  const timer = window.setInterval(onChange, 30_000);
  window.addEventListener("focus", onChange);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onChange);
  };
}

function serverDate() { return ""; }

const STATUS_LABELS = { done: "Washed", due: "Due today", missed: "Missed", upcoming: "Upcoming" };

type WeekData = {
  week: string;
  roommates: Roommate[];
  completions: DishCompletion[];
  swaps: DishSwap[];
  swapsAvailable: boolean;
  error: string | null;
  needsMigration: string | null;
};

export default function DishCalendar({ member, initialDay }: { member: Roommate; initialDay?: string }) {
  const supabase = useMemo(() => isSupabaseConfigured ? createClient() : null, []);
  // "Today" on the calendar is the open dish shift, which rolls over at 8am, not midnight.
  const today = useSyncExternalStore(subscribeToDate, houseDishDay, serverDate);
  const calendarToday = useSyncExternalStore(subscribeToDate, houseToday, serverDate);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [weekData, setWeekData] = useState<WeekData | null>(null);
  const [todaySwaps, setTodaySwaps] = useState<DishSwap[]>([]);
  const [reload, setReload] = useState(0);
  const [scoreRevision, setScoreRevision] = useState(0);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState<"uploading" | "saving">("uploading");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [shareRequest, setShareRequest] = useState<ShareRequest | null>(null);
  const [partnerId, setPartnerId] = useState("");
  const [swapTargetDay, setSwapTargetDay] = useState("");
  const [swapping, setSwapping] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);
  const [sniping, setSniping] = useState(false);
  const openedInitialDay = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoRequest = useRef(0);
  const submitting = useRef(false);
  const openWeek = today ? startOfWeek(today) : "";
  const week = openWeek ? addDays(openWeek, weekOffset * 7) : "";
  const selectedDate = !week ? "" : selected && selected >= week && selected <= addDays(week, 6)
    ? selected : weekOffset === 0 ? today : week;
  const data = weekData?.week === week ? weekData : null;
  const ready = Boolean(data && !data.error && !data.needsMigration);
  const days = week ? Array.from({ length: 7 }, (_, i) => addDays(week, i)) : [];
  const completions = data?.completions ?? [];
  const swaps = useMemo(() => data?.swaps ?? [], [data?.swaps]);
  const weekSchedule = useMemo(() => (week ? resolveWeekSchedule(week, swaps) : new Map()), [week, swaps]);
  const selectedCompletion = completions.find((entry) => entry.performed_on === selectedDate);
  const assigned = selectedDate ? (weekSchedule.get(selectedDate) ?? null) : null;
  const defaultAssigned = selectedDate ? scheduledRoommate(selectedDate) : null;
  const selectedRoommate = member;
  // An early riser can still check in for the calendar day before the 8am rollover.
  const isFuture = selectedDate > calendarToday;
  const isWeekOpen = Boolean(week && openWeek && week >= openWeek);
  const todayBreak = today ? breakForDay(today) : null;
  const weekBreak = week ? breakForWeek(week) : null;
  const selectedBreak = selectedDate ? breakForDay(selectedDate) : null;
  const washedCount = completions.length;
  const dueCount = ready ? days.filter((day) => day <= today && !breakForDay(day) && !completions.some((entry) => entry.performed_on === day)).length : 0;
  const isThisWeek = weekOffset === 0;
  const todayPerson = today ? effectiveRoommate(today, isThisWeek ? swaps : todaySwaps) : null;
  const todayComplete = completions.some((entry) => entry.performed_on === today);
  const swapOptions = ready && isWeekOpen && assigned && !selectedCompletion
    ? days
      .filter((day) => day !== selectedDate && weekSchedule.has(day) && !completions.some((entry) => entry.performed_on === day))
      .map((day) => ({ day, person: weekSchedule.get(day)! }))
    : [];

  useEffect(() => {
    if (!supabase || !week) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    let active = true;
    async function loadWeek() {
      try {
        const [people, entries, swapEntries] = await Promise.all([
          supabase!.from("roommates").select("*").in("name", DISH_ROTATION.map((p) => p.name)).order("name").abortSignal(controller.signal),
          supabase!.from("dish_completions").select(DISH_COMPLETION_COLUMNS)
            .gte("performed_on", week).lte("performed_on", addDays(week, 6)).order("performed_on").abortSignal(controller.signal),
          supabase!.from("dish_swaps").select(DISH_SWAP_COLUMNS)
            .eq("week_start", week).order("created_at").order("id").abortSignal(controller.signal),
        ]);
        if (!active) return;
        const missingTable = ["PGRST205", "42P01"].includes(entries.error?.code ?? "");
        const missingNames = !people.error && (people.data?.length ?? 0) !== DISH_ROTATION.length;
        const missingPhoto = ["42703", "PGRST204"].includes(entries.error?.code ?? "");
        const missingSwapsTable = ["PGRST205", "42P01"].includes(swapEntries.error?.code ?? "");
        const loadedSwaps = missingSwapsTable ? [] : ((swapEntries.data ?? []) as DishSwap[]);
        if (week === openWeek) setTodaySwaps(loadedSwaps);
        setWeekData({
          week, roommates: people.data ?? [], completions: entries.data ?? [],
          swaps: loadedSwaps, swapsAvailable: !missingSwapsTable,
          needsMigration: missingTable || missingNames ? "0002_dish_calendar.sql" : missingPhoto ? "0005_direct_dish_check_ins.sql" : null,
          error: missingTable || missingPhoto ? null : people.error?.message ?? entries.error?.message ?? (missingSwapsTable ? null : swapEntries.error?.message ?? null),
        });
      } catch {
        if (active) setWeekData({ week, roommates: [], completions: [], swaps: [], swapsAvailable: false, error: "We couldn’t reach the house calendar. Check your connection and try again.", needsMigration: null });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void loadWeek();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [supabase, week, openWeek, reload]);

  useEffect(() => {
    function refresh() { if (!submitting.current) setReload((value) => value + 1); }
    function poll() { if (document.visibilityState === "visible") refresh(); }
    const timer = window.setInterval(poll, 15_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);

  // Shared links open the day they're about.
  useEffect(() => {
    if (!today || !initialDay || openedInitialDay.current || initialDay > today) return;
    openedInitialDay.current = true;
    const weeks = Math.round((calendarDate(startOfWeek(initialDay)).getTime() - calendarDate(startOfWeek(today)).getTime()) / (7 * 86_400_000));
    setWeekOffset(weeks);
    setSelected(initialDay);
    scrollToCheckIn();
  }, [today, initialDay]);

  useEffect(() => {
    const url = photo?.url;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo?.url]);

  useEffect(() => {
    return () => { photoRequest.current += 1; };
  }, []);

  function resetAttachment() {
    photoRequest.current += 1;
    setPhoto(null);
    setCheckingPhoto(false);
    setFormError(null);
    setPartnerId("");
    setSwapTargetDay("");
    setSwapError(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  function selectDay(day: string) {
    if (saving || swapping) return;
    resetAttachment();
    setSelected(day);
    setNotice("");
    if (window.matchMedia("(max-width: 760px)").matches) scrollToCheckIn();
  }

  function scrollToCheckIn() {
    window.requestAnimationFrame(() => {
      document.getElementById("day-check-in")?.scrollIntoView({
        behavior: "auto",
        block: "start",
      });
    });
  }

  function changeWeek(offset: number) {
    if (saving || swapping || !today) return;
    resetAttachment();
    setNotice("");
    setWeekOffset(offset);
    setSelected(offset === 0 ? today : addDays(startOfWeek(today), offset * 7));
  }

  async function attachPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const request = ++photoRequest.current;
    setPhoto(null);
    setCheckingPhoto(false);
    setFormError(null);
    const invalid = validateDishPhoto(file);
    if (invalid) {
      setFormError(invalid);
      event.target.value = "";
      return;
    }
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
        if (fileInput.current) fileInput.current.value = "";
      }
    } finally {
      if (request === photoRequest.current) setCheckingPhoto(false);
    }
  }

  async function submitWash(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !supabase || !ready || !photo || !selectedRoommate || selectedCompletion) return;
    if (selectedDate > houseToday()) { setFormError("You can check in once this day arrives."); return; }
    submitting.current = true;
    setSaving(true);
    setSaveStage("uploading");
    setFormError(null);
    try {
      const partner = data?.roommates.find((r) => r.id === partnerId) ?? null;
      const result = await saveDishCheckIn(supabase, { file: photo.file, performedOn: selectedDate, roommateId: selectedRoommate.id, partnerId: partner?.id }, setSaveStage);
      if (!result.ok) {
        setFormError(result.message);
        if (result.duplicate) setReload((value) => value + 1);
        return;
      }
      const completion = result.completion;
      setWeekData((previous) => previous?.week === week
        ? { ...previous, completions: [...previous.completions.filter((entry) => entry.performed_on !== selectedDate), completion] }
        : previous);
      const washers = partner ? `${selectedRoommate.name} & ${partner.name}` : selectedRoommate.name;
      setNotice(`${washers} checked in for ${formatCalendarDate(selectedDate, { weekday: "long", month: "short", day: "numeric" })}.`);
      setScoreRevision((value) => value + 1);
      setShareRequest({ day: selectedDate, washer: washers, justCheckedIn: true, photo: photo.file, photoPath: completion.photo_path });
      setPhoto(null);
      setPartnerId("");
      if (fileInput.current) fileInput.current.value = "";
    } catch {
      setFormError("The connection was interrupted. Try again; this day will only be counted once.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  async function handleSwapDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (swapping || saving || !supabase || !ready || !selectedDate || !swapTargetDay) return;
    setSwapping(true);
    setSwapError(null);
    setNotice("");
    try {
      const fromPerson = weekSchedule.get(selectedDate)?.name;
      const toPerson = weekSchedule.get(swapTargetDay)?.name;
      const result = await swapDishDays(supabase, selectedDate, swapTargetDay);
      if (!result.ok) {
        setSwapError(result.message);
        return;
      }
      const saved = result.swap;
      setWeekData((previous) => previous?.week === week
        ? { ...previous, swaps: [...previous.swaps, saved] }
        : previous);
      if (isThisWeek) setTodaySwaps((previous) => [...previous, saved]);
      const fromLabel = formatCalendarDate(selectedDate, { weekday: "short", month: "short", day: "numeric" });
      const toLabel = formatCalendarDate(swapTargetDay, { weekday: "short", month: "short", day: "numeric" });
      setNotice(`Swapped ${fromLabel} (${fromPerson ?? ""}) and ${toLabel} (${toPerson ?? ""}).`);
      setSwapTargetDay("");
    } catch {
      setSwapError("We couldn’t save that swap. Check your connection and try again.");
    } finally {
      setSwapping(false);
    }
  }

  async function handleUndoSwap(swap: DishSwap) {
    if (swapping || saving || !supabase || !ready) return;
    setSwapping(true);
    setSwapError(null);
    setNotice("");
    try {
      const result = await undoDishSwap(supabase, swap.id);
      if (!result.ok) {
        setSwapError(result.message);
        return;
      }
      setWeekData((previous) => previous?.week === week
        ? { ...previous, swaps: previous.swaps.filter((entry) => entry.id !== swap.id) }
        : previous);
      if (isThisWeek) setTodaySwaps((previous) => previous.filter((entry) => entry.id !== swap.id));
      const aLabel = formatCalendarDate(swap.day_a, { weekday: "short", month: "short", day: "numeric" });
      const bLabel = formatCalendarDate(swap.day_b, { weekday: "short", month: "short", day: "numeric" });
      setNotice(`Undid swap between ${aLabel} and ${bLabel}.`);
    } catch {
      setSwapError("We couldn’t undo that swap. Check your connection and try again.");
    } finally {
      setSwapping(false);
    }
  }

  const nameOf = (id: string | null | undefined) => id ? data?.roommates.find((r) => r.id === id)?.name : undefined;
  const washerNames = (completion: DishCompletion) => {
    const washer = nameOf(completion.roommate_id) ?? "A housemate";
    const partner = nameOf(completion.partner_id);
    return partner ? `${washer} & ${partner}` : washer;
  };
  const completedBy = selectedCompletion ? washerNames(selectedCompletion) : "";

  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <HouseNav member={member} section="dishes" />

        <header className={styles.header}>
          <div><h1>Dish duty<span>.</span></h1></div>
        </header>

        <section className={styles.todayBanner} aria-label="Today’s dish duty">
          <div className={styles.todayIntro}><HouseArt name="dishes" size={84} className={styles.todayArt} /><div><p className={styles.smallLabel}>{todayBreak && !todayComplete ? todayBreak.label.toUpperCase() : "ON THE ROSTER TODAY"}</p><h2>{today ? todayComplete ? "All clean for today." : todayBreak ? `${todayBreak.label} — no points docked.` : todayPerson ? `${todayPerson.name}, you’re up.` : "Shared Sunday." : "Loading…"}</h2>{today && <p>{formatCalendarDate(today, { weekday: "long", month: "long", day: "numeric" })}{!todayComplete && todayBreak ? " · Washes still earn points" : !todayComplete && !todayPerson ? " · Anyone can take this one" : ""}</p>}</div></div>
          <div className={styles.bannerActions}>
            <button type="button" className={styles.bannerButton} disabled={!today || saving} onClick={() => { changeWeek(0); scrollToCheckIn(); }}>Today’s check-in </button>
            <button type="button" className={styles.bannerButton} disabled={!weekData?.roommates.length} onClick={() => setSniping(true)}>📸 Snipe</button>
          </div>
        </section>

        <div className={styles.workspace}>
        <div className={styles.mainColumn}>
        <section className={styles.calendar} aria-labelledby="calendar-heading">
          <div className={styles.calendarToolbar}>
            <div><p className={styles.eyebrow}>{isThisWeek ? "THIS WEEK" : weekOffset < 0 ? "PAST WEEK" : "COMING UP"}</p><h2 id="calendar-heading">{week ? weekLabel(week) : "Weekly rotation"}</h2></div>
            <div className={styles.weekControls}><button type="button" aria-label="Previous week" disabled={!today || saving || swapping} onClick={() => changeWeek(weekOffset - 1)}><span>Prev</span></button><button type="button" className={styles.thisWeek} disabled={!today || saving || swapping || isThisWeek} onClick={() => changeWeek(0)}>This week</button><button type="button" aria-label="Next week" disabled={!today || saving || swapping} onClick={() => changeWeek(weekOffset + 1)}><span>Next</span></button></div>
          </div>

          {weekBreak && (
            <div className={styles.breakBanner} role="status">
              <strong>{weekBreak.label}</strong>
              <span>{formatCalendarDate(weekBreak.start, { month: "short", day: "numeric" })} – {formatCalendarDate(weekBreak.end, { month: "short", day: "numeric" })} · No −{DISH_POINTS.missedWeek} weekly deduction this week. Washes still earn points.</span>
            </div>
          )}

          {!isSupabaseConfigured ? <div className={styles.errorBanner} role="status"><strong>Connect the house calendar</strong><p>Add your Supabase URL and public key to <code>.env.local</code>, then restart the dev server.</p></div>
            : data?.needsMigration ? <div className={styles.errorBanner} role="status"><strong>One quick setup step</strong><p>Run <code>supabase/migrations/{data.needsMigration}</code> in your project’s Supabase SQL editor to finish setting up the calendar.</p><button type="button" onClick={() => { setWeekData(null); setReload((value) => value + 1); }}>I’ve run it — reconnect</button></div>
            : data?.error ? <div className={styles.errorBanner} role="alert"><strong>The calendar couldn’t load</strong><p>{data.error}</p><button type="button" onClick={() => { setWeekData(null); setReload((value) => value + 1); }}>Try again</button></div> : null}

          <div className={styles.days} aria-busy={isSupabaseConfigured && !data}>
            {days.map((day) => {
              const defaultPerson = scheduledRoommate(day);
              const person = weekSchedule.get(day) ?? null;
              const completion = completions.find((entry) => entry.performed_on === day);
              const dayBreak = breakForDay(day);
              const status = dishStatus(day, today, Boolean(completion));
              const isBreakUnwashed = Boolean(dayBreak && !completion);
              const state = !ready ? "unavailable" : isBreakUnwashed ? "onBreak" : status;
              const statusLabel = isBreakUnwashed ? "Break" : STATUS_LABELS[status];
              const actualPerson = completion ? nameOf(completion.roommate_id) : null;
              const splitWith = completion ? nameOf(completion.partner_id) : null;
              const wasSwapped = Boolean(person && defaultPerson && person.name !== defaultPerson.name);
              const sublabel = completion && actualPerson && splitWith
                ? `${actualPerson} & ${splitWith} split it`
                : completion && actualPerson && actualPerson !== person?.name
                  ? `${actualPerson} covered`
                  : !completion && wasSwapped
                    ? "Swapped"
                    : person ? null : "Shared Sunday";
              return <button key={day} type="button" className={`${styles.day} ${styles[state]} ${day === selectedDate ? styles.selected : ""}`} disabled={saving || swapping} aria-pressed={day === selectedDate} aria-label={`${formatCalendarDate(day, { weekday: "long", month: "long", day: "numeric" })}, ${person?.name ?? "Shared duty"}, ${ready ? statusLabel : data || !isSupabaseConfigured ? "Unavailable" : "Loading"}`} onClick={() => selectDay(day)}>
                <span className={styles.dayDate}><span>{formatCalendarDate(day, { weekday: "short" })}</span>{day === today && <span className={styles.todayPill}>TODAY</span>}</span>
                <span className={styles.dayNumber}>{formatCalendarDate(day, { day: "numeric" })}</span>
                <span className={styles.dayPerson}><Avatar name={person?.name} /><span>{person?.name ?? "Everyone"}{sublabel && <small>{sublabel}</small>}</span></span>
                <span className={styles.status}><span className={styles.statusDot} />{ready ? statusLabel : data || !isSupabaseConfigured ? "Not connected" : "Loading…"}</span>
              </button>;
            })}
          </div>

          <div className={styles.calendarFooter}><div className={styles.legend}><span><i className={styles.greenDot} /> Washed</span><span><i className={styles.redDot} /> Due / missed</span><span><i className={styles.greyDot} /> Upcoming</span></div><span>{ready ? <><strong>{washedCount} of 7</strong> days washed{dueCount > 0 && <> · {dueCount} awaiting a check-in</>}</> : isSupabaseConfigured && !data ? "Loading check-ins…" : "Connect to save check-ins."}</span></div>

          {swaps.length > 0 && (
            <div className={styles.swapsBar} aria-label="Swaps this week">
              <span className={styles.swapsHeading}>Swaps this week</span>
              <ul className={styles.swapsList}>
                {swaps.map((swap) => {
                  const locked = !isWeekOpen || completions.some((c) => c.performed_on === swap.day_a || c.performed_on === swap.day_b);
                  const creator = nameOf(swap.created_by);
                  return (
                    <li key={swap.id} className={styles.swapChip}>
                      <span>
                        <strong>{formatCalendarDate(swap.day_a, { weekday: "short", month: "short", day: "numeric" })}</strong>
                        {" ↔ "}
                        <strong>{formatCalendarDate(swap.day_b, { weekday: "short", month: "short", day: "numeric" })}</strong>
                        {creator && <small> · by {creator}</small>}
                      </span>
                      {!locked && (
                        <button type="button" disabled={swapping || saving} onClick={() => void handleUndoSwap(swap)}>
                          Undo
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        <div className={styles.notice} role="status" aria-live="polite">{notice}</div>

        {selectedDate && <section id="day-check-in" className={styles.checkIn} aria-labelledby="check-in-heading">
          <div className={styles.checkInDetails}>
            <h2 id="check-in-heading">{selectedCompletion ? "Clean sink." : isFuture ? "Upcoming shift." : "Done with the dishes?"}</h2>
            <p className={styles.selectedDate}><HouseArt name="calendar" size={25} />{formatCalendarDate(selectedDate, { weekday: "long", month: "long", day: "numeric" })}</p>
            <div className={styles.assignment}>
              <Avatar name={assigned?.name} />
              <div>
                <small>ASSIGNED TO</small>
                <strong>{assigned?.name ?? "Everyone · shared Sunday"}</strong>
                {assigned && defaultAssigned && assigned.name !== defaultAssigned.name && (
                  <span className={styles.swappedMeta}>Swapped from {defaultAssigned.name}</span>
                )}
                {selectedBreak && !selectedCompletion && (
                  <span className={styles.swappedMeta}>{selectedBreak.label} · optional (washes still earn points)</span>
                )}
              </div>
            </div>
            {ready && isWeekOpen && assigned && !selectedCompletion && swapOptions.length > 0 && (
              <form onSubmit={handleSwapDay} className={styles.swapBox}>
                <label htmlFor="swap-target-day">Swap this day with</label>
                <div className={styles.swapControls}>
                  <select
                    id="swap-target-day"
                    value={swapTargetDay}
                    disabled={swapping || saving || !data?.swapsAvailable}
                    onChange={(event) => { setSwapTargetDay(event.target.value); setSwapError(null); }}
                  >
                    <option value="">Pick another day this week…</option>
                    {swapOptions.map(({ day, person }) => (
                      <option key={day} value={day}>
                        {formatCalendarDate(day, { weekday: "short", month: "short", day: "numeric" })} · {person.name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" disabled={!swapTargetDay || swapping || saving || !data?.swapsAvailable}>
                    {swapping ? "Swapping…" : "Swap"}
                  </button>
                </div>
                {!data?.swapsAvailable && <small className={styles.swapHint}>Run <code>supabase/migrations/0015_dish_swaps.sql</code> to enable swaps.</small>}
                {swapError && <p className={styles.formError} role="alert">{swapError}</p>}
              </form>
            )}
            <p className={styles.privacyNote}><HouseArt name="camera" size={26} /> Photos are saved privately with each check-in for house members to view.</p>
          </div>

          <div className={styles.checkInAction}>
            {selectedCompletion ? <div className={styles.completedPanel}>{!selectedCompletion.photo_path && <span className={styles.bigCheck}><HouseArt name="clean-sink" size={128} /></span>}<p>Washed by <strong>{completedBy}</strong></p><p className={styles.completionTime}>{new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: HOUSE_TIME_ZONE }).format(new Date(selectedCompletion.created_at))} · Toronto time</p><DishPhoto photoPath={selectedCompletion.photo_path} /><button type="button" className={`${styles.secondaryButton} ${styles.shareButton}`} onClick={() => setShareRequest({ day: selectedCompletion.performed_on, washer: completedBy, justCheckedIn: false, photo: null, photoPath: selectedCompletion.photo_path })}>Share to the group chat</button></div>
              : isFuture ? <div className={styles.futurePanel}><HouseArt name="calendar" size={96} /><h3>Not open yet.</h3><p>Check-ins open on the day. You can still swap this shift on the left.</p><button type="button" className={styles.secondaryButton} onClick={() => changeWeek(0)}>Back to today </button></div>
              : <form onSubmit={submitWash} className={styles.form}>
                <div className={styles.formHeading}><h3>Check in</h3></div>
                <div className={styles.signedInWasher}><Avatar name={member.name} /><div><strong>Checking in as {member.name}</strong>{assigned?.name !== member.name && <small>{assigned ? `Covering ${assigned.name}’s shift. You earn the points.` : "Taking the Sunday shift. You earn the points."}</small>}</div></div>
                <label className={styles.partnerPicker}><span>Split it with a housemate?</span><select value={partnerId} disabled={saving || !ready} onChange={(event) => setPartnerId(event.target.value)}><option value="">No, I washed solo</option>{data?.roommates.filter((r) => r.id !== member.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select><small>{partnerId ? `You each get +${DISH_POINTS.splitOnTime} on time, +${DISH_POINTS.splitLate} late.` : `Solo: +${DISH_POINTS.onTime} on time, +${DISH_POINTS.late} late.`}</small></label>
                <input ref={fileInput} id="dish-photo" className={styles.fileInput} type="file" accept={Object.keys(DISH_PHOTO_TYPES).join(",")} disabled={saving || !ready} onChange={(event) => void attachPhoto(event)} aria-label="Attach a photo of the clean sink" aria-describedby="photo-hint photo-error" />
                {photo ? <div className={styles.photoPreview}><Image src={photo.url} alt="Your attached photo of the finished dishes" width={640} height={360} unoptimized /><div><span> Photo ready</span><button type="button" disabled={saving} onClick={() => fileInput.current?.click()}>Replace</button><button type="button" disabled={saving} aria-label="Remove attached photo" onClick={() => { setPhoto(null); if (fileInput.current) fileInput.current.value = ""; }}>Remove</button></div></div>
                  : <label htmlFor="dish-photo" className={`${styles.photoDrop} ${!ready ? styles.photoDisabled : ""}`}><HouseArt name="camera" size={72} /><strong>{checkingPhoto ? "Getting your photo ready…" : "Add a photo of the clean sink"}</strong><small id="photo-hint">JPG, PNG, WebP, AVIF, GIF · up to 20 MB</small></label>}
                {photo && <span id="photo-hint" className={styles.srOnly}>Photo attached. It will be saved with your check-in for house members to view.</span>}
                <p id="photo-error" className={styles.formError} role={formError ? "alert" : undefined}>{formError}</p>
                <button type="submit" className={styles.submitButton} disabled={!ready || !photo || !selectedRoommate || saving || checkingPhoto}>{saving ? saveStage === "uploading" ? "Uploading your photo…" : "Saving your check-in…" : "Dishes washed"}</button>
                <p className={styles.formFootnote}>{!ready ? "Check-ins will open once the calendar is connected." : "One check-in per day."}</p>
              </form>}
          </div>
        </section>}

        <section className={styles.rotation} aria-label="Weekly dish rotation"><div><h2>Weekly rotation</h2></div><div className={styles.rotationPeople}>{DISH_ROTATION.map((person) => <div key={person.name}><span className={styles.rotationDay}>{person.day.slice(0, 3)}</span><Avatar name={person.name} /><strong>{person.name}</strong></div>)}</div><p>Sunday is open to anyone.</p></section>
        </div>
        <div className={styles.sidebar}><HouseLeaderboard refreshKey={scoreRevision + reload} /></div>
        </div>
        <AnimatePresence>{sniping && weekData && <SnipeSheet member={member} roommates={weekData.roommates} onDuty={isThisWeek && !todayComplete ? todayPerson?.name : null} onClose={() => setSniping(false)} onSent={(message) => { setSniping(false); setNotice(message); window.dispatchEvent(new Event("albion:snipes-changed")); }} />}</AnimatePresence>
        <AnimatePresence>{shareRequest && <DishShareSheet key={shareRequest.day} request={shareRequest} onClose={() => setShareRequest(null)} />}</AnimatePresence>
        <footer className={styles.footer}><span>House time · Toronto</span></footer>
      </div>
    </main>
  );
}
