export function formatTime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${String(hrs)}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** How much of the year a short date carries, if any. */
export type ShortDateYear = "none" | "full";

/**
 * "5 Jan" or "5 Jan 2026". Reads the leading `YYYY-MM-DD` as
 * written and ignores any time or offset after it, so the label is the day
 * the string names. It never builds a `Date`. `new Date` reads a date-time
 * with no offset (intervals.icu's `start_date_local`) as the viewer's local
 * time, so the day could shift with the viewer's time zone. Month names are
 * hardcoded, so labels, and the tests that assert them, do not depend on
 * the runtime locale either.
 *
 * The year has four digits or is left out: "1 Jun 26" reads as two days.
 * Chart axis labels want no year until the range crosses one; screen-reader
 * narration always has it ("full").
 */
export function formatShortDate(
  iso: string,
  year: ShortDateYear = "none",
): string {
  const month = MONTHS[Number(iso.slice(5, 7)) - 1];
  const day = `${Number(iso.slice(8, 10))} ${month}`;
  return year === "none" ? day : `${day} ${iso.slice(0, 4)}`;
}

/**
 * Coarse duration for summary tiles and tooltips: "3m", "45m", "1h 05m",
 * "3h". Minutes are dropped entirely when they round to zero, and padded to
 * two digits otherwise so sibling cards line up.
 */
export function formatDurationShort(seconds: number): string {
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

export function formatDistance(metres: number): string {
  return `${Math.round(metres)}m`;
}

/** "5:16": minutes and seconds, as the text tools and the chat write a pace. */
export function formatPace(minPerUnit: number): string {
  const seconds = Math.round(minPerUnit * 60);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * "9.98 km": one activity, two decimals. A total over several is too long a
 * number for that, so it passes 1: "42.3 km".
 */
export function formatKm(metres: number, decimals: 1 | 2 = 2): string {
  return `${(metres / 1000).toFixed(decimals)} km`;
}

/**
 * Below this speed a sample reads as stopped: a pace derived from it is a
 * nonsense number ("41:40 /km"), so pace sports draw it as a gap. Speed in
 * km/h needs no such floor, since 0 km/h is a true reading.
 */
export const MIN_MOVING_SPEED_MPS = 0.3;

/**
 * "6 weeks" for a whole number of weeks ("1 week" for 7 days), else
 * "30 days". The one home for a day window's label, so the server's
 * `view-cadence-trends` text and the cadence app's subtitle agree.
 */
export function windowLabel(days: number): string {
  if (days % 7 !== 0) return `${days} days`;
  const weeks = days / 7;
  return weeks === 1 ? "1 week" : `${weeks} weeks`;
}

/** What changes how a card reads today; `care` when data is missing. */
export interface CardNotice {
  text: string;
  level: "info" | "care";
}

/** The card's answer in one sentence, written by the server. */
export interface CardTakeaway {
  text: string;
  /** `care` for a fact that needs attention, such as a volume spike. */
  level: "info" | "care";
}

/**
 * True for a past window (`newest` before today, #80). Older payloads carry
 * no `endsToday`, and read as today. The one rule the training-load and
 * fitness-trend cards read for a window that ends before today.
 */
export function isPastWindow(data: { endsToday?: boolean }): boolean {
  return data.endsToday === false;
}

/**
 * "Last 84 days", or "84 days to 12 Apr 2026" for a look-back that ends on
 * a past day (`pastEndDate`, YYYY-MM-DD; the year is spelled out). The one
 * home for the subtitle the training-load and fitness-trend cards show with
 * no data, so a past window never reads as recent in either (#80).
 */
export function lookbackLabel(days: number, pastEndDate?: string): string {
  const span = `${days} day${days === 1 ? "" : "s"}`;
  return pastEndDate
    ? `${span} to ${formatShortDate(pastEndDate, "full")}`
    : `Last ${span}`;
}
