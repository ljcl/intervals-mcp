/**
 * Groups the days that mention a niggle into episodes and sums the training
 * before each one (#632), for `search-wellness-comments` with `episodes`.
 * Pure: the tool finds the mentions and reads the activities.
 *
 * The figures stand side by side. There is no ratio, threshold or cause here:
 * the one volume-spike rule is `computeWeekWarnings` in `trainingLoad.ts`.
 */
import { round } from "./formatters";
import { type IntervalsActivity } from "./intervalsClient";
import { isRepSession } from "./repSession";
import { addDays, daysBetween } from "./utils/localDate";
import { isPaceActivity } from "./utils/running";

/** This many days in a row with no mention end an episode. */
export const EPISODE_GAP_DAYS = 14;
/** The days before a start that `before` sums. */
const BEFORE_DAYS = 14;
/** The days before those, two spans of BEFORE_DAYS that are averaged. */
const EARLIER_SPANS = 2;
/** How far before the first day searched the activities must reach. */
export const EPISODE_LOOKBACK_DAYS = BEFORE_DAYS * (1 + EARLIER_SPANS);
/** The newest episodes a result holds. */
const MAX_EPISODES = 5;
/** intervals.icu's type for a gym strength session. */
const STRENGTH_TYPE = "WeightTraining";

export interface NiggleMention {
  date: string;
  source: "wellness_comment" | "run_description";
  text: string;
  /** Set for a run description. */
  activity_id: string | null;
  injury: number | null;
  soreness: number | null;
}

/** Sums over one span of days, or the average of two. */
interface TrainingFigures {
  run_km: number;
  run_days: number;
  longest_run_km: number;
  climb_m: number;
  rep_sessions: number;
  strength_sessions: number;
}

type TrainingSpan = TrainingFigures & { oldest: string; newest: string };

export interface NiggleEpisode {
  first_mention: string;
  last_mention: string;
  /** Days with a mention. */
  days_mentioned: number;
  worst_injury: number | null;
  /** True when the search starts too near the first mention to know. */
  may_start_earlier: boolean;
  before: TrainingSpan & { gear_first_used: string[] };
  earlier_average: TrainingSpan;
  /** Newest first: the first mention and the newest ones. */
  mentions: NiggleMention[];
  mentions_left_out: number;
}

export interface NiggleEpisodes {
  gap_days: number;
  episode_count: number;
  episodes_left_out: number;
  activities_oldest: string;
  strava_unchecked: number;
  /** For the newest episode; null with no episode. */
  since_last_mention: { days: number; run_km: number } | null;
  episodes: NiggleEpisode[];
}

const dayOf = (a: IntervalsActivity) => a.start_date_local.slice(0, 10);
const isRun = (a: IntervalsActivity) => isPaceActivity(a.type ?? "");
const kmOf = (a: IntervalsActivity) => (a.distance ?? 0) / 1000;
const total = (
  rows: IntervalsActivity[],
  of: (a: IntervalsActivity) => number,
) => rows.reduce((sum, a) => sum + of(a), 0);

function between(
  activities: IntervalsActivity[],
  oldest: string,
  newest: string,
): IntervalsActivity[] {
  return activities.filter((a) => dayOf(a) >= oldest && dayOf(a) <= newest);
}

function figures(rows: IntervalsActivity[]): TrainingFigures {
  const runs = rows.filter(isRun);
  return {
    run_km: total(runs, kmOf),
    run_days: new Set(runs.map(dayOf)).size,
    longest_run_km: Math.max(0, ...runs.map(kmOf)),
    climb_m: total(runs, (a) => a.total_elevation_gain ?? 0),
    rep_sessions: runs.filter(isRepSession).length,
    strength_sessions: rows.filter((a) => a.type === STRENGTH_TYPE).length,
  };
}

function roundFigures(f: TrainingFigures): TrainingFigures {
  return {
    run_km: round(f.run_km, 1),
    run_days: round(f.run_days, 1),
    longest_run_km: round(f.longest_run_km, 1),
    climb_m: Math.round(f.climb_m),
    rep_sessions: round(f.rep_sessions, 1),
    strength_sessions: round(f.strength_sessions, 1),
  };
}

function meanFigures(spans: TrainingFigures[]): TrainingFigures {
  const mean = (key: keyof TrainingFigures) =>
    spans.reduce((sum, s) => sum + s[key], 0) / spans.length;
  return {
    run_km: mean("run_km"),
    run_days: mean("run_days"),
    longest_run_km: mean("longest_run_km"),
    climb_m: mean("climb_m"),
    rep_sessions: mean("rep_sessions"),
    strength_sessions: mean("strength_sessions"),
  };
}

/** The training before a start: the 14 days, and the 4 weeks before those. */
function trainingBefore(
  start: string,
  activities: IntervalsActivity[],
): Pick<NiggleEpisode, "before" | "earlier_average"> {
  const span = (n: number) => ({
    oldest: addDays(start, -BEFORE_DAYS * (n + 1)),
    newest: addDays(start, -BEFORE_DAYS * n - 1),
  });
  const recent = span(0);
  const rows = between(activities, recent.oldest, recent.newest);
  const usedEarlier = new Set(
    activities.filter((a) => dayOf(a) < recent.oldest).map((a) => a.gear?.id),
  );
  const gear = new Set(rows.flatMap((a) => (a.gear?.id ? [a.gear.id] : [])));

  const earlier = Array.from({ length: EARLIER_SPANS }, (_, i) => span(i + 1));
  return {
    before: {
      ...recent,
      ...roundFigures(figures(rows)),
      gear_first_used: [...gear].filter((id) => !usedEarlier.has(id)),
    },
    earlier_average: {
      oldest: earlier.at(-1)?.oldest ?? recent.oldest,
      newest: earlier[0]?.newest ?? recent.newest,
      ...roundFigures(
        meanFigures(
          earlier.map((s) => figures(between(activities, s.oldest, s.newest))),
        ),
      ),
    },
  };
}

/** Mentions in runs of days, newest run first; each group is newest first. */
function groupMentions(mentions: NiggleMention[]): NiggleMention[][] {
  const groups: NiggleMention[][] = [];
  const sorted = [...mentions].sort((a, b) => b.date.localeCompare(a.date));
  for (const mention of sorted) {
    const group = groups.at(-1);
    const later = group?.at(-1);
    // Days strictly between the two mentions.
    if (
      group &&
      later &&
      daysBetween(mention.date, later.date) - 1 < EPISODE_GAP_DAYS
    )
      group.push(mention);
    else groups.push([mention]);
  }
  return groups;
}

/**
 * Builds the episodes. `activities` must reach {@link EPISODE_LOOKBACK_DAYS}
 * before `oldest`, the first day searched for mentions.
 */
export function buildNiggleEpisodes(
  mentions: NiggleMention[],
  activities: IntervalsActivity[],
  { oldest, newest }: { oldest: string; newest: string },
): NiggleEpisodes {
  const readable = activities.filter((a) => a.source !== "STRAVA");
  const groups = groupMentions(mentions);
  const episodes = groups.slice(0, MAX_EPISODES).map((group): NiggleEpisode => {
    const first = group.at(-1)?.date ?? oldest;
    const injuries = group.flatMap((m) => (m.injury != null ? [m.injury] : []));
    return {
      first_mention: first,
      last_mention: group[0]?.date ?? newest,
      days_mentioned: new Set(group.map((m) => m.date)).size,
      worst_injury: injuries.length > 0 ? Math.max(...injuries) : null,
      may_start_earlier: daysBetween(oldest, first) < EPISODE_GAP_DAYS,
      ...trainingBefore(first, readable),
      mentions: group,
      mentions_left_out: 0,
    };
  });
  const last = episodes[0]?.last_mention;
  return {
    gap_days: EPISODE_GAP_DAYS,
    episode_count: groups.length,
    episodes_left_out: groups.length - episodes.length,
    activities_oldest: addDays(oldest, -EPISODE_LOOKBACK_DAYS),
    strava_unchecked: activities.length - readable.length,
    since_last_mention: last
      ? {
          days: daysBetween(last, newest),
          run_km: round(
            total(
              between(readable, addDays(last, 1), newest).filter(isRun),
              kmOf,
            ),
            1,
          ),
        }
      : null,
    episodes,
  };
}

/** The most mentions any one episode has. */
export function mostMentions(result: NiggleEpisodes): number {
  return Math.max(0, ...result.episodes.map((e) => e.mentions.length));
}

/**
 * Each episode with at most `max` mentions (2 or more): the newest ones and
 * the first, which says how it began.
 */
export function limitMentions(
  result: NiggleEpisodes,
  max: number,
): NiggleEpisodes {
  const keep = Math.max(2, max);
  return {
    ...result,
    episodes: result.episodes.map((e) =>
      e.mentions.length <= keep
        ? e
        : {
            ...e,
            mentions: [
              ...e.mentions.slice(0, keep - 1),
              ...e.mentions.slice(-1),
            ],
            mentions_left_out: e.mentions.length - keep,
          },
    ),
  };
}

function formatFigures(f: TrainingFigures): string {
  return [
    `${f.run_km} km on ${f.run_days} run days`,
    `longest ${f.longest_run_km} km`,
    `climb ${f.climb_m} m`,
    `${f.rep_sessions} rep sessions`,
    `${f.strength_sessions} strength sessions`,
  ].join(", ");
}

function formatMention(m: NiggleMention): string {
  const scores = [
    m.injury != null ? `injury ${m.injury}` : "",
    m.soreness != null ? `soreness ${m.soreness}` : "",
  ].filter(Boolean);
  const source = m.activity_id ? `run ${m.activity_id}` : "wellness";
  return `  ${m.date} (${[source, ...scores].join(", ")}): ${m.text.replace(/\s+/g, " ").trim()}`;
}

function formatEpisode(e: NiggleEpisode, activitiesOldest: string): string {
  const gear = e.before.gear_first_used;
  return [
    `${e.first_mention} to ${e.last_mention}: mentioned on ${e.days_mentioned} ${e.days_mentioned === 1 ? "day" : "days"}, ${e.worst_injury != null ? `worst injury score ${e.worst_injury} of 4` : "no injury score logged"}`,
    ...(e.may_start_earlier
      ? [
          "  The search starts close to the first mention, so this can have started earlier. Search from an older date to be sure.",
        ]
      : []),
    `  14 days before (${e.before.oldest} to ${e.before.newest}): ${formatFigures(e.before)}`,
    `  Average 14 days of the 4 weeks before that (${e.earlier_average.oldest} to ${e.earlier_average.newest}): ${formatFigures(e.earlier_average)}`,
    ...(gear.length > 0
      ? [
          `  Gear with its first use in those 14 days (activities read from ${activitiesOldest}): ${gear.join(", ")}`,
        ]
      : []),
    ...e.mentions.map(formatMention),
    ...(e.mentions_left_out > 0
      ? [`  ${e.mentions_left_out} more mentions between these are not shown.`]
      : []),
  ].join("\n");
}

/** The episodes as text, newest first, with what they can and cannot show. */
export function formatNiggleEpisodes(r: NiggleEpisodes): string {
  if (r.episodes.length === 0) return "No episodes.";
  const lines = [
    `${r.episode_count} ${r.episode_count === 1 ? "episode" : "episodes"}, newest first. ${r.gap_days} days in a row with no mention end one.`,
  ];
  if (r.since_last_mention)
    lines.push(
      `Since the last mention: ${r.since_last_mention.days} days and ${r.since_last_mention.run_km} km of running. No mention does not show that it has healed.`,
    );
  lines.push(...r.episodes.map((e) => formatEpisode(e, r.activities_oldest)));
  if (r.episodes_left_out > 0)
    lines.push(
      `${r.episodes_left_out} older ${r.episodes_left_out === 1 ? "episode is" : "episodes are"} left out. For older ones, search with an earlier newest.`,
    );
  if (r.strava_unchecked > 0)
    lines.push(
      `${r.strava_unchecked} activities synced from Strava are not counted, so the training figures can be too low.`,
    );
  lines.push(
    "Read each mention: it can say that the niggle is gone. These figures show what came before, not a cause.",
  );
  if (r.episode_count === 1) lines.push("One episode shows no pattern.");
  return lines.join("\n");
}
