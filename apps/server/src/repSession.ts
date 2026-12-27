/**
 * Whether an activity is a rep session, from its list row alone: distance,
 * moving time and intervals.icu's `interval_summary`. intervals.icu groups a
 * watch's 1 km or 1 mile auto-laps like reps, so a steady run arrives as
 * "42x 5m26s 167bpm" (#581). `get-training-load` (efficiency), `list-activities`
 * (the `reps:` text), `list-gear` (usage) and `search-wellness-comments`
 * (episodes) all ask here.
 *
 * The row gives no length for a group, so the rule tests whether whole laps
 * account for the run: auto-laps cover all of it, while a session also has
 * recoveries, which intervals.icu leaves out of the summary.
 */
export interface RepSessionRow {
  /** Metres. */
  distance?: number | null;
  /** Seconds. */
  moving_time?: number | null;
  /** Groups as "<count>x <duration> <avg HR>", e.g. "10x 4m57s 175bpm". */
  interval_summary?: string[] | null;
}

/** Auto-lap lengths, m: 1 km and 1 mile. */
const AUTO_LAP_LENGTHS_M = [1000, 1609.344];
/**
 * A group is whole laps from this fraction of the lap time at the run's
 * average speed. A shorter single group is a part lap; a shorter repeated
 * group is reps.
 */
const MIN_WHOLE_LAP = 0.75;
/**
 * Distance the laps may leave over: 40 m per lap, or this fraction of one
 * lap, since a part lap's length is estimated. Reps with a jog or a walk
 * between them leave more.
 */
const MAX_LEFT_PER_LAP_M = 40;
const MAX_LEFT_LAP = 0.15;
/** Least share of the moving time the groups cover when they are auto-laps. */
const MIN_COVERAGE = 0.9;
/**
 * Two or more laps slower than the fastest repeated group by this factor are
 * a warm-up, floats or a cool-down, even when every lap is 1 km. One slow lap
 * is a hill or a stop.
 */
const SLOW_LAP_FACTOR = 1.25;
const MIN_SLOW_LAPS = 2;
/**
 * A smaller difference in pace is a warm-up and cool-down too when the heart
 * rate is this much lower both before and after the fastest repeated group. On
 * one side only it is an easy start, a fast finish or a run that speeds up.
 */
const EASY_LAP_FACTOR = 1.12;
const EASY_LAP_HR = 0.88;
/**
 * The summary gives elapsed times. When the groups run over the moving time by
 * this share of what the slow laps took extra, those laps hold stops.
 */
const STOPPED_SHARE = 0.5;
/**
 * A steady run cut by walk breaks and crossings: at least this many laps, no
 * group over this count, at most this share of the laps in a repeated group,
 * several very short laps (most ladders have 0 or 1), and groups that cover the
 * moving time. Coverage alone proves little: standing rests are not in it.
 */
const BROKEN_RUN_MIN_LAPS = 8;
const BROKEN_RUN_MAX_COUNT = 2;
const BROKEN_RUN_MAX_REPEATED = 0.25;
const BROKEN_RUN_MIN_COVERAGE = 0.95;
const BROKEN_RUN_MIN_SHORT_LAPS = 2;
const BROKEN_RUN_SHORT_LAP_S = 60;

interface Group {
  count: number;
  /** Time of one rep; null when the entry gives none (a swim's "2x 300m"). */
  seconds: number | null;
  /** Average heart rate, when the entry gives one. */
  bpm: number | null;
}

type TimedGroup = Group & { seconds: number };

function parseGroup(entry: string): Group {
  const count = Number.parseInt(entry, 10) || 0;
  const m = /^\s*\d+x\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?(?:\s|$)/.exec(entry);
  const [h = 0, min = 0, s = 0] = (m ?? []).slice(1).map((v) => Number(v ?? 0));
  // "300m" alone is metres; "5m" and "75m30s" are times.
  const isMetres = min >= 60 && !m?.[1] && !m?.[3];
  const seconds = isMetres ? 0 : h * 3600 + min * 60 + s;
  const bpm = Number(/(\d+)bpm\b/.exec(entry)?.[1] ?? 0) || null;
  return { count, seconds: seconds > 0 ? seconds : null, bpm };
}

const lapCount = (groups: Group[]): number =>
  groups.reduce((n, g) => n + g.count, 0);

const coveredSeconds = (groups: TimedGroup[]): number =>
  groups.reduce((s, g) => s + g.count * g.seconds, 0);

/**
 * Whether the laps are uneven stretches of one run, with hardly a repeat and
 * short breaks between.
 */
function isBrokenSteadyRun(groups: TimedGroup[], movingS: number): boolean {
  const laps = lapCount(groups);
  const repeated = groups.filter((g) => g.count > 1);
  const short = groups.filter((g) => g.seconds < BROKEN_RUN_SHORT_LAP_S);
  return (
    laps >= BROKEN_RUN_MIN_LAPS &&
    repeated.every((g) => g.count <= BROKEN_RUN_MAX_COUNT) &&
    lapCount(repeated) <= BROKEN_RUN_MAX_REPEATED * laps &&
    lapCount(short) >= BROKEN_RUN_MIN_SHORT_LAPS &&
    coveredSeconds(groups) >= BROKEN_RUN_MIN_COVERAGE * movingS
  );
}

/** Whether laps of `lapM` metres account for the whole activity. */
function areAutoLaps(
  groups: TimedGroup[],
  distanceM: number,
  movingS: number,
  lapM: number,
): boolean {
  const speed = distanceM / movingS;
  const minWholeS = (MIN_WHOLE_LAP * lapM) / speed;
  const whole = groups.filter((g) => g.seconds >= minWholeS);
  const part = groups.filter((g) => g.seconds < minWholeS);
  if (part.some((g) => g.count > 1)) return false;

  const laps = lapCount(whole);
  const partM = part.reduce((m, g) => m + g.count * g.seconds * speed, 0);
  const leftM = distanceM - laps * lapM - partM;
  const perLapM = MAX_LEFT_PER_LAP_M * laps;
  if (leftM > Math.max(MAX_LEFT_LAP * lapM, perLapM)) return false;
  // Below 0 when a long part lap counted as a whole one.
  if (-leftM > Math.max((1 - MIN_WHOLE_LAP) * lapM, perLapM)) return false;

  const coveredS = coveredSeconds(groups);
  if (coveredS < MIN_COVERAGE * movingS) return false;

  const [fastest] = whole
    .filter((g) => g.count > 1)
    .sort((a, b) => a.seconds - b.seconds);
  if (!fastest) return true;
  // Elapsed over moving time explains the extra time of these laps: stops.
  const holdStops = (laps: TimedGroup[]) =>
    coveredS - movingS >=
    STOPPED_SHARE *
      laps.reduce((s, g) => s + g.count * (g.seconds - fastest.seconds), 0);

  const isEasy = (g: TimedGroup) =>
    g.seconds > EASY_LAP_FACTOR * fastest.seconds &&
    g.bpm !== null &&
    fastest.bpm !== null &&
    g.bpm <= EASY_LAP_HR * fastest.bpm;
  const at = whole.indexOf(fastest);
  const before = whole.slice(0, at).filter(isEasy);
  const after = whole.slice(at + 1).filter(isEasy);
  if (before.length > 0 && after.length > 0) {
    if (!holdStops([...before, ...after])) return false;
  }

  const slow = whole.filter(
    (g) => g.seconds > SLOW_LAP_FACTOR * fastest.seconds,
  );
  return lapCount(slow) < MIN_SLOW_LAPS || holdStops(slow);
}

/**
 * True when the activity has more than one work interval and they are not
 * auto-laps or the uneven stretches of a steady run cut by walk breaks. 1 km
 * or 1 mile reps with standing rests and no warm-up or cool-down look the same
 * as auto-laps in a list row, and read as steady. So do 1 km reps between
 * slightly slower kilometres at a similar heart rate, and a session of 8 or
 * more laps, warm-up and cool-down included, that nearly all differ in time,
 * with 2 or more under 60 s and its recoveries standing or listed.
 * Without a distance, a moving time or a rep time there is nothing to test,
 * so repeated intervals stay reps.
 */
export function isRepSession(row: RepSessionRow): boolean {
  const groups = (row.interval_summary ?? [])
    .map(parseGroup)
    .filter((g) => g.count > 0);
  if (lapCount(groups) < 2) return false;

  const distanceM = row.distance ?? 0;
  const movingS = row.moving_time ?? 0;
  if (distanceM <= 0 || movingS <= 0) return true;
  const timed = groups.filter((g): g is TimedGroup => g.seconds !== null);
  if (timed.length < groups.length) return true;
  if (isBrokenSteadyRun(timed, movingS)) return false;
  return !AUTO_LAP_LENGTHS_M.some((lapM) =>
    areAutoLaps(timed, distanceM, movingS, lapM),
  );
}
