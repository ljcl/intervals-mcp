import { usualRangeText } from "@intervals-mcp/data";
import { z } from "zod";
import { CallCancelledError } from "../callScope";
import { getTimeZone } from "../config";
import {
  activitiesPart,
  bestTimePart,
  briefHeadline,
  type DailyBrief,
  planPart,
  recentFrom,
  runToTime,
  wellnessPart,
} from "../dailyBrief";
import { RateLimitError } from "../fetchClient";
import { formatDuration, formatSigned } from "../formatters";
import { listPlannedWorkouts } from "../intervalsClient";
import { loadRunConditions, PLAN_LOOKAHEAD_DAYS } from "../loadRunConditions";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { feelsLikeText } from "../runConditions";
import { DEFAULT_LOAD_DAYS, trainingLoadWindow } from "../trainingLoad";
import { loadWindowActivities } from "../trainingLoadInputs";
import { addDays, dayLabel, nowLocal } from "../utils/localDate";
import { baselineOldest, toUsualRange } from "../wellnessBaseline";
import { READ_ONLY } from "./_annotations";
import { toolErrorText, unavailableReason } from "./_errors";
import { DAYLIGHT_TEXT } from "./getRunConditions";
import { loadWellness } from "./getWellness";
import { DailyBriefOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-daily-brief";

const description = `
Gives the facts for "should I run hard today?", "am I fresh enough for today's
session?", "what have I got today?" or a morning summary, in one call and with
no inputs.

It returns today's planned sessions, each done or to do, and the next two
planned days; the newest synced HRV, resting HR and sleep, with the 7-day
average against the athlete's usual range; the sleep score and readiness that
a device or app gave today; whole-body form (TSB) and its 7-day
change; the last 3 days of activities in every sport, with load and, for runs,
time in the hard HR zones; soreness, fatigue and injury scores and comments of
those days; a sharp rise in run volume; and the best time for today's run from
the forecast.

For one of these in depth, use get-planned-workouts, get-wellness,
get-fitness-trend, get-training-load or get-run-conditions. Do not call them
first: the brief has their numbers.

Notes:
- It gives no score and no verdict. Weigh the facts, and give the reasons with
  the advice.
- missing names each input that was absent or could not be read. Say so when it
  matters to the answer; never fill it in.
- When today has not synced, recovery.date is an earlier day: name it.
  today_scores can still have values. They are another app's own scores with no
  usual range here, and can change when the night syncs.
- Races and notes on the calendar are not read. A day with no workout can still
  be race day: ask, or look at the plan.
- A newest injury score of 2 or more, or a comment about pain or illness, means ease
  off or get it checked. Never name a diagnosis.
- The forecast is for one place set in intervals.icu, which the reply names.
- It changes nothing. The plan is changed in the app that writes it, such as
  RunFun.
`;

const inputSchema = z.object({});

const present = (parts: (string | null | false)[]) =>
  parts.filter(Boolean).join(", ");

type Session = NonNullable<DailyBrief["next_sessions"]>[number];

function sessionText(s: Session): string {
  const planned = present([
    s.planned_distance_km !== null && `${s.planned_distance_km} km`,
    s.planned_time_s !== null && formatDuration(s.planned_time_s),
    s.planned_load !== null && `load ${Math.round(s.planned_load)}`,
  ]);
  const status = s.status === "done" ? `done [${s.activity_id}]` : "to do";
  return `${s.type} "${s.name}", ${status}${planned ? `; planned ${planned}` : ""}`;
}

function planLines(b: DailyBrief): string[] {
  if (b.sessions_today === null || b.next_sessions === null) return [];
  const today =
    b.sessions_today.length === 0
      ? ["Today: no workout is planned."]
      : b.sessions_today.flatMap((s) => [
          `Today: ${sessionText(s)}`,
          ...(s.steps.length > 0 ? [`  steps: ${s.steps.join("; ")}`] : []),
          ...(s.target_source === "steps"
            ? []
            : [
                s.target_source === "none"
                  ? "  no target is set for the main steps"
                  : "  a main step has no set target; look in the step text or description",
              ]),
          ...(s.description ? [`  description: "${s.description}"`] : []),
        ]);
  return [
    ...today,
    ...b.next_sessions.map((s) => `${dayLabel(s.date)}: ${sessionText(s)}`),
    `The calendar was read to ${b.plan_read_to}.`,
  ];
}

const MEASURES = [
  ["HRV rMSSD", "ms", "hrv_rmssd_ms"],
  ["HRV SDNN", "ms", "hrv_sdnn_ms"],
  ["Resting HR", "bpm", "resting_hr"],
  ["Sleep", "h", "sleep_hours"],
] as const;

function recoveryLines({ recovery }: DailyBrief): string[] {
  if (recovery === null) return [];
  const lines = MEASURES.flatMap(([label, unit, field]) => {
    const m = recovery[field];
    if (!m) return [];
    const value = m.value === null ? "no value" : `${m.value} ${unit}`;
    const status = m.status as "below" | "within" | "above" | null;
    return [
      `  ${label}: ${value}; ${usualRangeText(toUsualRange({ ...m, status }), unit)}`,
    ];
  });
  const day =
    recovery.date === null
      ? "no synced day"
      : `${dayLabel(recovery.date)}${recovery.synced_today ? ", today" : ", not today"}`;
  return [`Recovery (${day}):`, ...lines];
}

function todayScoreLines({ today_scores: scores }: DailyBrief): string[] {
  if (scores === null) return [];
  return [
    `Scores for today from the athlete's device or app: ${present([
      scores.sleep_score !== null && `sleep score ${scores.sleep_score}`,
      scores.readiness !== null && `readiness ${scores.readiness}`,
    ])}.`,
  ];
}

function formLines({ form }: DailyBrief): string[] {
  if (form === null) return [];
  const change =
    form.tsb_7d_delta === null || form.ctl_7d_delta === null
      ? "no day 7 days before to compare with"
      : `in 7 days form ${formatSigned(form.tsb_7d_delta)}, fitness ${formatSigned(form.ctl_7d_delta)}`;
  return [
    `Form (${form.scope}, ${form.as_of}): TSB ${formatSigned(form.tsb)}, ${form.state}; fitness (CTL) ${form.ctl}, fatigue (ATL) ${form.atl}; ${change}.`,
  ];
}

function activityLines(b: DailyBrief): string[] {
  if (b.recent_activities === null) return [];
  const span = `${b.recent_from} to ${b.today}`;
  if (b.recent_activities.length === 0)
    return [`No activity is recorded from ${span}.`];
  return [
    `Activities, ${span}:`,
    ...b.recent_activities.map(
      (a) =>
        `  ${dayLabel(a.date)} ${a.type} "${a.name}" [${a.activity_id}]: ${present(
          [
            a.distance_km !== null && `${a.distance_km} km`,
            a.moving_time_s !== null && formatDuration(a.moving_time_s),
            a.load === null ? "no training load" : `load ${Math.round(a.load)}`,
            a.hard_zone_s !== null &&
              `${formatDuration(a.hard_zone_s)} in hard HR zones (${a.hard_zone_pct}%)`,
          ],
        )}`,
    ),
  ];
}

function bestTimeLines({ best_time: t }: DailyBrief): string[] {
  if (t === null) return [];
  const start =
    t.start_from === t.start_to
      ? t.start_from
      : `${t.start_from} to ${t.start_to}`;
  const rain =
    t.rain_max_mm_per_3h === null
      ? "rain unknown"
      : t.rain_max_mm_per_3h === 0
        ? "no rain"
        : `rain up to ${t.rain_max_mm_per_3h} mm in 3 hours`;
  const weather = present([
    feelsLikeText(t),
    t.dew_point_max_c !== null && `dew point up to ${t.dew_point_max_c} °C`,
    rain,
    t.snow_max_mm_per_3h !== null &&
      t.snow_max_mm_per_3h > 0 &&
      `snow up to ${t.snow_max_mm_per_3h} mm in 3 hours`,
    t.gust_max_kmh !== null && `gusts up to ${t.gust_max_kmh} km/h`,
    t.daylight !== null && (DAYLIGHT_TEXT[t.daylight] ?? null),
  ]);
  return [
    `Best time for "${t.session}" (${t.duration_min} min), forecast for ${t.location ?? "a location with no name"}: start ${start}, ${weather}.`,
    ...(t.heat_note ? [t.heat_note] : []),
  ];
}

function renderText(b: DailyBrief): string {
  return [
    `Daily brief, ${dayLabel(b.today)}`,
    b.headline,
    "",
    ...planLines(b),
    ...bestTimeLines(b),
    ...recoveryLines(b),
    ...todayScoreLines(b),
    ...formLines(b),
    ...activityLines(b),
    ...(b.logged_scores ?? []).map(
      (d) =>
        `Logged ${dayLabel(d.date)}: ${present([d.labels, d.comment && `comment "${d.comment}"`])}`,
    ),
    ...(b.care_note ? [b.care_note] : []),
    ...(b.volume_spikes ?? []).map(
      (w) => `Week of ${w.week_starting}: ${w.reason}`,
    ),
    ...b.warnings,
    ...(b.missing.length > 0
      ? ["Missing:", ...b.missing.map((line) => `  ${line}`)]
      : []),
  ].join("\n");
}

/** One part's read: its value, or the error that stopped it. */
type Read<T> = { value: T; error: null } | { value: null; error: unknown };

/** Keeps a failed read to its own part. A cancelled call still stops. */
async function readPart<T>(
  what: string,
  read: () => Promise<T>,
): Promise<Read<T>> {
  try {
    return { value: await read(), error: null };
  } catch (error) {
    if (error instanceof CallCancelledError) throw error;
    console.error(
      `${name}: ${what} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { value: null, error };
  }
}

/** A `missing` line for each failed read; a rate limit keeps its wait. */
const notRead = (what: string, { error }: Read<unknown>): string[] =>
  error === null
    ? []
    : [
        `${what}: not read (${unavailableReason(error)}).${error instanceof RateLimitError ? ` ${error.detail}` : ""}`,
      ];

/**
 * Reads the brief: the plan, the wellness rows, the activities and, for a run
 * still to do today, the forecast. Each range is the one another tool reads by
 * default, so a follow-up call to it is served from the cache.
 */
async function loadBrief(
  apiKey: string,
  progress: ReportProgress,
): Promise<DailyBrief> {
  const now = nowLocal(getTimeZone());
  const today = now.slice(0, 10);
  const planTo = addDays(today, PLAN_LOOKAHEAD_DAYS - 1);
  const lookback = trainingLoadWindow(DEFAULT_LOAD_DAYS, today);

  const activitiesRead = readPart("activities", async () => {
    const window = await loadWindowActivities(apiKey, lookback, progress);
    return { window, ...activitiesPart(window, lookback, today) };
  });
  const planRead = readPart("plan", async () => {
    progress("Reading the plan");
    const [events, activities] = await Promise.all([
      listPlannedWorkouts(apiKey, { oldest: today, newest: planTo }),
      activitiesRead,
    ]);
    return planPart(
      events,
      activities.value?.window.activities ?? null,
      today,
      planTo,
    );
  });
  const bestTimeRead = readPart("forecast", async () => {
    const run = runToTime((await planRead).value?.sessions_today ?? null);
    if (!run) return null;
    const durationMin = Math.round((run.planned_time_s ?? 0) / 60);
    if (durationMin <= 0)
      return {
        best_time: null,
        missing: [`The best time for "${run.name}": it has no planned time.`],
        warnings: [],
      };
    return bestTimePart(
      run,
      await loadRunConditions(
        apiKey,
        { date: today, now, durationMin },
        progress,
      ),
    );
  });
  const [activities, plan, wellness, bestTime] = await Promise.all([
    activitiesRead,
    planRead,
    readPart("wellness", async () => {
      // The whole baseline range: the rows hold form and the scores too.
      const { response } = await loadWellness(
        apiKey,
        baselineOldest(today),
        today,
        progress,
      );
      return wellnessPart(response.days, response.baseline, today);
    }),
    bestTimeRead,
  ]);

  const errors = [plan, wellness, activities].map((read) => read.error);
  if (errors.every((error) => error !== null))
    throw errors.find((error) => error instanceof RateLimitError) ?? errors[0];

  const brief: DailyBrief = {
    today,
    headline: "",
    sessions_today: plan.value?.sessions_today ?? null,
    next_sessions: plan.value?.next_sessions ?? null,
    plan_read_to: planTo,
    recovery: wellness.value?.recovery ?? null,
    today_scores: wellness.value?.today_scores ?? null,
    form: wellness.value?.form ?? null,
    recent_from: recentFrom(today),
    recent_activities: activities.value?.recent_activities ?? null,
    logged_scores: wellness.value?.logged_scores ?? null,
    care_note: wellness.value?.care_note ?? null,
    volume_spikes: activities.value?.volume_spikes ?? null,
    best_time: bestTime.value?.best_time ?? null,
    missing: [
      ...notRead("The plan, and so the best time to run", plan),
      ...(plan.value?.missing ?? []),
      ...notRead("Recovery, form and logged scores", wellness),
      ...(wellness.value?.missing ?? []),
      ...notRead("Recent activities and the volume check", activities),
      ...notRead("The forecast for today's run", bestTime),
      ...(bestTime.value?.missing ?? []),
    ],
    warnings: [
      ...(plan.value?.warnings ?? []),
      ...(activities.value?.warnings ?? []),
      ...(bestTime.value?.warnings ?? []),
    ],
    units: {
      distance: "km",
      time: "s",
      load: "intervals.icu training load",
      hrv: "ms",
      resting_hr: "bpm",
      sleep: "hours",
    },
  };
  return { ...brief, headline: briefHeadline(brief) };
}

export const getDailyBriefTool = {
  name,
  title: "Daily brief",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: DailyBriefOutputSchema,
  execute: async (
    _input: z.infer<typeof inputSchema>,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      const structured = await loadBrief(apiKey, progress);
      warnOnSchemaDrift(name, DailyBriefOutputSchema, structured);
      return {
        content: [{ type: "text" as const, text: renderText(structured) }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: "read the daily brief",
              notFound: "No calendar was found for this athlete.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
