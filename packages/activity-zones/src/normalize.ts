import {
  formatDurationShort,
  formatShortDate,
  formatTime,
  hrZoneRangeText,
  paceBasisLabel,
  paceZoneRangeText,
  speedDisplay,
  zoneIntensity,
} from "@intervals-mcp/data";
import { type ActivityZonesData, type ZoneBucket, type ZoneSet } from "./types";

/** One list row per zone bucket. */
export interface ZoneRow {
  label: string;
  /** "up to 120 bpm", "176-197 bpm", "400+ W" or "4:52-5:08 /km". */
  range: string;
  /** "30:00". */
  time: string;
  /** "45%". */
  share: string;
  /** Length of the bar, 0 to 1 of the zone with the most time. */
  barShare: number;
  intensity: "easy" | "moderate" | "hard";
}

export function formatZoneRange(
  bucket: ZoneBucket,
  { type, unit }: Pick<ZoneSet, "type" | "unit">,
  activityType: string,
): string {
  if (type === "pace") {
    return paceZoneRangeText(bucket, speedDisplay(activityType));
  }
  if (bucket.max == null) return `${bucket.min}+ ${unit}`;
  return type === "heartrate"
    ? hrZoneRangeText({ min: bucket.min, max: bucket.max }, ` ${unit}`)
    : `${bucket.min}–${bucket.max} ${unit}`;
}

/**
 * A share as the card prints it: whole percents, as the intensity bar above
 * the rows has them.
 */
export function formatShare(pct: number): string {
  return pct > 0 && pct < 0.5 ? "<1%" : `${Math.round(pct)}%`;
}

export function buildZoneRows(set: ZoneSet, activityType: string): ZoneRow[] {
  const most = Math.max(...set.buckets.map((bucket) => bucket.seconds));
  return set.buckets.map((bucket, i) => ({
    label: `Z${bucket.zone}`,
    range: formatZoneRange(bucket, set, activityType),
    time: formatTime(bucket.seconds),
    share: formatShare(bucket.pct),
    barShare: most > 0 ? bucket.seconds / most : 0,
    intensity: zoneIntensity(i + 1),
  }));
}

export const ZONE_SET_NAMES = {
  heartrate: "Heart rate",
  power: "Power",
  pace: "Pace",
} as const;

const basisSuffix = (set: ZoneSet) =>
  set.basis ? ` (${paceBasisLabel(set.basis)})` : "";

/** A zone set's name for summaries: "Heart rate", "Pace (GAP)". */
export function zoneSetLabel(set: ZoneSet): string {
  return ZONE_SET_NAMES[set.type] + basisSuffix(set);
}

/** The same inside a sentence: "heart rate zones", "pace zones (GAP)". */
export function zoneSetPhrase(set: ZoneSet): string {
  return `${ZONE_SET_NAMES[set.type].toLowerCase()} zones${basisSuffix(set)}`;
}

/** What the card shows: "Heart rate zones", "Pace zones (GAP)". */
export function zoneSetTitle(set: ZoneSet): string {
  return `${ZONE_SET_NAMES[set.type]} zones${basisSuffix(set)}`;
}

/**
 * "Run · 12 Jul · 1h 07m in heart rate zones". It names the set because the
 * pills are there only when the activity has two, and it has no set when
 * there is none to show.
 */
export function buildZonesSubtitle(
  data: Pick<ActivityZonesData, "type" | "date">,
  set?: ZoneSet,
): string {
  const time =
    set && `${formatDurationShort(set.totalSeconds)} in ${zoneSetPhrase(set)}`;
  return [data.type, formatShortDate(data.date), time]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The no-data line. When the server dropped heart rate zones for a known
 * reason, `hrZoneWarning` gives it in the words the text tools print.
 * Otherwise the app knows no reason, so the line gives none. A "no sensor"
 * claim would often be false: power zones are always dropped for now.
 */
export function buildEmptyMessage(
  data: Pick<ActivityZonesData, "hrZoneWarning">,
): string {
  const message = "No zone data to show for this activity.";
  return data.hrZoneWarning ? `${message} ${data.hrZoneWarning}` : message;
}
