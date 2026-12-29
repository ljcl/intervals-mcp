import {
  formatShortDate,
  isRunning,
  smooth,
  windowLabel,
  type ZoneStat,
} from "@intervals-mcp/data";
import { type Stat } from "@intervals-mcp/ui";
import {
  type CadenceTrendData,
  COMPARISON_COLORS,
  type OverlayPoint,
  type OverlayRunStatus,
  type OverlayStreamData,
  type OverlayXMode,
  type RunStreamState,
  type RunSummary,
  type ViewId,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "18 runs · last 6 weeks" — the header subtitle. Counts the feed's runs,
 * which already leave out cadence-less ones (`excludedNoCadence`).
 */
export function buildCadenceSubtitle(runCount: number, days: number): string {
  const runLabel = `${runCount} ${runCount === 1 ? "run" : "runs"}`;
  return `${runLabel} · last ${windowLabel(days)}`;
}

/**
 * The day (UTC timestamp) after which a run is in the later half of the
 * window. Whole days, the viewer's today against each run's own calendar date,
 * so the split does not change with the time of day.
 */
export function laterHalfStart(days: number, now = Date.now()): number {
  const local = new Date(now);
  const today = Date.UTC(
    local.getFullYear(),
    local.getMonth(),
    local.getDate(),
  );
  return today - (days / 2) * DAY_MS;
}

/** True for a run in the later half that {@link laterHalfStart} opens. */
export function isLaterHalf(run: Pick<RunSummary, "date">, start: number) {
  return dayTimestamp(run.date) > start;
}

/**
 * Compute summary stats: the all-runs average (the text tool's "Average
 * cadence"), each half-window's average, and their delta, null when either
 * half has no runs. `now` is injectable so tests are deterministic.
 */
export function computeSummaryStats(
  activities: RunSummary[],
  days: number,
  now = Date.now(),
): {
  average: number;
  currentAvg: number;
  previousAvg: number;
  delta: number | null;
  runCount: number;
} {
  const start = laterHalfStart(days, now);
  const withCadence = activities.filter((a) => a.averageCadence > 0);
  const recent = withCadence.filter((a) => isLaterHalf(a, start));
  const older = withCadence.filter((a) => !isLaterHalf(a, start));

  const avg = (arr: RunSummary[]) =>
    arr.length > 0
      ? Math.round(arr.reduce((s, a) => s + a.averageCadence, 0) / arr.length)
      : 0;

  const currentAvg = avg(recent);
  const previousAvg = avg(older);
  return {
    average: avg(withCadence),
    currentAvg,
    previousAvg,
    delta:
      recent.length > 0 && older.length > 0 ? currentAvg - previousAvg : null,
    runCount: activities.length,
  };
}

/** The two halves of the window by name: "Last 3 weeks", "the 3 weeks before". */
export function halfLabels(days: number): { later: string; earlier: string } {
  const later = Math.ceil(days / 2);
  const name = (n: number) => windowLabel(n).replace(/^1 /, "");
  return {
    later: `Last ${name(later)}`,
    earlier: `the ${name(days - later)} before`,
  };
}

/**
 * The card's numbers. A change has no good or bad colour: cadence rises with
 * pace, so more is not better by itself. A number that needs runs the window
 * does not have is left out.
 */
export function buildStats(
  {
    average,
    currentAvg,
    previousAvg,
    delta,
  }: ReturnType<typeof computeSummaryStats>,
  days: number,
  slope: number | null,
): Stat[] {
  if (average <= 0) return [];
  const stats: Stat[] = [];
  if (delta !== null) {
    stats.push({
      label: halfLabels(days).later,
      value: String(currentAvg),
      unit: "spm",
      lead: true,
      delta: {
        text:
          delta === 0
            ? "same as before"
            : `${delta > 0 ? "+" : ""}${delta} spm, was ${previousAvg}`,
      },
    });
  }
  stats.push({
    label: "Average",
    value: String(average),
    unit: "spm",
    lead: delta === null,
  });
  if (slope !== null) {
    // Spm per min/km: a faster pace is a smaller number, so the sign turns.
    const gain = Math.round(-slope * 10) / 10 || 0;
    stats.push({
      label: "Per 1:00 /km faster",
      value: `${gain > 0 ? "+" : ""}${gain}`,
      unit: "spm",
    });
  }
  return stats;
}

/** The two halves for the model, which cannot see the card's numbers. */
export function halvesText(
  { currentAvg, previousAvg, delta }: ReturnType<typeof computeSummaryStats>,
  days: number,
): string | null {
  if (delta === null) return null;
  const { later, earlier } = halfLabels(days);
  return `${later}: ${currentAvg} spm on average, against ${previousAvg} spm in ${earlier}.`;
}

/** The newest run that the comparison can draw. */
export function newestRunId(runs: readonly RunSummary[]): string | null {
  let newest: RunSummary | null = null;
  for (const run of runs) {
    if (run.averageCadence <= 0) continue;
    if (!newest || dayTimestamp(run.date) > dayTimestamp(newest.date))
      newest = run;
  }
  return newest?.id ?? null;
}

/** "A", "A and B", "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

const countRuns = (n: number) => `${n} run${n === 1 ? "" : "s"}`;

/** "Left out: 2 runs with no cadence, 1 run under 1 km.", or null for none. */
export function leftOutText(
  data: Pick<
    CadenceTrendData,
    "excludedNoCadence" | "excludedShort" | "noPaceCount"
  >,
  view: ViewId,
): string | null {
  const parts = [
    data.excludedNoCadence &&
      `${countRuns(data.excludedNoCadence)} with no cadence`,
    data.excludedShort && `${countRuns(data.excludedShort)} under 1 km`,
    view === "pace" &&
      data.noPaceCount &&
      `${countRuns(data.noPaceCount)} with no pace`,
  ].filter(Boolean);
  return parts.length > 0 ? `Left out: ${parts.join(", ")}.` : null;
}

/** Why the card has no run to show. */
export function emptyText(data: CadenceTrendData): string {
  const window = `the last ${windowLabel(data.days)}`;
  const leftOut = leftOutText(data, "trend");
  if (data.excludedNoCadence)
    return `Nothing to show from ${window}. ${leftOut} Cadence needs a watch or a foot pod that records it.`;
  return [`No runs with cadence in ${window}.`, leftOut]
    .filter(Boolean)
    .join(" ");
}

/** Whose zones the rows are, beside their heading. */
export function zoneSourceText(
  source: CadenceTrendData["paceZoneSource"],
): string {
  switch (source) {
    case "athlete":
      return "your Run pace zones";
    case "default":
      return "fixed zones: no threshold pace in your Run settings";
    case "unavailable":
      return "fixed zones: your Run settings could not be read";
    default:
      return "fixed zones";
  }
}

/**
 * The zones that hold a run, slowest first, and the names of the empty ones.
 * The athlete's zones come slowest first and the fixed ones fastest first; the
 * rows follow the pace, as the chart above them does from left to right.
 */
export function paceZoneRows(stats: readonly ZoneStat[]): {
  rows: ZoneStat[];
  empty: string[];
} {
  const slowFirst = [...stats].sort(
    (a, b) => (b.zone.minPace ?? -1) - (a.zone.minPace ?? -1),
  );
  return {
    rows: slowFirst.filter((s) => s.count > 0),
    empty: slowFirst
      .filter((s) => s.count === 0)
      .map((s) => shortZoneLabel(s.zone.label)),
  };
}

/** "Zone 5a" reads "Z5a", so that a row fits a phone. */
export function shortZoneLabel(label: string): string {
  return label.replace(/^zone\s*/i, "Z");
}

/**
 * A run's day as a UTC timestamp, read from the leading YYYY-MM-DD so the
 * viewer's time zone cannot move it.
 */
export function dayTimestamp(date: string): number {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

/**
 * Runs grouped by calendar day (`dayTimestamp`), each day's in the order
 * given. The trend's day axis draws a day's runs at one x, so its tooltip
 * reads the whole day from here.
 */
export function runsByDay<T extends Pick<RunSummary, "date">>(
  runs: readonly T[],
): Map<number, T[]> {
  const byDay = new Map<number, T[]>();
  for (const run of runs) {
    const day = dayTimestamp(run.date);
    const list = byDay.get(day);
    if (list) list.push(run);
    else byDay.set(day, [run]);
  }
  return byDay;
}

/** Days the trend's rolling average reaches back, the run's own day included. */
export const TREND_WINDOW_DAYS = 14;

/** One run's point on the trend's rolling-average line. */
export interface TrendAveragePoint {
  id: string;
  date: string;
  /** Mean cadence over the window; null when no run in it has cadence. */
  cadence: number | null;
  /**
   * Which unbroken stretch of line the point belongs to. It goes up by one
   * after a break of more than `windowDays` between consecutive runs, where
   * the line stops instead of joining the runs either side.
   */
  segment: number;
}

/**
 * Trailing rolling average of cadence by time, not run count: each run
 * averages every run whose UTC day (`dayTimestamp`) falls in the
 * `windowDays` days up to and including its own, ignoring cadence of 0 or
 * below. Runs on one day share a window, so they share an average. Sorted
 * oldest first, keeping the given order within a day.
 */
export function timeRollingAverage(
  runs: readonly RunSummary[],
  windowDays: number,
): TrendAveragePoint[] {
  const sorted = [...runs].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );
  const days = sorted.map((r) => dayTimestamp(r.date));
  const reach = (windowDays - 1) * DAY_MS;
  let segment = 0;
  return sorted.map((run, i) => {
    const day = days[i]!;
    if (i > 0 && day - days[i - 1]! > windowDays * DAY_MS) segment += 1;
    let sum = 0;
    let count = 0;
    sorted.forEach((other, j) => {
      const otherDay = days[j]!;
      if (otherDay > day || otherDay < day - reach) return;
      if (other.averageCadence <= 0) return;
      sum += other.averageCadence;
      count += 1;
    });
    return {
      id: run.id,
      date: run.date,
      cadence: count > 0 ? Math.round(sum / count) : null,
      segment,
    };
  });
}

/** At most this many intervals between trend axis ticks, so five ticks. */
const TREND_TICK_INTERVALS = 4;

/**
 * X-axis domain and ticks for the trend timeline, every tick on a UTC day
 * boundary. Left to Recharts, the axis ticks every run's x, so two runs on
 * one day repeat its label and the ticks space unevenly (#145). These step
 * whole days, `ceil(span / 4)` at a time, from the first run's day to the
 * last. When every run falls on one day the span is empty, so it
 * widens by a day each side with one tick on the day.
 */
export function trendTimeAxis(timestamps: number[]): {
  domain: [number, number];
  ticks: number[];
} {
  const first = Math.floor(Math.min(...timestamps) / DAY_MS) * DAY_MS;
  const last = Math.max(...timestamps);
  if (last - first < DAY_MS) {
    return { domain: [first - DAY_MS, first + DAY_MS], ticks: [first] };
  }
  const spanDays = Math.floor((last - first) / DAY_MS);
  const step = Math.ceil(spanDays / TREND_TICK_INTERVALS) * DAY_MS;
  const ticks: number[] = [];
  for (let tick = first; tick <= last; tick += step) ticks.push(tick);
  return { domain: [first, last], ticks };
}

/**
 * The pace axis, in minutes per km: ticks on whole steps of 15 s, 30 s, or
 * 1, 2 or 5 minutes. Recharts divides in decimals, which gives 5:51 and 5:12.
 */
export function paceAxis(paces: readonly number[]): {
  domain: [number, number];
  ticks: number[];
} {
  const fastest = Math.min(...paces);
  const slowest = Math.max(...paces);
  const step = [0.25, 0.5, 1, 2].find((s) => (slowest - fastest) / s <= 4) ?? 5;
  const first = Math.floor(fastest / step);
  const last = Math.max(Math.ceil(slowest / step), first + 1);
  const ticks = Array.from(
    { length: last - first + 1 },
    (_, i) => (first + i) * step,
  );
  return { domain: [first * step, last * step], ticks };
}

/** The axis label of a day: with the year once the window is near one long. */
export function trendTickLabel(ts: number, domain: [number, number]): string {
  return formatShortDate(
    new Date(ts).toISOString(),
    domain[1] - domain[0] > 300 * DAY_MS ? "full" : "none",
  );
}

/** Convert raw stream data to overlay points for a single run */
export function toOverlayPoints(data: OverlayStreamData): OverlayPoint[] {
  const { streams } = data;
  const timeArr = streams.time ?? [];
  const distArr = streams.distance ?? [];
  const cadenceArr = streams.cadence ?? [];
  const len = timeArr.length;
  const running = isRunning(data.activityType);
  const points: OverlayPoint[] = [];

  for (let i = 0; i < len; i += 1) {
    const point: OverlayPoint = {
      distance: (distArr[i] ?? 0) / 1000,
      time: (timeArr[i] ?? 0) / 60,
    };
    if (cadenceArr[i] != null) {
      point.cadence = running ? cadenceArr[i]! * 2 : cadenceArr[i]!;
    }
    points.push(point);
  }
  return points;
}

/**
 * Split a run's points into contiguous segments of defined cadence, breaking
 * at each null/missing reading. A gap between segments stays a gap: the
 * grid never interpolates across it.
 */
function cadenceSegments(
  points: OverlayPoint[],
  xMode: OverlayXMode,
): Array<Array<{ x: number; y: number }>> {
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  for (const p of points) {
    if (p.cadence !== undefined) {
      current.push({
        x: xMode === "distance" ? p.distance : p.time,
        y: p.cadence,
      });
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

/**
 * Resample each run's cadence onto a shared x grid via linear interpolation,
 * producing one merged Recharts dataset with a `cadence_<id>` key per run.
 * Every run keeps its own x values (runs at different speeds stay aligned),
 * and grid points beyond a run's extent are left undefined so its line ends
 * there instead of flat-lining out to the longest run.
 */
export function resampleOverlayRuns(
  runs: Array<{ id: string; points: OverlayPoint[] }>,
  xMode: OverlayXMode,
  gridSize = 500,
): Array<Record<string, number | undefined>> {
  const series = runs.map((run) => ({
    key: `cadence_${run.id}`,
    segments: cadenceSegments(run.points, xMode),
  }));

  const maxX = Math.max(
    0,
    ...series.map((s) =>
      s.segments.length > 0
        ? s.segments[s.segments.length - 1]![
            s.segments[s.segments.length - 1]!.length - 1
          ]!.x
        : 0,
    ),
  );
  if (maxX <= 0 || gridSize < 1) return [];

  // One ascending {segment, point} cursor per series: the grid ascends too,
  // so this stays O(points + grid) instead of O(points * grid).
  const cursors = series.map(() => ({ seg: 0, pt: 0 }));
  const rows: Array<Record<string, number | undefined>> = [];

  for (let g = 0; g <= gridSize; g += 1) {
    const x = (maxX * g) / gridSize;
    const row: Record<string, number | undefined> = { x };

    series.forEach((s, si) => {
      const segs = s.segments;
      if (segs.length === 0) return;
      const cursor = cursors[si]!;

      // Advance to the segment that could contain x (or the last one).
      while (
        cursor.seg < segs.length - 1 &&
        x > segs[cursor.seg]![segs[cursor.seg]!.length - 1]!.x
      ) {
        cursor.seg += 1;
        cursor.pt = 0;
      }

      const pts = segs[cursor.seg]!;
      // Outside every segment (before the first, or inside a gap between
      // segments): leave undefined so the line breaks or hasn't started.
      if (x < pts[0]!.x || x > pts[pts.length - 1]!.x) return;

      let i = cursor.pt;
      while (i < pts.length - 1 && pts[i + 1]!.x < x) i += 1;
      cursor.pt = i;

      const a = pts[i]!;
      const b = pts[Math.min(i + 1, pts.length - 1)]!;
      row[s.key] =
        b.x === a.x ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    });

    rows.push(row);
  }

  return rows;
}

const smoothedOverlays = new WeakMap<OverlayStreamData, OverlayPoint[]>();

/**
 * A loaded run's overlay points, smoothed with a 30-sample moving average.
 * Cached per stream object: the fetch store hands out a new map on every
 * update (another run's progress tick too), but a loaded run keeps its
 * `data` object, so each stream is smoothed once.
 */
export function overlayPoints(data: OverlayStreamData): OverlayPoint[] {
  let points = smoothedOverlays.get(data);
  if (!points) {
    points = smooth(toOverlayPoints(data), ["cadence"], 30);
    smoothedOverlays.set(data, points);
  }
  return points;
}

/**
 * Overlay colour per selected run, by selection order. Colours never depend
 * on which streams have loaded, so a run keeps its colour as others arrive.
 */
export function assignOverlayColors(
  selectedIds: Iterable<string>,
): Map<string, string> {
  const colors = new Map<string, string>();
  let i = 0;
  for (const id of selectedIds) {
    colors.set(id, COMPARISON_COLORS[i % COMPARISON_COLORS.length]!);
    i += 1;
  }
  return colors;
}

/**
 * A selected run's display name: its date is added only when another
 * selected run shares the name, so two "Long Run"s can be told apart.
 */
export function overlayRunLabel(
  run: Pick<RunSummary, "id" | "name" | "date">,
  selected: ReadonlyArray<Pick<RunSummary, "id" | "name">>,
): string {
  const shared = selected.some(
    (other) => other.id !== run.id && other.name === run.name,
  );
  return shared
    ? `${run.name} · ${formatShortDate(run.date, "full")}`
    : run.name;
}

/**
 * One selected run's place in the overlay, from its stream fetch and the
 * legend. The overlay draws from the same reading, and the `set-view` reply
 * and context summary claim only what it says is drawn. A run with no fetch
 * yet counts as loading: its request goes out once the overlay mounts.
 */
export function overlayRunStatus(
  state: RunStreamState | undefined,
  hidden: boolean,
): OverlayRunStatus {
  if (!state || state.loading) return "loading";
  if (state.error != null) return "failed";
  if (state.noStreams) return "noStreams";
  if (!state.points) return "loading";
  return hidden ? "hidden" : "drawn";
}
