import { type SpeedDisplay } from "@intervals-mcp/data";
import { capitalised } from "@intervals-mcp/ui";
import {
  type ChartSplitRow,
  type ChartSplits,
  type RepsData,
  type SimilarSessions,
} from "./types";

/** The slowest bar still has a visible length. */
const MIN_BAR = 0.3;
/** Speeds spread by less than this share do not fill the scale, so an even
 * run does not read as a wild one. */
const MIN_SPREAD = 0.2;

/** Seconds per km as text, in the format the chart's axis uses. */
export const paceText = (secPerKm: number | null, speed: SpeedDisplay) =>
  secPerKm === null ? "—" : speed.format(secPerKm / 60);

/**
 * Bar length (a share of the track, 0 to 1) for a pace; the faster, the longer. Every value
 * drawn on one scale goes in, so a GAP mark never falls off the track.
 */
export function paceScale(
  paces: readonly (number | null)[],
): (secPerKm: number | null) => number | null {
  const speeds = paces.flatMap((p) => (p !== null && p > 0 ? [1 / p] : []));
  const max = Math.max(...speeds);
  const min = Math.min(...speeds, max * (1 - MIN_SPREAD));
  return (p) => {
    if (p === null || p <= 0 || speeds.length === 0) return null;
    const share = (1 / p - min) / (max - min);
    return MIN_BAR + (1 - MIN_BAR) * Math.min(1, Math.max(0, share));
  };
}

const km = (m: number) => String(Math.round(m / 100) / 10);

/** What is left after the last full km. A km a few cm short is a full one to
 * the server, and ranks as one. */
export const isPartKm = (row: ChartSplitRow) =>
  row.partial && row.endM - row.startM < 1000;

/** "3", "6–10", or "0.6 km" for what is left after the last full km. */
export function splitLabel(row: ChartSplitRow): string {
  const first = Math.floor(row.startM / 1000) + 1;
  if (isPartKm(row)) return `${km(row.distanceM)} km`;
  // A last km can hold a few metres more than 1,000 (the server folds them in).
  const last = row.partial ? km(row.endM) : String(Math.round(row.endM / 1000));
  return String(first) === last ? last : `${first}–${last}`;
}

/** "Km 5", "Km 6–10" or "Last 0.6 km": a split by name. */
export const splitName = (row: ChartSplitRow) =>
  `${isPartKm(row) ? "Last" : "Km"} ${splitLabel(row)}`;

export const signedMetres = (m: number | null) =>
  m === null ? "—" : `${m > 0 ? "+" : ""}${Math.round(m)} m`;

/** What a row says to a screen reader; a value it lacks is left out. */
export function describeSplit(
  row: ChartSplitRow,
  speed: SpeedDisplay,
  mark: string | null,
): string {
  const parts = [
    splitName(row),
    isPartKm(row) ? "partial" : null,
    mark,
    row.paceSecPerKm === null
      ? "no pace"
      : `${paceText(row.paceSecPerKm, speed)} per km`,
    row.gapPaceSecPerKm === null
      ? null
      : `grade-adjusted ${paceText(row.gapPaceSecPerKm, speed)}`,
    row.avgHr === null ? null : `${row.avgHr} bpm`,
    row.elevationChangeM === null
      ? null
      : `elevation ${signedMetres(row.elevationChangeM)}`,
  ];
  return parts.filter(Boolean).join(", ");
}

/** A server clause as a sentence: "rep 5 was 0.8% slower than rep 1". */
export const sentence = (text: string) =>
  `${capitalised(text)}${text.endsWith(".") ? "" : "."}`;

/** What a rep says to a screen reader. */
export function describeRep(
  rep: RepsData["reps"][number],
  speed: SpeedDisplay,
): string {
  return [
    `Rep ${rep.index}`,
    `${rep.distance_m} m`,
    rep.pace_sec_per_km === null
      ? "no pace"
      : `${paceText(rep.pace_sec_per_km, speed)} per km`,
    rep.avg_hr === null ? null : `${rep.avg_hr} bpm`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** "Fastest km 3 (5:01), slowest km 9 (5:40).", or null with under 2 full km. */
export function extremesText(
  splits: ChartSplits,
  speed: SpeedDisplay,
): string | null {
  const { fastest, slowest, rows } = splits;
  if (fastest === null || slowest === null || fastest === slowest) return null;
  const at = (n: number) =>
    `km ${n} (${paceText(rows[n - 1]?.paceSecPerKm ?? null, speed)})`;
  return `Fastest ${at(fastest)}, slowest ${at(slowest)}.`;
}

/** The model-context sentence for the Splits view. */
export function splitsSummary(
  splits: ChartSplits,
  grouped: boolean,
  speed: SpeedDisplay,
): string {
  return [
    `On screen: ${grouped ? "5 km groups" : "one bar per km"}, ${splits.rows.length} km splits.`,
    extremesText(splits, speed),
    splits.verdict,
  ]
    .filter(Boolean)
    .join(" ");
}

/** The model-context sentence for the Reps view. */
export function repsSummary(
  reps: RepsData | null,
  similar: SimilarSessions | null,
  speed: SpeedDisplay,
): string {
  if (!reps) return "On screen: the reps view, still loading or not loaded.";
  return [
    `On screen: ${reps.reps.length} reps, average ${paceText(reps.average_pace_sec_per_km, speed)} per km.`,
    reps.fade && sentence(reps.fade.summary),
    similar &&
      (similar.status === "found"
        ? `Below them, ${similar.sessions.length} earlier sessions with the same reps.`
        : similar.reason),
  ]
    .filter(Boolean)
    .join(" ");
}
