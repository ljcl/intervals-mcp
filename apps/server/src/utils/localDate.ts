/**
 * Local-date helpers shared by tools that default a date range to "today" in
 * the athlete's configured time zone (`list-activities`, `get-wellness`,
 * and the look-back windows of `get-training-load` and `get-fitness-trend`).
 *
 * All functions work on plain `YYYY-MM-DD` strings, the shape every
 * intervals.icu date-window parameter expects, so a tool never has to carry
 * a `Date` object across its own boundary.
 */
import { z } from "zod";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Today's date (`YYYY-MM-DD`) in `tz`. `now` is injectable so a test can pin
 * the clock instead of depending on the wall clock.
 *
 * `en-CA` is the one built-in locale whose default numeric date format is
 * already `YYYY-MM-DD`.
 */
export function todayLocal(tz: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
}

/** The wall clock in `tz`, `YYYY-MM-DD HH:mm`. `now` as in {@link todayLocal}. */
export function nowLocal(tz: string, now: Date = new Date()): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(now);
  return `${todayLocal(tz, now)} ${time}`;
}

/** How far the wall clock in `tz` is ahead of UTC at `instant`, in ms. */
function zoneOffsetMs(instant: number, tz: string): number {
  const minute = Math.floor(instant / 60_000) * 60_000;
  const wall = nowLocal(tz, new Date(minute)).replace(" ", "T");
  return Date.parse(`${wall}:00Z`) - minute;
}

/**
 * The instants (ms) at which the clock in `tz` shows `local`
 * (`YYYY-MM-DDTHH:mm:ss`, no zone), earliest first: one as a rule, none for a
 * time a clock change skips, two for a time it repeats.
 */
export function localInstants(local: string, tz: string): number[] {
  const wall = Date.parse(`${local.slice(0, 19)}Z`);
  const offsets = [-86_400_000, 86_400_000].map((shift) =>
    zoneOffsetMs(wall + shift, tz),
  );
  return [...new Set(offsets)]
    .map((offset) => wall - offset)
    .filter((instant) => instant + zoneOffsetMs(instant, tz) === wall)
    .sort((a, b) => a - b);
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Wed 2026-12-23", so a plan or a forecast reads by weekday. */
export const dayLabel = (ymd: string) =>
  `${WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()]} ${ymd}`;

/**
 * True when `tz` is a zone {@link todayLocal} accepts. It makes the same Intl
 * call, so validation and use cannot disagree. It does not trim.
 *
 * `Intl.supportedValuesOf("timeZone")` is not used: it lists canonical names
 * only, so it rejects valid aliases such as `US/Pacific`, lowercase names,
 * `America/Argentina/ComodRivadavia`, and under Node even `UTC`. A POSIX TZ
 * string such as `AEST-10` is rejected, because Intl rejects it.
 */
export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    todayLocal(tz, new Date(0));
    return true;
  } catch {
    return false;
  }
}

/**
 * Adds `n` (possibly negative) whole days to a `YYYY-MM-DD` date, using
 * UTC-midnight math so the result never shifts with a local time zone's DST
 * transitions.
 */
export function addDays(ymd: string, n: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + n),
  );
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Days from `oldest` to `newest` (both YYYY-MM-DD), in UTC-midnight math.
 * This is a *difference*, not a calendar-inclusive count: the same date both
 * ways is 0. Shared by every tool that caps a date-range input
 * (`list-activities`, `get-wellness`) so the max-range check has exactly one
 * home; see {@link validateRange} for the inclusive-count version those tools
 * actually want to enforce a cap.
 */
export function daysBetween(oldest: string, newest: string): number {
  const toUtcMs = (ymd: string) => {
    const [year, month, day] = ymd.split("-").map(Number);
    return Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1);
  };
  return Math.round((toUtcMs(newest) - toUtcMs(oldest)) / 86_400_000);
}

/**
 * Monday of the week containing `ymd` (YYYY-MM-DD), in the same UTC-midnight
 * math as {@link addDays}. `getUTCDay()` returns 0 (Sunday) through 6
 * (Saturday); `(dow + 6) % 7` turns that into days-since-Monday. Shared by
 * every tool that buckets activities into Monday-start weeks
 * (`get-athlete-stats`, `get-training-load`) so the week boundary can never
 * drift between them.
 */
export function startOfWeekMonday(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const dow = new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1),
  ).getUTCDay();
  const daysSinceMonday = (dow + 6) % 7;
  return addDays(ymd, -daysSinceMonday);
}

/** First day of the local calendar month containing `ymd`. */
export function startOfMonth(ymd: string): string {
  return `${ymd.slice(0, 7)}-01`;
}

/** 1 January of the local calendar year containing `ymd`. */
export function startOfYear(ymd: string): string {
  return `${ymd.slice(0, 4)}-01-01`;
}

/**
 * True when `ymd` is both `YYYY-MM-DD` shaped and a real calendar date.
 * `Date.UTC` silently rolls an out-of-range month/day forward (e.g.
 * 2026-02-30 becomes 2026-03-02 internally), so a regex-only shape check lets
 * a non-existent date through; this catches that by round-tripping the parsed
 * parts back through `Date.UTC` and checking nothing moved.
 */
export function isValidCalendarDate(ymd: string): boolean {
  if (!YMD_RE.test(ymd)) return false;
  const [year, month, day] = ymd.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Shared calendar-checked date-string schema for every tool date input
 * (`list-activities`' `oldest`/`newest`, `get-wellness`' `date`/`oldest`/`newest`):
 * `YYYY-MM-DD` shape, and a real calendar date (rejects `2026-02-30`). Each
 * call site chains its own `.optional()` and `.describe(...)`.
 */
export const dateInputSchema = z
  .string()
  .regex(YMD_RE, "must be a date in YYYY-MM-DD format")
  .refine(isValidCalendarDate, { message: "must be a real calendar date" });

/**
 * Validates an `oldest`/`newest` pair for a date-range tool input: `oldest`
 * must not be after `newest`, and the *calendar-inclusive* span (both
 * endpoints count, so the same date both ways is 1 day) must not exceed
 * `maxDays`. Returns `null` when the range is valid, or an error carrying the
 * athlete-facing message.
 *
 * Shared by `list-activities` (`maxDays` 366) and `get-wellness` (`maxDays`
 * 90) so the day-count math, and its "N days" wording, match in both tools.
 * `daysBetween` alone is a *difference*, not a count, and undercounts the
 * calendar span by one; comparing it directly against `maxDays` (the
 * previous behaviour) let a range one calendar day longer than advertised
 * through.
 */
export function validateRange(
  oldest: string,
  newest: string,
  maxDays: number,
): { message: string } | null {
  if (oldest > newest) {
    return {
      message: `oldest (${oldest}) is after newest (${newest}). Swap them or drop one to use its default.`,
    };
  }
  const days = daysBetween(oldest, newest) + 1;
  if (days > maxDays) {
    return {
      message: `${oldest} to ${newest} is ${days} days; the max range is ${maxDays} days. Narrow oldest/newest.`,
    };
  }
  return null;
}

/**
 * The last day a look-back window reads (`get-training-load`,
 * `get-fitness-trend` and their app pairs): the caller's `newest`, or today.
 */
export interface WindowEnd {
  /** Last day read, YYYY-MM-DD: `newest`, or today when it is omitted. */
  endDate: string;
  /** Today in the athlete's time zone, YYYY-MM-DD. */
  today: string;
  /** True when `endDate` is today. False for a past window. */
  endsToday: boolean;
}

/**
 * Resolves a look-back window's last day from an optional `newest` and
 * `today` (both YYYY-MM-DD, athlete's time zone). The one home for this
 * rule, so the text tools and the app pairs cannot disagree. A `newest`
 * after today is an error: intervals.icu has no records there, and its
 * wellness rows past today hold a projection from planned workouts
 * (docs/api-notes.md). A `newest` equal to today resolves exactly as an
 * omitted one, so the two calls share requests and cache keys.
 */
export function resolveWindowEnd(
  newest: string | undefined,
  today: string,
): WindowEnd | { error: string } {
  const endDate = newest ?? today;
  if (endDate > today) {
    return {
      error: `newest ${endDate} is after today (${today}). Use today or an earlier date, or leave newest out to end the window today.`,
    };
  }
  return { endDate, today, endsToday: endDate === today };
}
