/**
 * The parts of the daily brief (#593): which facts it picks from the numbers
 * other modules own, and the one sentence that says them. Pure: the tool
 * fetches. Nothing is derived here that another tool also gives; a change to
 * a number belongs in its own home.
 */
import { intensitySeconds, intensitySplit } from "@intervals-mcp/data";
import { type z } from "zod";
import { ctlDelta, tsbDelta } from "./fitnessTrend";
import { STRAVA_STUB_NOTE } from "./formatters";
import { type IntervalsActivity, type IntervalsEvent } from "./intervalsClient";
import { type RunConditions } from "./loadRunConditions";
import {
  doneActivity,
  type PlannedWorkout,
  planAgainstDone,
  shortenText,
} from "./plannedWorkouts";
import { heatNote } from "./runConditions";
import { OUTDOOR_RUN_TYPES } from "./startClusters";
import {
  formatScore,
  isWellnessSynced,
  lastSyncedDay,
  type WellnessDayEntry,
} from "./tools/getWellness";
import { type DailyBriefOutputSchema } from "./tools/outputs";
import {
  aggregateWeeks,
  baselineWeeks,
  isLoadMissing,
  missingLoadWarnings,
  runZoneSeconds,
  selectRunWeeks,
  type TrainingLoadWindow,
} from "./trainingLoad";
import { addDays } from "./utils/localDate";
import { isPaceActivity } from "./utils/running";
import { type WellnessBaseline } from "./wellnessBaseline";

export type DailyBrief = z.infer<typeof DailyBriefOutputSchema>;
type Measure = NonNullable<DailyBrief["recovery"]>["hrv_rmssd_ms"];

/** Days of activities and logged scores, today included. */
const RECENT_DAYS = 3;
/** Planned days after today that are listed. */
const NEXT_PLANNED_DAYS = 2;
/** Fatigue (ATL) is a 7-day average: a load missing in it still moves form. */
const FATIGUE_DAYS = 7;
const COMMENT_CHARS = 200;
/** Which side of zero TSB is on, in words that do not say "ready". */
const formState = (tsb: number) =>
  tsb === 0
    ? "fitness and fatigue level"
    : tsb < 0
      ? "fatigue above fitness"
      : "fitness above fatigue";
/** An injury score from here on is a niggle or worse; 1 is "None". */
const INJURY_LOGGED_FROM = 2;

const localDay = (a: IntervalsActivity) => a.start_date_local.slice(0, 10);

export const recentFrom = (today: string) => addDays(today, 1 - RECENT_DAYS);

const session = (w: PlannedWorkout) => ({
  event_id: w.event_id,
  date: w.date,
  type: w.type,
  name: w.name,
  status: w.status,
  planned_distance_km: w.planned_distance_km,
  planned_time_s: w.planned_time_s,
  planned_load: w.planned_load,
  activity_id: w.activity_id,
});

/** One of these can be the other: both are runs, or the type is the same. */
const sameKind = (a: string, b: string) =>
  a === b || (isPaceActivity(a) && isPaceActivity(b));

/** Today's sessions and those of the next two planned days. */
export function planPart(
  events: IntervalsEvent[],
  activities: IntervalsActivity[] | null,
  today: string,
  readTo: string,
) {
  const { workouts, others } = planAgainstDone({
    events,
    activities,
    oldest: today,
    newest: readTo,
    today,
  });
  const todays = workouts.filter((w) => w.date === today);
  const later = workouts.filter((w) => w.date > today);
  const nextDates = [...new Set(later.map((w) => w.date))].slice(
    0,
    NEXT_PLANNED_DAYS,
  );
  const next = later.filter((w) => nextDates.includes(w.date));
  const warnings = [...todays, ...next].flatMap((w) =>
    w.warning ? [`"${w.name}" on ${w.date}: ${w.warning}`] : [],
  );
  const toDo = todays.filter((w) => w.status === "to_do");
  const unpaired = (others ?? []).filter(
    (a) => a.date === today && toDo.some((w) => sameKind(w.type, a.type)),
  );
  if (unpaired.length > 0)
    warnings.push(
      `Recorded today and not paired with a session of today: ${unpaired.map((a) => `"${a.name}" [${a.activity_id}]`).join(", ")}. A session marked to do may be done.`,
    );
  return {
    sessions_today: todays.map((w) => ({
      ...session(w),
      steps: w.steps,
      target_source: w.target_source,
      // With a target on every main step the steps say it all.
      description: w.target_source === "steps" ? null : w.description,
    })),
    next_sessions: next.map(session),
    warnings,
    missing: [
      ...(workouts.length === 0
        ? [
            `The plan: the calendar has no planned workout from ${today} to ${readTo}. The app that writes the plan may hold some.`,
          ]
        : []),
      ...(todays.length === 0
        ? [
            "Races and notes on the calendar: never read, so today may still have one.",
          ]
        : []),
    ],
  };
}

/** The run the best time is for: the first outdoor one still to do today. */
export function runToTime(sessions: DailyBrief["sessions_today"]) {
  return (
    sessions?.find(
      (s) => s.status === "to_do" && OUTDOOR_RUN_TYPES.has(s.type),
    ) ?? null
  );
}

const MEASURES = [
  "hrv_rmssd_ms",
  "hrv_sdnn_ms",
  "resting_hr",
  "sleep_hours",
] as const;

/** What the wellness rows say: recovery, form and the logged scores. */
export function wellnessPart(
  /** Newest first, to `today`. */
  days: WellnessDayEntry[],
  baseline: WellnessBaseline | undefined,
  today: string,
) {
  const missing: string[] = [];
  const todayRow = days[0]?.date === today ? days[0] : undefined;
  const syncedToday = isWellnessSynced(todayRow);
  const newest = syncedToday ? days[0]! : lastSyncedDay(days, today);
  if (!syncedToday)
    missing.push(
      `Today's HRV, resting HR and sleep hours: not synced yet. ${newest ? `The newest day with any is ${newest.date}: do not call it last night.` : "None of the 7 days before has any."}`,
    );
  if (newest) {
    const absent = [
      newest.hrv_rmssd_ms === null && newest.hrv_sdnn_ms === null && "HRV",
      newest.resting_hr === null && "resting HR",
      newest.sleep_hours === null && "sleep hours",
    ].filter(Boolean);
    if (absent.length > 0)
      missing.push(`${absent.join(" and ")}: none on ${newest.date}.`);
  }
  const measure = (field: (typeof MEASURES)[number]): Measure => {
    const value = newest?.[field] ?? null;
    const usual = baseline?.[field];
    if (!usual || (value === null && usual.days_7d + usual.days_60d === 0))
      return null;
    return { value, ...usual };
  };
  const recovery: DailyBrief["recovery"] = {
    date: newest?.date ?? null,
    synced_today: syncedToday,
    hrv_rmssd_ms: measure("hrv_rmssd_ms"),
    hrv_sdnn_ms: measure("hrv_sdnn_ms"),
    resting_hr: measure("resting_hr"),
    sleep_hours: measure("sleep_hours"),
  };

  // Another app's own scores: shown as they are, and no sign of a sync.
  const { sleep_score = null, readiness = null } = todayRow ?? {};
  const todayScores: DailyBrief["today_scores"] =
    sleep_score === null && readiness === null
      ? null
      : { sleep_score, readiness };

  const series = days
    .flatMap(({ date, ctl, atl, tsb }) =>
      ctl !== null && atl !== null && tsb !== null
        ? [{ date, ctl, atl, tsb }]
        : [],
    )
    .reverse();
  const current = series.at(-1);
  const form: DailyBrief["form"] = current
    ? {
        as_of: current.date,
        scope: "whole-body",
        ctl: current.ctl,
        atl: current.atl,
        tsb: current.tsb,
        state: formState(current.tsb),
        ctl_7d_delta: ctlDelta(series, 7),
        tsb_7d_delta: tsbDelta(series, 7),
      }
    : null;
  if (!form)
    missing.push("Form: intervals.icu has no fitness or fatigue for any day.");
  else if (form.as_of < today)
    missing.push(`Form for today: the newest day with it is ${form.as_of}.`);

  const logged = days
    .filter((d) => d.date >= recentFrom(today))
    .flatMap(({ date, soreness, fatigue, injury, comments }) => {
      const labels = (["soreness", "fatigue", "injury"] as const).flatMap(
        (score) => {
          const value = { soreness, fatigue, injury }[score];
          return value === null ? [] : [formatScore(score, value)];
        },
      );
      const comment = shortenText(comments, COMMENT_CHARS);
      return labels.length > 0 || comment
        ? [
            {
              date,
              soreness,
              fatigue,
              injury,
              labels: labels.join(", ") || null,
              comment,
            },
          ]
        : [];
    });
  if (logged.every((d) => d.labels === null))
    missing.push(
      `How the athlete feels: no soreness, fatigue or injury score from ${recentFrom(today)} to ${today}.`,
    );
  const hurt = injuryDay(logged);
  return {
    recovery,
    today_scores: todayScores,
    form,
    logged_scores: logged,
    care_note: hurt
      ? `${formatScore("injury", hurt.injury!)} was logged on ${hurt.date}: ease off, and get it checked if it is new, worse or stays. This is not a diagnosis.`
      : null,
    missing,
  };
}

/** The day of the newest injury score, when that one is a niggle or worse. */
function injuryDay(logged: DailyBrief["logged_scores"]) {
  const newest = logged?.find((d) => d.injury !== null);
  return newest && newest.injury! >= INJURY_LOGGED_FROM ? newest : undefined;
}

/** The last days' activities, the spikes and the loads form is missing. */
export function activitiesPart(
  {
    activities,
    runs,
    baselineRuns,
  }: Record<"activities" | "runs" | "baselineRuns", IntervalsActivity[]>,
  lookback: TrainingLoadWindow,
  today: string,
) {
  const recent = activities.filter((a) => localDay(a) >= recentFrom(today));
  const warnings = missingLoadWarnings(
    activities.filter(
      (a) => localDay(a) > addDays(today, -FATIGUE_DAYS) && isLoadMissing(a),
    ),
    { runOnly: false, windowStart: addDays(today, 1 - FATIGUE_DAYS) },
  );
  const stubs = recent.filter((a) => a.source === "STRAVA");
  if (stubs.length > 0)
    warnings.push(
      `From Strava [${stubs.map((a) => a.id).join(", ")}]: ${STRAVA_STUB_NOTE}`,
    );
  const spikes = selectRunWeeks(
    aggregateWeeks(runs, activities, lookback.lastWeekStart),
    lookback.partialWeekStart,
    baselineWeeks(baselineRuns, lookback),
  ).warnings;
  return {
    recent_activities: recent.map((a) => {
      const { activity_id, date, type, name, distance_km, moving_time_s } =
        doneActivity(a);
      const zones = isPaceActivity(type) ? runZoneSeconds(a) : null;
      return {
        activity_id,
        date,
        type,
        name,
        distance_km,
        moving_time_s,
        load: a.icu_training_load ?? null,
        hard_zone_s: zones && Math.round(intensitySeconds(zones).hard),
        hard_zone_pct: zones && intensitySplit(zones).hardPct,
      };
    }),
    volume_spikes: spikes.filter(
      (w) => w.week_starting >= addDays(lookback.lastWeekStart, -7),
    ),
    warnings,
  };
}

/** The best window for `run`, or why there is none. */
export function bestTimePart(
  run: { event_id: number; name: string },
  conditions: RunConditions,
): {
  best_time: DailyBrief["best_time"];
  missing: string[];
  warnings: string[];
} {
  const window = conditions.windows[0]?.window;
  if (!window || conditions.duration_min === null)
    return {
      best_time: null,
      missing: [
        `The best time for "${run.name}": ${
          conditions.status === "no_time_left"
            ? `it is after ${conditions.latest_start}, the latest start considered. get-run-conditions takes a later one.`
            : conditions.message
        }`,
      ],
      warnings: conditions.warnings,
    };
  return {
    best_time: {
      event_id: run.event_id,
      session: run.name,
      duration_min: conditions.duration_min,
      location: conditions.location,
      start_from: window.start_from,
      start_to: window.start_to,
      dry: window.dry,
      rain_max_mm_per_3h: window.rain_max_mm_per_3h,
      snow_max_mm_per_3h: window.snow_max_mm_per_3h,
      feels_like_max_c: window.feels_like_max_c,
      feels_like_min_c: window.feels_like_min_c,
      dew_point_max_c: window.dew_point_max_c,
      gust_max_kmh: window.gust_max_kmh,
      daylight: window.daylight,
      heat_note: heatNote(
        "The best time",
        window.feels_like_max_c,
        window.dew_point_max_c,
      ),
    },
    missing: [],
    warnings: conditions.warnings,
  };
}

/** "Tuesday 4 March": a date as it is said. */
function spokenDay(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(
      day,
    );
  return `${part({ weekday: "long" })} ${part({ day: "numeric", month: "long" })}`;
}

const spokenNumber = (n: number) => (n < 0 ? `minus ${-n}` : `${n}`);
const listed = (items: string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

function planClause({ sessions_today: sessions }: DailyBrief): string {
  if (sessions === null) return "today's plan could not be read";
  if (sessions.length === 0) return "no workout is planned today";
  const of = (status: string) =>
    sessions.filter((s) => s.status === status).map((s) => `"${s.name}"`);
  const done = of("done");
  const toDo = of("to_do");
  return [
    toDo.length > 0
      ? `${listed(toDo)} ${toDo.length > 1 ? "are" : "is"} still to do today`
      : null,
    done.length > 0 ? `${listed(done)} done` : null,
  ]
    .filter((part) => part !== null)
    .join(", with ");
}

const STATUS_WORDS: Record<string, string> = {
  below: "below your usual range",
  within: "in your usual range",
  above: "above your usual range",
};

function recoveryClause({ recovery }: DailyBrief): string {
  if (recovery === null) return "recovery could not be read";
  const hrv = [recovery.hrv_rmssd_ms, recovery.hrv_sdnn_ms];
  const measures: [string, string | null | undefined][] = [
    ["HRV", hrv.find((m) => m?.status)?.status],
    ["resting heart rate", recovery.resting_hr?.status],
    ["sleep", recovery.sleep_hours?.status],
  ];
  const usual = Object.entries(STATUS_WORDS).flatMap(([status, words]) => {
    const names = measures.flatMap(([name, s]) => (s === status ? [name] : []));
    return names.length > 0 ? [`${listed(names)} averaged ${words}`] : [];
  });
  const averages =
    usual.length > 0
      ? `over the last 7 days ${listed(usual)}`
      : `there are too few days to compare HRV, resting heart rate or sleep with your usual range`;
  return recovery.synced_today
    ? averages
    : `last night's HRV, resting heart rate and sleep hours have not synced yet, and ${averages}`;
}

function formClause({ form, today }: DailyBrief): string {
  if (form === null) return "form is not known";
  const { tsb, tsb_7d_delta: change, as_of } = form;
  const trend =
    change === null
      ? ""
      : change === 0
        ? ", the same as a week before"
        : `, ${change > 0 ? "up" : "down"} ${Math.abs(change)} in a week`;
  return `whole-body form ${as_of === today ? "is" : `on ${spokenDay(as_of)} was`} ${spokenNumber(tsb)}${trend}, with ${form.state}`;
}

/** When to start, with what can make even the best time a poor one. */
function bestTimeClause(time: NonNullable<DailyBrief["best_time"]>): string {
  const start =
    time.start_from === time.start_to
      ? `at ${time.start_from}`
      : `between ${time.start_from} and ${time.start_to}`;
  const wet = [
    (time.rain_max_mm_per_3h ?? 0) > 0 && "rain",
    (time.snow_max_mm_per_3h ?? 0) > 0 && "snow",
  ].filter((kind) => kind !== false);
  const facts = [
    time.daylight === "none" && "in the dark",
    time.daylight === "part" && "partly in the dark",
    time.dry === false && `with ${listed(wet)} forecast`,
    time.dry === null && "with the rain not known",
    time.heat_note !== null &&
      "in heat or humidity that calls for effort, not pace",
  ].filter((fact) => fact !== false);
  return `the best time to start is ${[start, ...facts].join(", ")}`;
}

/** The facts in one sentence, with no symbol a voice would trip on. */
export function briefHeadline(brief: DailyBrief): string {
  const hurt = injuryDay(brief.logged_scores);
  const spike = brief.volume_spikes?.at(-1);
  const time = brief.best_time;
  const clauses = [
    planClause(brief),
    recoveryClause(brief),
    formClause(brief),
    hurt
      ? `an injury score of ${hurt.injury} was logged on ${spokenDay(hurt.date)}`
      : null,
    spike
      ? `run volume in the week of ${spokenDay(spike.week_starting)} shows a sharp rise`
      : null,
    time ? bestTimeClause(time) : null,
  ].filter((clause) => clause !== null);
  const sentence = `${clauses.join("; ")}.`;
  return `${sentence[0]!.toUpperCase()}${sentence.slice(1)}`;
}
