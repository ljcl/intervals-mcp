import { z } from "zod";

// ---------- get-athlete-stats ----------
function caloriesTotalField() {
  return z
    .number()
    .int()
    .describe("kcal, summed over the activities that report calories");
}
function caloriesMissingField() {
  return z
    .number()
    .int()
    .describe("Activities left out of calories because they report none");
}
function loadMissingField() {
  return z
    .number()
    .int()
    .describe(
      "Activities that should have a training load and have none; load counts them as 0, so it is too low",
    );
}
const RunTotalsSchema = z.object({
  runs: z.number().int(),
  distance_km: z.number(),
  moving_time_s: z.number().int(),
  moving_time: z.string(),
  elevation_gain_m: z.number(),
  load: z.number(),
  load_missing: loadMissingField(),
  average_pace_min_per_km: z.string().nullable(),
  calories: caloriesTotalField(),
  calories_missing: caloriesMissingField(),
  longest_run: z
    .object({ id: z.string(), date: z.string(), distance_km: z.number() })
    .nullable()
    .describe("The period's run with the most distance; null when none"),
});
const SportTotalsSchema = z.object({
  count: z.number().int().describe("Activities of this type in the period"),
  moving_time_s: z.number().int().describe("Moving time in seconds"),
  distance_km: z
    .number()
    .nullable()
    .describe(
      "Distance in km. Null when no activity of this type in the period has a distance above 0, for example WeightTraining",
    ),
  load: z
    .number()
    .describe(
      "intervals.icu training load (icu_training_load). An activity with no load adds 0",
    ),
  calories: z
    .number()
    .int()
    .nullable()
    .describe(
      "kcal over the activities that report calories; null when none of this type does",
    ),
});
const AllSportsTotalSchema = z
  .object({
    count: z.number().int(),
    moving_time_s: z.number().int(),
    load: z.number(),
    load_missing: loadMissingField(),
    calories: caloriesTotalField(),
    calories_missing: caloriesMissingField(),
  })
  .describe(
    "All types together, so load is the whole-body load. Where the period has by_type, each field is the sum of its rows",
  );
const AllSportsPeriodSchema = z.object({
  total: AllSportsTotalSchema,
  by_type: z
    .record(z.string(), SportTotalsSchema)
    .describe(
      "Totals per intervals.icu activity type (for example Run, TrailRun, WeightTraining, Swim), highest load first",
    ),
});
export const AthleteStatsOutputSchema = z.object({
  this_week: RunTotalsSchema,
  last_4_weeks: RunTotalsSchema,
  this_month: RunTotalsSchema,
  ytd: RunTotalsSchema,
  last_year_to_date: RunTotalsSchema.describe(
    "1 January last year to today's date last year (29 February counts as 28 February), for comparing with ytd",
  ),
  all_sports: z
    .object({
      this_week: AllSportsPeriodSchema,
      last_4_weeks: AllSportsPeriodSchema,
      this_month: AllSportsPeriodSchema,
      ytd: AllSportsPeriodSchema,
      last_year_to_date: z
        .object({ total: AllSportsTotalSchema })
        .describe(
          "Total only, no by_type: five periods of every type would crowd the response budget. Compare with ytd.total",
        ),
    })
    .describe(
      "Totals for every activity type except Strava stubs, for the same periods as the run totals. This load is whole-body and the run totals' load is run-only: say which load a number is",
    ),
  range: z
    .object({
      oldest: z.string(),
      newest: z.string(),
      runs: RunTotalsSchema,
      all_sports: AllSportsPeriodSchema,
    })
    .optional()
    .describe(
      "Totals for the oldest/newest range asked for, both days inclusive: run totals and every type. Absent without a range",
    ),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
    elevation: z.literal("m"),
  }),
});
export type AthleteStatsOutput = z.infer<typeof AthleteStatsOutputSchema>;

// ---------- get-running-recap ----------
const RecapRunSchema = z.object({
  id: z.string(),
  date: z.string(),
  name: z.string(),
  distance_km: z.number(),
  moving_time_s: z.number().int(),
  elevation_gain_m: z.number(),
});
const StreakSchema = z.object({
  length: z.number().int(),
  first: z.string(),
  last: z.string(),
});
export const RunningRecapOutputSchema = z.object({
  period: z.object({
    oldest: z.string(),
    newest: z.string(),
    read_through: z
      .string()
      .describe("Last day read: newest, or today while unfinished"),
    finished: z
      .boolean()
      .describe("False when the period includes today or later days"),
    days: z.number().int().describe("Days read, oldest to read_through"),
    total_days: z.number().int().describe("Days in the whole period"),
  }),
  totals: RunTotalsSchema,
  previous: z
    .object({
      oldest: z.string(),
      newest: z.string(),
      days: z.number().int(),
      totals: RunTotalsSchema,
    })
    .describe(
      "The period before. While the period is unfinished, only its first days: as many as have been read, or all of it when it is shorter",
    ),
  months: z
    .array(
      RunTotalsSchema.extend({
        month: z.string().describe("YYYY-MM"),
        oldest: z.string(),
        newest: z.string(),
        complete: z
          .boolean()
          .describe(
            "False for a month cut by the edge of the period, or not over yet",
          ),
      }),
    )
    .describe(
      "Every calendar month up to read_through, oldest first. Zeros when it has no runs",
    ),
  biggest_month: z
    .object({
      by_distance: z.string().nullable(),
      by_time: z.string().nullable(),
    })
    .describe("YYYY-MM; null with no runs"),
  active_days: z.number().int().describe("Days with at least one run"),
  longest_day_streak: StreakSchema.nullable().describe(
    "Most days in a row with a run, inside the period",
  ),
  longest_week_streak: StreakSchema.nullable().describe(
    "Most weeks in a row with a run, inside the period; first and last are Mondays",
  ),
  biggest_week: z
    .object({
      week_starting: z.string().describe("Monday"),
      runs: z.number().int(),
      distance_km: z.number(),
      moving_time_s: z.number().int(),
      complete: z
        .boolean()
        .describe(
          "False for a week across the edge of the period, or not over yet: only its days inside are counted",
        ),
    })
    .nullable()
    .describe("The Monday to Sunday week with the most distance"),
  longest_run: RecapRunSchema.nullable(),
  hilliest_run: RecapRunSchema.nullable().describe(
    "The run with the most elevation gain; null when no run has any",
  ),
  race_count: z.number().int(),
  races: z
    .array(RecapRunSchema)
    .describe(
      "Runs marked as a race in intervals.icu, newest first. Shorter than race_count when cut to fit the response",
    ),
  bests: z
    .object({
      efforts: z.array(
        z.object({
          distance: z.string(),
          time_seconds: z.number(),
          time_formatted: z.string(),
          pace_min_per_km: z.string().nullable(),
          date: z.string(),
          activity_id: z.string(),
          activity_name: z.string(),
          race: z.boolean(),
          all_time_best: z
            .boolean()
            .describe("True when no other run has a faster time, up to today"),
          previous_time_seconds: z
            .number()
            .nullable()
            .describe("The best time in the period before; null when none"),
        }),
      ),
      missing: z
        .array(z.string())
        .describe("Distances with no time in the period"),
    })
    .nullable()
    .describe(
      "Best elapsed times set in the period at the standard distances. Null when they could not be read; warnings says why",
    ),
  warnings: z.array(z.string()),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
    elevation: z.literal("m"),
  }),
});
export type RunningRecapOutput = z.infer<typeof RunningRecapOutputSchema>;

// ---------- get-training-load ----------
const TrainingActivitySchema = z.object({
  id: z.string(),
  name: z.string(),
  date: z.string().describe("ISO date YYYY-MM-DD"),
  distance_km: z.number(),
});
const IntensitySchema = z
  .object({
    easy_pct: z.number(),
    moderate_pct: z.number(),
    hard_pct: z.number(),
  })
  .nullable()
  .describe(
    "Share of run time in HR zones 1-2 (easy), 3 (moderate) and 4+ (hard), 0-100. Null when no run has HR zone times: unknown, not 0%",
  );
const HrZoneSecondsSchema = z
  .array(z.number())
  .nullable()
  .describe(
    "Run seconds in each HR zone, zone 1 first. Only runs recorded under the newest run's zone count are summed. Null when no run has HR zone times",
  );
const EfficiencySchema = z
  .number()
  .describe(
    "Efficiency factor: whole-run grade-adjusted pace over average HR (m/min per beat), not get-aerobic-analysis's stream figure. Steady runs only: 20+ min moving, at most one work interval",
  );
const EfficiencyHalfSchema = z.object({
  ef: EfficiencySchema,
  runs: z.number().int(),
  from_week: z.string().describe("Monday of the first week pooled"),
  to_week: z.string().describe("Monday of the last week pooled"),
  temperature_c: z
    .number()
    .nullable()
    .describe(
      "Average temperature of these runs, weighted by moving time. Null when none has one; an indoor run has none",
    ),
  temperature_source: z
    .enum(["intervals.icu", "file"])
    .nullable()
    .describe(
      "intervals.icu: its weather service; file: the uploaded files. The same in both halves whenever one source covers both",
    ),
  temperature_runs: z
    .number()
    .int()
    .describe("Runs behind temperature_c, out of runs"),
});
const LongRunHalfSchema = z.object({
  runs: z.number().int(),
  from_date: z.string().describe("Date of the first run"),
  to_date: z.string().describe("Date of the last run"),
  distance_km: z.number().describe("Average distance"),
  efficiency: EfficiencySchema.nullable().describe(
    "Pooled over the runs that have one; null with none",
  ),
  efficiency_runs: z.number().int(),
  drift_pct: z
    .number()
    .nullable()
    .describe(
      "Average drift_pct of the runs that have one; null with none, or without longRunDrift",
    ),
  drift_runs: z.number().int(),
  temperature_c: z
    .number()
    .nullable()
    .describe(
      "Average over the runs temperature_basis names, weighted by moving time; null when none has one",
    ),
  temperature_source: z.enum(["intervals.icu", "file"]).nullable(),
  temperature_runs: z.number().int(),
});
/** `longRunProgress.ts`. The week's `long_run_km`, `_id` and `_pct` stay beside it. */
const LongRunSchema = z.object({
  date: z.string(),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Distance over intervals.icu's moving time"),
  gap_min_per_km: z.string().nullable().describe("intervals.icu gap"),
  avg_hr: z.number().nullable(),
  efficiency: EfficiencySchema.nullable().describe(
    "By the weekly efficiency rule; null for a rep session, under 20 min, or with no GAP or heart rate",
  ),
  temperature_c: z
    .number()
    .nullable()
    .describe("From long_run_temperature_source only; null with none"),
  race: z.boolean(),
  rep_session: z.boolean(),
  drift_pct: z
    .number()
    .nullable()
    .optional()
    .describe(
      "Only with longRunDrift: decoupling computed from streams on the gap basis, never intervals.icu's own value. Positive: the second half cost more heartbeats",
    ),
  drift_note: z
    .string()
    .nullable()
    .optional()
    .describe("Only with longRunDrift: why drift_pct is null"),
});
export const TrainingLoadOutputSchema = z.object({
  period: z.object({
    days: z.number().int(),
    start_date: z.string(),
    end_date: z.string(),
    ends_today: z
      .boolean()
      .describe(
        "False for a past window (newest before today). Its last week is partial unless newest is a Sunday",
      ),
  }),
  run_only: z
    .boolean()
    .describe(
      "Whether load/activity_types_included are run-only. Volume/warnings are always run-based regardless",
    ),
  source: z
    .enum(["intervals.icu", "computed"])
    .describe(
      "'intervals.icu' for whole-body CTL/ATL read from wellness, 'computed' for the locally-computed run-only series",
    ),
  current: z
    .object({
      date: z.string().describe("ISO date CTL/ATL/TSB were computed for"),
      ctl: z.number(),
      atl: z.number(),
      tsb: z.number(),
    })
    .nullable()
    .describe(
      "CTL/ATL/TSB on the last day of the window with data; null when no data is available",
    ),
  activity_types_included: z
    .array(z.string())
    .describe(
      "Activity types load/load_by_type are summed over: run-only is Run/TrailRun/VirtualRun; " +
        "whole-body is every distinct type carrying load in the window",
    ),
  totals: z.object({
    runs: z.number().int(),
    distance_km: z.number(),
    time_s: z.number().int(),
    time_hours: z.number(),
    elevation_m: z.number(),
    load: z.number(),
    hr_zone_s: HrZoneSecondsSchema,
    intensity: IntensitySchema,
    hr_zone_runs_left_out: z
      .number()
      .int()
      .describe(
        "Runs not counted in hr_zone_s and intensity: no HR zone times, or a different zone count from the newest run's",
      ),
  }),
  averages: z.object({
    runs_per_week: z.number(),
    distance_km_per_week: z.number(),
    time_hours_per_week: z.number(),
  }),
  trend: z.string().describe("Human-readable trend label"),
  efficiency_trend: z
    .object({
      earlier: EfficiencyHalfSchema,
      later: EfficiencyHalfSchema,
      change_pct: z
        .number()
        .describe("later against earlier, %: above 0 is faster at the same HR"),
      temperature_change_c: z
        .number()
        .nullable()
        .describe(
          "later minus earlier, °C. Null when no one source covers both halves: do not compare their temperatures then",
        ),
      temperature_not_compared: z
        .string()
        .nullable()
        .describe("Why temperature_change_c is null; null when it is not"),
      weather_note: z
        .string()
        .nullable()
        .describe(
          "Set when the halves differ by more than 5 °C: how that can hide or flatter a fitness change. Temperature only, no humidity. The efficiency figures are not corrected for it",
        ),
    })
    .nullable()
    .describe(
      "Efficiency over the complete weeks with a steady run, the earlier half against the later half. Null with fewer than 2 such weeks",
    ),
  long_run_trend: z
    .object({
      earlier: LongRunHalfSchema,
      later: LongRunHalfSchema,
      distance_change_km: z.number(),
      efficiency_change_pct: z
        .number()
        .nullable()
        .describe("later against earlier, %: above 0 is faster at the same HR"),
      drift_change_pts: z
        .number()
        .nullable()
        .describe(
          "later minus earlier, percentage points: below 0 is less drift",
        ),
      temperature_basis: z
        .enum(["drift", "efficiency", "all"])
        .describe(
          "The runs behind the temperatures and weather_note: those with a drift when drift_change_pts is set, else those with an efficiency when efficiency_change_pct is set, else all",
        ),
      temperature_change_c: z.number().nullable(),
      temperature_not_compared: z
        .string()
        .nullable()
        .describe("Why temperature_change_c is null; null when it is not"),
      weather_note: z
        .string()
        .nullable()
        .describe(
          "Set when those runs differ by more than 5 °C between the halves: how that may explain the change temperature_basis names",
        ),
    })
    .nullable()
    .describe(
      "The earlier half of the long runs against the later half. Races, rep sessions and the partial week's run are left out, and so is the middle run of an odd count. Null with fewer than 2 left",
    ),
  long_run_temperature_source: z
    .enum(["intervals.icu", "file"])
    .nullable()
    .describe("The one source of every long_run.temperature_c"),
  steady_runs: z
    .object({
      judged: z
        .number()
        .int()
        .describe(
          "Steady runs with HR zone times for at least half of the run",
        ),
      above_easy: z
        .number()
        .int()
        .describe("Those with over limit_pct of that time above zone 2"),
      limit_pct: z.number(),
      left_out: z.object({
        races: z.number().int().describe("Marked as a race"),
        rep_sessions: z.number().int(),
        no_zone_times: z
          .number()
          .int()
          .describe("No zone times, or for under half of the run"),
        other_zone_count: z
          .number()
          .int()
          .describe("Another zone count than the newest run's"),
        heart_rate_ignored: z
          .number()
          .int()
          .describe("Heart rate, or a part, marked to ignore in intervals.icu"),
      }),
      temperature_source: z.enum(["intervals.icu", "file"]).nullable(),
      runs: z
        .array(
          z.object({
            id: z.string(),
            date: z.string(),
            name: z.string(),
            distance_km: z.number(),
            above_easy_pct: z
              .number()
              .describe("Share of heart rate time in zones 3 and up, 0-100"),
            avg_hr: z.number().nullable(),
            pace_min_per_km: z.string().nullable(),
            temperature_c: z
              .number()
              .nullable()
              .describe("Heat raises heart rate at the same pace"),
          }),
        )
        .describe("Largest share first, at most 15, fewer in a long window"),
    })
    .describe(
      "Runs of the window that were mostly not easy. Not a fault: nothing here says which were meant to be easy",
    ),
  weekly_breakdown: z.array(
    z.object({
      week_starting: z.string(),
      runs: z.number().int(),
      distance_km: z.number(),
      time_s: z.number().int(),
      time_hours: z.number(),
      time_formatted: z.string(),
      elevation_m: z.number(),
      load: z
        .number()
        .describe("Sum of icu_training_load over the included types this week"),
      load_by_type: z.record(z.string(), z.number()),
      hr_zone_s: HrZoneSecondsSchema,
      intensity: IntensitySchema,
      long_run_km: z
        .number()
        .nullable()
        .describe("Distance of the week's longest run; null with no run"),
      long_run_id: z
        .string()
        .nullable()
        .describe("Activity id of the week's longest run"),
      long_run_pct: z
        .number()
        .nullable()
        .describe("The long run's share of the week's run distance, 0-100"),
      long_run: LongRunSchema.nullable()
        .optional()
        .describe(
          "How the week's longest run went; null with no run. Absent when left out for size, which a warning says",
        ),
      efficiency: EfficiencySchema.nullable().describe(
        "Moving-time-weighted efficiency of the week's steady runs; null with none, not 0",
      ),
      efficiency_runs: z
        .number()
        .int()
        .describe("Steady runs efficiency is computed from"),
      activities: z.array(TrainingActivitySchema),
    }),
  ),
  warnings: z.array(z.string()),
  units: z.object({
    load: z.literal("intervals.icu training load"),
    distance: z.literal("km"),
    time: z.literal("s"),
    time_hours: z.literal("h"),
    elevation: z.literal("m"),
    efficiency: z.literal("m/min per beat"),
  }),
});

// ---------- compare-training-blocks ----------
const BlockFitnessSchema = z
  .object({ date: z.string(), ctl: z.number() })
  .nullable();
const TrainingBlockSchema = z.object({
  start: z.string(),
  end: z.string().describe("The block's last day, which can be ahead"),
  read_through: z.string().describe("Last day compared"),
  runs: z.number().int(),
  runs_per_week: z.number(),
  distance_km: z.number(),
  distance_km_per_week: z.number(),
  moving_time_s: z.number().int(),
  elevation_gain_m: z.number(),
  average_pace_min_per_km: z.string().nullable(),
  load: z.number().describe("Training load of every sport"),
  run_load: z.number().describe("Training load of the runs only"),
  longest_run: z
    .object({ id: z.string(), date: z.string(), distance_km: z.number() })
    .nullable()
    .describe("Races included; null with no run"),
  long_run_avg_km: z
    .number()
    .nullable()
    .describe(
      "Average of each week's longest run, over long_runs weeks. A week whose longest run is marked as a race, a week cut short, and the block's last week (race week) are left out. Null with none left",
    ),
  long_runs: z.number().int(),
  rep_sessions: z.number().int(),
  intensity: IntensitySchema,
  hr_zone_runs_left_out: z
    .number()
    .int()
    .describe(
      "Runs not counted in intensity: no HR zone times, or a different zone count from the block's newest run",
    ),
  efficiency: EfficiencySchema.nullable().describe(
    "Pooled over the block's steady runs; null with none",
  ),
  efficiency_runs: z.number().int(),
  ctl_start: BlockFitnessSchema.describe(
    "Whole-body CTL the day before the block, else its first day with one. Null with no CTL",
  ),
  ctl_end: BlockFitnessSchema.describe(
    "Whole-body CTL on read_through, else the last day before it with one",
  ),
  race_count: z
    .number()
    .int()
    .describe("Runs marked as a race in the days compared"),
  races: z
    .array(
      z.object({
        id: z.string(),
        date: z.string(),
        name: z.string(),
        distance_km: z.number(),
        moving_time_s: z.number().int(),
      }),
    )
    .describe("The newest of them, at most 10, oldest first"),
});
const BlockWeekSchema = z.object({
  start: z.string(),
  runs: z.number().int(),
  distance_km: z.number(),
  long_run_km: z.number().nullable(),
  load: z.number().describe("Training load of every sport"),
});
const changePctField = () =>
  z.number().nullable().describe("%; null when the earlier block has 0");
export const CompareTrainingBlocksOutputSchema = z.object({
  weeks: z.number().int().describe("Length of each block"),
  days_compared: z
    .number()
    .int()
    .describe("Days read of each block, from its first day"),
  finished: z
    .boolean()
    .describe(
      "False when the later block ends after today: both are then cut to days_compared",
    ),
  earlier: TrainingBlockSchema,
  later: TrainingBlockSchema,
  change: z
    .object({
      runs: z.number().int(),
      distance_km: z.number(),
      distance_pct: changePctField(),
      moving_time_s: z.number().int(),
      moving_time_pct: changePctField(),
      elevation_gain_m: z.number(),
      load: z.number(),
      load_pct: changePctField(),
      run_load: z.number(),
      run_load_pct: changePctField(),
      long_run_avg_km: z.number().nullable(),
      rep_sessions: z.number().int(),
      easy_pts: z.number().nullable().describe("Percentage points"),
      moderate_pts: z.number().nullable().describe("Percentage points"),
      hard_pts: z.number().nullable().describe("Percentage points"),
      efficiency_pct: z
        .number()
        .nullable()
        .describe("%: above 0 is faster at the same HR"),
      ctl_start: z
        .number()
        .nullable()
        .describe(
          "Null too when the two dates are not the same day of a block",
        ),
      ctl_end: z.number().nullable(),
    })
    .describe("later minus earlier; null when a block has no value"),
  efficiency_temperature: z
    .object({
      earlier_c: z.number().nullable(),
      earlier_runs: z
        .number()
        .int()
        .describe("Runs behind earlier_c, out of earlier.efficiency_runs"),
      earlier_source: z.enum(["intervals.icu", "file"]).nullable(),
      later_c: z.number().nullable(),
      later_runs: z.number().int(),
      later_source: z.enum(["intervals.icu", "file"]).nullable(),
      change_c: z
        .number()
        .nullable()
        .describe("Null when no one source covers both blocks"),
      not_compared: z
        .string()
        .nullable()
        .describe("Why change_c is null; null when it is not"),
      weather_note: z
        .string()
        .nullable()
        .describe(
          "Set when the blocks differ by more than 5 °C: how that can hide or flatter the efficiency change. Efficiency is not corrected for it",
        ),
    })
    .describe("Temperature of the runs behind efficiency"),
  weekly: z
    .array(
      z.object({
        weeks_to_end: z
          .number()
          .int()
          .describe("1 is the week that ends on the block's last day"),
        days: z
          .number()
          .int()
          .describe("Days read of the week: under 7 when it is cut short"),
        earlier: BlockWeekSchema,
        later: BlockWeekSchema,
      }),
    )
    .describe("Oldest first. Weeks count back from each block's last day"),
  warnings: z.array(z.string()),
  units: z.object({
    distance: z.literal("km"),
    time: z.literal("s"),
    elevation: z.literal("m"),
    pace: z.literal("min/km"),
    load: z.literal("intervals.icu training load"),
    efficiency: z.literal("m/min per beat"),
  }),
});

// get-running-summary's output schema is defined near the end of this file
// (RunningSummaryOutputSchema), after ActivityDetailOutputSchema and
// IntervalsLapEntrySchema, which it extends/reuses.

// ---------- moving time source ----------
// One run can carry three moving times: intervals.icu's own for the
// activity, the one the stream tools count, and intervals.icu's own per lap.
// They differ by tens of seconds (docs/api-notes.md, "Moving time"), so
// every pace and moving time names which it is.
const MOVING_TIME_SOURCE_TEXT =
  "Where the moving time behind this pace comes from. intervals.icu: the activity's own moving_time, as intervals.icu shows it; streams: counted from the streams, leaving out stops (an auto-pause gap, or slower than 0.5 m/s), as the split, hill and aerobic tools do; lap: intervals.icu's moving time for that lap, unless moving_time_basis beside it says streams (a swim). They can differ by tens of seconds on one run";
const movingTimeSourceField = <T extends "intervals.icu" | "streams" | "lap">(
  source: T,
) => z.literal(source).describe(MOVING_TIME_SOURCE_TEXT);

// A lap's `moving_time_source` can only ever be "lap": a host can validate
// against a schema it cached before a deploy (docs/architecture.md, "Output
// schemas outlive a deploy"), so the rule a lap follows has its own field.
const movingTimeBasisField = () =>
  z
    .enum(["lap", "streams"])
    .describe(
      "How this moving time was counted. lap: intervals.icu's own for the lap; streams: a swim's, counted from the streams without rests and turns. moving_time_source stays lap for older hosts",
    );

// ---------- weather (activityWeather.ts) ----------
const ActivityWindSchema = z.object({
  wind_speed_kmh: z
    .number()
    .nullable()
    .describe(
      "Average wind from intervals.icu's weather service. Modelled: buildings and trees change it at street level. Null when intervals.icu has no wind",
    ),
  wind_gust_kmh: z.number().nullable(),
  wind_from_deg: z
    .number()
    .nullable()
    .describe("Where the wind blows from; 180 is a south wind"),
  wind_from: z
    .string()
    .nullable()
    .describe('wind_from_deg as a compass point, e.g. "SSW"'),
  headwind_pct: z
    .number()
    .nullable()
    .describe(
      "Share run into the wind, whatever its strength; what headwind and tailwind leave of 100 is crosswind. The two are close on a route that returns to its start",
    ),
  tailwind_pct: z.number().nullable(),
});
const ActivityWeatherSchema = z.object({
  temperature_c: z.number().nullable(),
  temperature_source: z
    .enum(["intervals.icu", "file"])
    .nullable()
    .describe(
      "intervals.icu: its weather service; file: the uploaded file, either the weather an exporter such as HealthFit wrote or a watch's own sensor, which a wrist warms",
    ),
  feels_like_c: z
    .number()
    .nullable()
    .describe("intervals.icu weather service only"),
  humidity_pct: z
    .number()
    .nullable()
    .describe(
      "Relative humidity from the FIT file; get-running-summary and compare-activities read the file, get-activity does not, so it is null there",
    ),
  dew_point_c: z
    .number()
    .nullable()
    .describe(
      "From the file's own temperature and humidity (Magnus formula); null without both",
    ),
  ...ActivityWindSchema.shape,
  max_rain_mm_per_h: z
    .number()
    .nullable()
    .describe(
      "Rain in the wettest hour of the activity, not a total; null when intervals.icu has no weather",
    ),
});

// ---------- swim pace and speed (sportSpeed) ----------
// One wording for the two sportSpeed fields, in every schema that has them:
// list-activities, get-activity, compare-activities, and get-activity's
// intervals and the laps (with the interval wording for swim pace).
const swimPaceField = () =>
  z
    .string()
    .nullable()
    .describe(
      "m:ss per 100 m, from distance over moving time; Swim and OpenWaterSwim only",
    );
// An interval's (and so a lap's) swim pace (`swimIntervals.ts`).
const swimIntervalPaceField = () =>
  z
    .string()
    .nullable()
    .describe(
      "m:ss per 100 m, from distance over this interval's moving time; Swim and OpenWaterSwim only. It leaves out rests and turns when moving_time_basis is streams; when it is lap, it includes them and can be slower than the activity's own pace_min_per_100m",
    );
const speedKmhField = () =>
  z
    .number()
    .nullable()
    .describe(
      "km/h to 1 dp, from distance over moving time; every sport except Run, TrailRun, VirtualRun and swims, when a distance was recorded",
    );

// The cadence unit pair every analysis `units` object carries (#173).
// `cadence` keeps its two published values, so a host holding an older
// cached schema still accepts the result (docs/architecture.md, "Output
// schemas outlive a deploy"); `cadence_label` names a swim's stroke rate.
const cadenceUnitFields = () => ({
  cadence: z
    .union([z.literal("spm"), z.literal("rpm")])
    .describe("Kept for older clients: rpm on a swim too; read cadence_label"),
  cadence_label: z
    .enum(["spm", "strokes/min", "rpm"])
    .describe(
      "spm: steps per minute (Run, TrailRun, VirtualRun, Walk, Hike); strokes/min: swims; rpm: every other sport",
    ),
});

/** `elevationSource.ts`'s choice, shared by the hill, split and aerobic tools. */
const ElevationSourceSchema = z.enum(["corrected", "barometric"]).nullable();
const ElevationNoteSchema = z
  .string()
  .nullable()
  .describe(
    "Why the recorded altitude was used when elevationSource did not ask for it (correction off, no corrected stream, or the two gains too far apart); null otherwise",
  );
/** `hillAnalysis.ts`'s `resolveGapModel`, shared by the same three tools. */
const GapModelSchema = z.enum(["strava", "minetti"]);
const GAP_MODEL_TEXT =
  "The model behind every grade-adjusted pace here: strava is intervals.icu's own number for an activity with the Strava GAP model (from its grade-adjusted speed stream), minetti is computed here from grade";
const GapNoteSchema = z
  .string()
  .nullable()
  .describe(
    "Why the activity's own GAP model was not used (no grade-adjusted speed stream, or the analysis reads the recorded altitude); null otherwise",
  );

// ---------- compare-activities ----------
const CompareRunningDynamicsSchema = z.object({
  stance_time_ms: z.number().nullable(),
  vertical_oscillation_mm: z.number().nullable(),
  vertical_ratio_pct: z.number().nullable(),
  step_length_mm: z.number().nullable(),
  stride_m: z.number().nullable(),
});
const CompareSideSchema = z.object({
  id: z.string(),
  name: z.string(),
  date: z.string(),
  type: z.string(),
  distance_km: z.number(),
  moving_time: z.string(),
  moving_time_s: z.number().int(),
  moving_time_source: movingTimeSourceField("intervals.icu"),
  pace_min_per_km: z.string().nullable(),
  pace_min_per_100m: swimPaceField(),
  speed_kmh: speedKmhField(),
  gap_min_per_km: z.string().nullable(),
  gap_source: z
    .literal("intervals.icu")
    .describe(
      "GAP here is intervals.icu's own gap field, distinct from get-hill-analysis/get-split-analysis's locally-modelled GAP",
    ),
  average_hr: z.number().nullable(),
  max_hr: z.number().nullable(),
  cadence_spm: z.number().nullable(),
  elevation_gain_m: z
    .number()
    .nullable()
    .describe(
      "The activity's own total ascent; null when it has no elevation data (an indoor run)",
    ),
  elevation_source: ElevationSourceSchema.describe(
    "What elevation_gain_m was computed from: corrected is intervals.icu's corrected elevation (the activity has elevation correction on), barometric the recorded altitude. Null when elevation_gain_m is null",
  ),
  load: z.number().nullable().describe("icu_training_load"),
  decoupling_pct: z.number().nullable(),
  efficiency_factor: z.number().nullable(),
  running_dynamics: CompareRunningDynamicsSchema.nullable(),
  weather: ActivityWeatherSchema.nullable().describe(
    "Temperature, humidity and dew point from the FIT file, modelled wind and rain; null when the activity has no weather",
  ),
});
export const CompareActivitiesComparisonSchema = z.object({
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    speed: z.literal("km/h"),
    time: z.literal("s"),
    hr: z.literal("bpm"),
    elevation: z.literal("m"),
    cadence: z.literal("spm"),
  }),
  activity_1: CompareSideSchema,
  activity_2: CompareSideSchema,
  differences: z.object({
    distance_km: z.number(),
    pace_delta_sec_per_km: z.number().nullable(),
    pace_delta_min_per_km: z.string().nullable(),
    pace_delta_interpretation: z.string().nullable(),
    avg_hr: z.number().nullable(),
    cadence_spm: z.number().nullable(),
    elevation_gain_m: z
      .number()
      .nullable()
      .describe("Null when either activity has no elevation data"),
    weather: z
      .object({
        temperature_c: z.number().nullable(),
        humidity_pct: z.number().nullable(),
        dew_point_c: z.number().nullable(),
      })
      .describe("Activity 2 minus activity 1; null where either side has none"),
  }),
  weather_note: z
    .string()
    .nullable()
    .describe(
      "Set when the dew point differs by more than 5 °C (or, without a dew point on both sides, the temperature): the weather can explain part of the HR difference. Also gives both headwind shares when they differ by 20 points or more in at least 10.8 km/h of wind; that sentence names no cause",
    ),
  elevation_note: z
    .string()
    .nullable()
    .describe(
      "Set when the two activities' elevation gain comes from different sources (one corrected, one barometric): the elevation difference is then not like for like",
    ),
  km_comparison: z
    .object({
      basis: z
        .enum(["gap", "pace"])
        .describe(
          "Efficiency on grade-adjusted pace when both runs have elevation data, else on moving pace",
        ),
      rows: z.array(
        z.object({
          km: z.number().int(),
          pace_1_min_per_km: z.string().nullable(),
          pace_2_min_per_km: z.string().nullable(),
          pace_delta_sec_per_km: z
            .number()
            .nullable()
            .describe("Negative: activity 2 ran this km faster"),
          hr_1: z.number().nullable(),
          hr_2: z.number().nullable(),
          hr_delta_bpm: z.number().nullable(),
          efficiency_1: z
            .number()
            .nullable()
            .describe("Metres per minute per beat, on basis"),
          efficiency_2: z.number().nullable(),
          efficiency_delta_pct: z
            .number()
            .nullable()
            .describe("Activity 2 against activity 1; negative is worse"),
        }),
      ),
      verdict: z
        .enum(["constant offset", "growing drift"])
        .nullable()
        .describe(
          "From a line fitted to the per-km efficiency gap: the warm-up km are left out, and a change of 3 points or more from the first fitted km to the last is growing drift. Null with fewer than 3 fitted km with heart rate in both",
        ),
      efficiency_gap_first_km_pct: z.number().nullable(),
      efficiency_gap_last_km_pct: z.number().nullable(),
      hr_gap_first_km_bpm: z.number().nullable(),
      hr_gap_last_km_bpm: z.number().nullable(),
      interpretation: z.string(),
      elevation_source_1: ElevationSourceSchema.describe(
        "The altitude stream activity 1's splits read, as get-split-analysis reports it; null without one",
      ),
      elevation_source_2: ElevationSourceSchema,
      gap_model_1: GapModelSchema.nullable().describe(
        `${GAP_MODEL_TEXT}. For activity 1's splits; null without a grade-adjusted pace`,
      ),
      gap_model_2: GapModelSchema.nullable(),
      basis_note: z
        .string()
        .nullable()
        .describe(
          "Set when the two runs' splits read different elevation sources, or on the gap basis use different GAP models: the per-km efficiency is then not like for like. Also set when a run's splits read the recorded altitude while its own gain, GAP and efficiency follow a corrected elevation too far from it",
        ),
    })
    .nullable()
    .describe(
      "The full km both runs covered, paired at the same distance, from the same 1 km splits as get-split-analysis. Null when either is not a run, has no streams, or they share no full km; km_comparison_note says why",
    ),
  km_comparison_note: z
    .string()
    .nullable()
    .describe("Why km_comparison is null, when it is"),
  efficiency: z
    .object({
      activity_1: z.number(),
      activity_2: z.number(),
      change_percent: z.number(),
      interpretation: z.string(),
      note: z.string(),
    })
    .nullable(),
  warnings: z.array(z.string()).optional(),
});
const SameRouteRunSchema = z.object({
  id: z.string(),
  date: z.string(),
  name: z.string(),
  distance_km: z.number(),
  pace_min_per_km: z.string().nullable(),
  gap_min_per_km: z.string().nullable().describe("intervals.icu gap"),
  average_hr: z.number().nullable(),
  efficiency: z
    .number()
    .nullable()
    .describe(
      "Metres per minute per beat, on efficiency_basis; higher is better",
    ),
  efficiency_basis: z
    .enum(["gap", "pace"])
    .describe(
      "Grade-adjusted pace (intervals.icu gap) when the run has it, else moving pace",
    ),
  temperature_c: z.number().nullable(),
});
/** How far back a tool that compares tracks looked (`historyScope`). */
const HistoryScopeSchema = z.object({
  scope: z
    .enum(["recent", "all"])
    .describe(
      "recent: at most 40 outdoor GPS runs in 180 days; all: every one in the server's track history (TRACK_INDEX)",
    ),
  from: z
    .string()
    .nullable()
    .describe("Every run on or after this date was looked at; null for none"),
  waiting: z
    .number()
    .int()
    .nullable()
    .describe(
      "Older runs not in the track history yet, 0 when it is complete; null when scope is recent, or before the first listing is done",
    ),
});
// With sameRoute and no earlier match there is no comparison, so only units
// stays required; a host with the older list cannot send sameRoute.
export const CompareActivitiesOutputSchema =
  CompareActivitiesComparisonSchema.partial()
    .required({ units: true })
    .extend({
      same_route: z
        .object({
          activity_id: z.string().describe("The run whose route was matched"),
          runs: z
            .array(SameRouteRunSchema)
            .describe(
              "Earlier runs on the same route, either direction, newest first, at most 40",
            ),
          total: z
            .number()
            .int()
            .describe("Earlier runs on the same route in all"),
          history: HistoryScopeSchema,
          history_note: z
            .string()
            .nullable()
            .describe(
              "How far back the track history goes while the server fills it; null when complete or off",
            ),
          compared_with: z
            .string()
            .nullable()
            .describe(
              "The newest of runs, compared as activity 1 with this run as activity 2; null when there is none",
            ),
          note: z.string().nullable().describe("Why runs is empty, when it is"),
        })
        .optional()
        .describe("Set with sameRoute: true"),
    });

const AerobicHalfSchema = z.object({
  avg_output: z
    .number()
    .describe(
      "m/s on the gap and pace bases (grade-adjusted on gap), W on the power basis",
    ),
  avg_pace_min_per_km: z
    .string()
    .nullable()
    .describe(
      "m:ss on the gap and pace bases (grade-adjusted on gap); null on the power basis",
    ),
  avg_hr: z.number(),
  output_per_beat: z
    .number()
    .describe(
      "m/min per beat on the gap and pace bases, W/beat on the power basis",
    ),
  minutes: z.number(),
});

const AerobicSourceEnum = z.enum(["intervals.icu", "computed"]);

/** Fields every `elevation_comparison` shares (elevationSource: "both"). */
const elevationComparisonFields = () => ({
  note: z
    .string()
    .nullable()
    .describe(
      "Why a source is null (correction off, or no corrected stream); null when both sources are present",
    ),
  sensitivity_warning: z
    .string()
    .nullable()
    .describe(
      "Set when the two sources disagree by more than the tool's threshold, so the result depends on the elevation source; also in warnings",
    ),
});
const SourceGainField = z
  .number()
  .nullable()
  .describe(
    "Total ascent of this source's altitude stream in whole metres, summed by the same rule for both sources",
  );
const comparisonDescription = (scope: string) =>
  `Set only when elevationSource is both${scope}: each source's result side by side, null for a source the activity does not have. The other fields are the result a call without elevationSource gives. Null otherwise`;

const AerobicElevationResultSchema = z.object({
  elevation_gain_m: SourceGainField,
  decoupling_pct: z.number(),
  first_half_gap_pace_min_per_km: z.string().nullable(),
  second_half_gap_pace_min_per_km: z.string().nullable(),
  efficiency_factor: z.number().describe("m/min per beat, grade-adjusted"),
});

export const AerobicAnalysisOutputSchema = z.object({
  activity_id: z.union([z.string(), z.number()]),
  name: z.string(),
  date: z.string(),
  type: z.string(),
  basis: z
    .enum(["gap", "pace", "power"])
    .nullable()
    .describe(
      "Basis decoupling_pct and efficiency_factor were computed on; null when both are intervals.icu's own values, whose basis it does not report",
    ),
  elevation_source: ElevationSourceSchema.describe(
    "The altitude stream grade and elevation were read from: corrected is intervals.icu's corrected elevation (the activity has elevation correction on), barometric the recorded altitude. Null unless basis is gap with grade computed from altitude",
  ),
  elevation_note: ElevationNoteSchema,
  gap_model: GapModelSchema.nullable().describe(
    `${GAP_MODEL_TEXT}. Null unless basis is gap`,
  ),
  gap_note: GapNoteSchema,
  decoupling_pct: z.number(),
  decoupling_source: AerobicSourceEnum,
  interpretation: z.string(),
  /** m/min per beat on the gap and pace bases, W/beat on the power basis. */
  efficiency_factor: z.number(),
  efficiency_factor_source: AerobicSourceEnum,
  intensity_factor: z.number().nullable(),
  threshold_power_w: z.number().nullable(),
  intervals_icu: z
    .object({
      decoupling_pct: z.number().nullable(),
      efficiency_factor: z.number().nullable(),
    })
    .nullable()
    .describe(
      "intervals.icu's own values for the activity, kept apart from the computed ones: it does not report their basis or unit. Null when it has neither",
    ),
  breakdown: z
    .object({
      first_half: AerobicHalfSchema,
      second_half: AerobicHalfSchema,
      normalized_output: z
        .number()
        .describe(
          "m/s on the gap and pace bases, W (normalized power) on the power basis",
        ),
      normalized_pace_min_per_km: z.string().nullable(),
      moving_minutes: z.number(),
      excluded_stopped_minutes: z.number(),
      excluded_warmup_minutes: z.number(),
      excluded_cooldown_minutes: z.number(),
    })
    .nullable()
    .describe("Null when both values are intervals.icu's own (basis is null)"),
  elevation_comparison: z
    .object({
      corrected: AerobicElevationResultSchema.nullable(),
      barometric: AerobicElevationResultSchema.nullable(),
      decoupling_difference_pts: z
        .number()
        .nullable()
        .describe("Absolute decoupling difference; null without both sources"),
      ...elevationComparisonFields(),
    })
    .nullable()
    .describe(comparisonDescription(" and the basis is gap")),
  units: z.object({
    pace: z.literal("min/km"),
    power: z.literal("W"),
    efficiency_factor: z.string(),
  }),
  warnings: z.array(z.string()),
});

// ---------- get-fitness-trend ----------
const FitnessTrendDaySchema = z.object({
  date: z.string().describe("ISO date YYYY-MM-DD the values were computed for"),
  load: z.number().describe("Total training load recorded that day"),
  ctl: z.number().describe("Chronic training load ('fitness'), 42-day EWA"),
  atl: z.number().describe("Acute training load ('fatigue'), 7-day EWA"),
  tsb: z.number().describe("Training stress balance ('form'): CTL − ATL"),
  form_percent: z
    .number()
    .nullable()
    .describe(
      "Form as a percentage of fitness: (CTL − ATL) × 100 / CTL, the number intervals.icu shows when form_display is percent. Null when CTL is 0",
    ),
});
const TaperWeekSchema = z.object({
  week: z.number().int().describe("1-based week of the plan"),
  start_date: z.string(),
  end_date: z.string(),
  days: z
    .number()
    .int()
    .describe("Days in this week (the last week can be short)"),
  daily_load: z.number().describe("Training load to average per day"),
  week_load: z.number().describe("Total training load for the week"),
  pct_of_recent: z
    .number()
    .nullable()
    .describe("Week's load as a % of the trailing 28-day average, if any"),
});
const TaperPlanSchema = z.object({
  target_date: z.string(),
  target_tsb: z.number(),
  achieved_tsb: z
    .number()
    .describe("TSB the plan lands on; equals target_tsb unless clamped"),
  feasible: z.boolean().describe("False when the target is out of reach"),
  note: z.string().nullable().describe("Why the plan was clamped, if it was"),
  weeks: z.array(TaperWeekSchema),
  days: z
    .array(FitnessTrendDaySchema)
    .describe("Day-by-day CTL/ATL/TSB under the plan"),
  total_load: z.number(),
  recent_daily_load: z
    .number()
    .describe("Trailing 28-day average daily load, the pct_of_recent basis"),
});
export const FitnessTrendOutputSchema = z.object({
  period: z.object({
    days: z.number().int(),
    start_date: z.string(),
    end_date: z.string(),
    ends_today: z
      .boolean()
      .describe(
        "False for a past window (newest before today): no projection or taper",
      ),
  }),
  source: z
    .enum(["intervals.icu", "computed"])
    .describe(
      "'intervals.icu' for whole-body CTL/ATL read from wellness, 'computed' for the locally-computed run-only series",
    ),
  as_of: z
    .string()
    .nullable()
    .describe(
      "Date current/the projection seed are known for. For whole-body this can trail end_date when wellness has not synced yet; null when no data is available",
    ),
  current: FitnessTrendDaySchema.omit({ load: true }).nullable(),
  form_display: z
    .enum(["absolute", "percent"])
    .describe(
      "How the athlete's intervals.icu shows form: absolute is TSB; percent is form_percent (the athlete setting 'form as percent'). On percent, the deep-fatigue and fresh bands and flags use percent limits (-30%, +15%), else the TSB limits (-25, +15)",
    ),
  trend: z
    .object({
      ctl_7d_delta: z.number(),
      tsb_7d_delta: z.number(),
    })
    .nullable(),
  flags: z.array(z.string()),
  bands: z
    .array(
      z.object({
        kind: z.enum(["deep-fatigue", "fresh", "steep-ramp"]),
        start_date: z.string(),
        end_date: z.string(),
        days: z.number().int(),
        reason: z.string(),
      }),
    )
    .describe(
      "Dated stretches worth annotating: deep fatigue, freshness, steep CTL ramps. `flags` is the subset running to end_date",
    ),
  warnings: z.array(z.string()),
  daily: z.array(FitnessTrendDaySchema),
  projection: z
    .array(FitnessTrendDaySchema)
    .describe(
      "Projection past end_date: decay under planned loads (zero by default), or intervals.icu's own calendar plan when projection_source is set, up to planned_loads_after when that is set too; empty if none",
    ),
  projection_parts: z
    .array(
      z.object({
        source: z.string(),
        from: z.string(),
        to: z.string(),
      }),
    )
    .describe(
      "Where each projected day's load is from, as date ranges in order: calendar (the intervals.icu plan), plannedLoads, or rest (no load known)",
    ),
  planned_loads_after: z
    .string()
    .nullable()
    .describe(
      "Last day of the calendar plan when plannedLoads carry on after it; else null",
    ),
  projection_source: z
    .string()
    .nullable()
    .describe(
      "'intervals.icu calendar' when the projection is intervals.icu's own from the planned workouts (calendarPlan); null for a rest or plannedLoads projection",
    ),
  tsb_positive_date: z
    .string()
    .nullable()
    .describe(
      "If projected: end_date when TSB is already ≥ 0 today, else the first projected date TSB reaches 0; null if it does not, or if it does only by resting after the calendar plan ends",
    ),
  tsb_positive_source: z
    .string()
    .nullable()
    .describe(
      "The part of the projection tsb_positive_date is in: calendar, plannedLoads or rest; null for today or no date",
    ),
  taper: TaperPlanSchema.nullable().describe(
    "Solved load taper to the requested target date, or null if none was requested",
  ),
  activity_types_included: z
    .array(z.string())
    .describe(
      "Whole-body: distinct activity types with load in the window. Run-only: the run types (Run, TrailRun, VirtualRun); some types may count toward fatigue only, per intervals.icu settings",
    ),
  activities_included: z
    .number()
    .int()
    .describe(
      "Activities logged in the window. Whole-body: CTL/ATL is read from wellness, which intervals.icu builds from the loads of these. Run-only: the activities the series is built from",
    ),
  activities_missing_load: z
    .number()
    .int()
    .describe(
      "Of activities_included, how many have no icu_training_load recorded. Each counts as 0, so fatigue, and fitness for types that count toward it, can be too low from its date",
    ),
  units: z.object({
    load: z.literal("intervals.icu training load"),
  }),
});

// ---------- get-hill-analysis ----------
const HillSegmentSchema = z.object({
  start_km: z.number(),
  end_km: z.number(),
  length_m: z.number(),
  elevation_change_m: z
    .number()
    .describe("Positive on climbs, negative on descents"),
  avg_grade_pct: z.number(),
  moving_time_s: z.number().int(),
  pace_sec_per_km: z.number().nullable(),
  pace_min_per_km: z.string().nullable(),
  gap_pace_sec_per_km: z
    .number()
    .nullable()
    .describe("Grade-adjusted (flat-equivalent) pace"),
  gap_pace_min_per_km: z.string().nullable(),
  avg_hr: z.number().nullable(),
  avg_cadence: z
    .number()
    .nullable()
    .describe("spm (doubled) for runs, rpm for rides"),
  avg_watts: z.number().nullable(),
  hr_per_gap_speed: z
    .number()
    .nullable()
    .describe("Normalised climb cost: HR per m/s of grade-adjusted speed"),
});
const HillElevationResultSchema = z.object({
  elevation_gain_m: SourceGainField,
  climb_count: z.number().int(),
  climb_gain_m: z.number(),
  climbs: z.array(
    HillSegmentSchema.pick({
      start_km: true,
      end_km: true,
      length_m: true,
      avg_grade_pct: true,
      elevation_change_m: true,
    }),
  ),
});
export const HillAnalysisOutputSchema = z.object({
  activity_id: z.union([z.string(), z.number()]),
  name: z.string(),
  date: z.string(),
  type: z.string(),
  grade_source: z
    .enum(["grade_smooth", "computed"])
    .describe(
      "grade_smooth when intervals.icu's smoothed-grade stream was used, computed when derived from altitude",
    ),
  elevation_source: ElevationSourceSchema.describe(
    "The altitude stream grade and elevation were read from: corrected is intervals.icu's corrected elevation (the activity has elevation correction on), barometric the recorded altitude. Null when grade_source is not computed",
  ),
  elevation_note: ElevationNoteSchema,
  gap_source: z
    .enum(["model", "intervals.icu"])
    .describe(
      "intervals.icu when grade-adjusted pace here is intervals.icu's own, as in get-activity and get-activity-laps; model when it is computed here from grade. gap_model names the model",
    ),
  gap_model: GapModelSchema.describe(GAP_MODEL_TEXT),
  gap_note: GapNoteSchema,
  drift: z
    .object({
      basis: z.enum(["hr_per_gap", "gap_pace"]),
      early_value: z.number(),
      late_value: z.number(),
      drift_pct: z
        .number()
        .describe("Positive = climbing cost more late in the run"),
      early_climbs: z.number().int(),
      late_climbs: z.number().int(),
    })
    .nullable(),
  climbs: z.array(HillSegmentSchema),
  descents: z.array(HillSegmentSchema),
  totals: z.object({
    climb_count: z.number().int(),
    descent_count: z.number().int(),
    climb_distance_m: z.number(),
    climb_gain_m: z.number(),
  }),
  elevation_comparison: z
    .object({
      corrected: HillElevationResultSchema.nullable(),
      barometric: HillElevationResultSchema.nullable(),
      climb_gain_difference_pct: z
        .number()
        .nullable()
        .describe(
          "Climb gain difference as a percent of the larger total; null without both sources",
        ),
      ...elevationComparisonFields(),
    })
    .nullable()
    .describe(comparisonDescription("")),
  units: z.object({
    distance: z.literal("km"),
    length: z.literal("m"),
    elevation: z.literal("m"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
    grade: z.literal("%"),
    hr: z.literal("bpm"),
    ...cadenceUnitFields(),
    power: z.literal("W"),
  }),
  warnings: z.array(z.string()),
});

// ---------- zones, writes ----------
export const ActivityZonesOutputSchema = z.object({
  activity_id: z.union([z.string(), z.number()]),
  zone_sets: z.array(
    z.object({
      type: z
        .string()
        .describe(
          "heartrate or pace (power zones are dropped for now; see docs/api-notes.md). A pace set's bucket min/max are speeds in m/s, min the slow limit and max the fast limit, null for the open top zone",
        ),
      basis: z
        .enum(["gap", "pace"])
        .optional()
        .describe(
          "pace sets only: gap when the seconds are grade-adjusted pace time, pace when they are plain pace time",
        ),
      sensor_based: z.boolean().nullable(),
      total_seconds: z.number().int(),
      buckets: z.array(
        z.object({
          zone: z.number().int().describe("1-based zone number"),
          min: z.number().nullable(),
          max: z
            .number()
            .nullable()
            .describe(
              "the zone's recorded upper bound; null only for an open-ended top bucket",
            ),
          seconds: z.number().int(),
          pct: z.number(),
        }),
      ),
    }),
  ),
  units: z.object({
    heartrate: z.literal("bpm"),
    pace: z.literal("m/s").optional(),
  }),
});

/** Minimal slice of a written activity the mapper reads. */
interface WrittenActivityLike {
  id: string;
  name?: string | null;
  description?: string | null;
  gear?: { id?: string | null; name?: string | null } | null;
  icu_rpe?: number | null;
  feel?: number | null;
  race?: boolean | null;
  tags?: string[] | null;
}

/** One field update-activity changed, echoing the pre-write and post-write
 * values (the post-write value comes from a fresh re-read). */
const ActivityWriteChangeSchema = z.object({
  field: z.string(),
  before: z.union([z.string(), z.number(), z.null()]),
  after: z.union([z.string(), z.number(), z.null()]),
  before_name: z
    .string()
    .nullable()
    .optional()
    .describe("Gear change only: the gear's name before the write"),
  after_name: z
    .string()
    .nullable()
    .optional()
    .describe("Gear change only: the name of the gear the activity now has"),
});

/**
 * update-activity's structured output: the activity as freshly re-read after
 * the write, the fields that actually changed, and any warnings (e.g. a
 * field whose re-read value does not match what was sent).
 *
 * `gearName` is passed separately because the activity payload never carries
 * the assigned gear's name (`gear.name` is always `null`; see
 * docs/api-notes.md). update-activity resolves it from the gear list for
 * every write, the fresh list when `gearId` was part of the request.
 */
export function toActivityWriteOutput(
  activity: WrittenActivityLike,
  changes: {
    field: string;
    before: string | number | null;
    after: string | number | null;
    before_name?: string | null;
    after_name?: string | null;
  }[],
  warnings: string[],
  gearName?: string | null,
) {
  return {
    activity_id: activity.id,
    name: activity.name ?? null,
    description: activity.description ?? null,
    gear_id: activity.gear?.id ?? null,
    gear_name:
      gearName !== undefined ? gearName : (activity.gear?.name ?? null),
    rpe: activity.icu_rpe ?? null,
    feel: activity.feel ?? null,
    race: activity.race ?? false,
    tags: activity.tags ?? [],
    changes,
    warnings,
    url: `https://intervals.icu/activities/${activity.id}`,
  };
}

export const ActivityWriteOutputSchema = z.object({
  activity_id: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  gear_id: z.string().nullable(),
  gear_name: z.string().nullable(),
  rpe: z.number().nullable(),
  feel: z.number().nullable(),
  race: z.boolean().describe("Marked as a race in intervals.icu"),
  tags: z.array(z.string()).describe("All its tags; empty when none"),
  changes: z.array(ActivityWriteChangeSchema),
  warnings: z.array(z.string()),
  url: z.string().describe("intervals.icu web URL for the activity"),
});

// ---------- log-activity ----------
export const LogActivityOutputSchema = z.object({
  logged: z
    .boolean()
    .describe(
      "False when the confirmation was declined or not answered, so nothing was sent",
    ),
  activity: z
    .object({
      activity_id: z.string(),
      name: z.string().nullable(),
      type: z.string().nullable(),
      start_date_local: z.string(),
      distance_km: z.number().nullable().describe("2 dp"),
      moving_time_s: z.number().nullable(),
      description: z.string().nullable(),
      rpe: z.number().nullable(),
      feel: z.number().nullable(),
      training_load: z
        .number()
        .nullable()
        .describe("intervals.icu's own load; null when it computed none"),
      gear_id: z
        .string()
        .nullable()
        .describe("The gear intervals.icu assigned; the call sends none"),
      gear_name: z.string().nullable(),
      url: z.string().describe("intervals.icu web URL for the activity"),
    })
    .nullable()
    .describe("The new activity as freshly re-read; null when not logged"),
  warnings: z.array(z.string()),
});

// ---------- get-split-analysis ----------
const SplitShapeSchema = z.enum(["even", "positive", "negative"]);
const SplitSchema = z.object({
  split: z.number().int().describe("1-based split number"),
  start_m: z.number(),
  end_m: z.number(),
  distance_m: z.number(),
  partial: z
    .boolean()
    .describe("True on a trailing split shorter than a full km"),
  moving_time_s: z.number().int(),
  elapsed_time_s: z.number().int(),
  pace_sec_per_km: z
    .number()
    .nullable()
    .describe("Moving pace per km (extrapolated on a partial split)"),
  pace_min_per_km: z.string().nullable(),
  gap_pace_sec_per_km: z
    .number()
    .nullable()
    .describe("Grade-adjusted (flat-equivalent) pace per km"),
  gap_pace_min_per_km: z.string().nullable(),
  elevation_change_m: z.number().nullable(),
  avg_grade_pct: z.number().nullable(),
  avg_hr: z.number().nullable(),
  avg_cadence: z
    .number()
    .nullable()
    .describe("spm (doubled) for runs, rpm for rides"),
  avg_watts: z.number().nullable(),
});
const SplitElevationResultSchema = z.object({
  elevation_gain_m: SourceGainField,
  verdict: z
    .object({
      gap_shape: SplitShapeSchema.nullable(),
      gap_delta_pct: z.number().nullable(),
      terrain_pct: z.number().nullable(),
      interpretation: z.string(),
    })
    .nullable(),
  splits: z.array(
    SplitSchema.pick({
      split: true,
      partial: true,
      gap_pace_sec_per_km: true,
      gap_pace_min_per_km: true,
      elevation_change_m: true,
      avg_grade_pct: true,
    }),
  ),
});
export const SplitAnalysisOutputSchema = z.object({
  activity_id: z.union([z.string(), z.number()]),
  name: z.string(),
  date: z.string(),
  type: z.string(),
  grade_source: z
    .enum(["grade_smooth", "computed", "none"])
    .describe(
      "grade_smooth when intervals.icu's smoothed-grade stream was used, computed when derived from altitude, none without elevation data (every grade-adjusted field is then null)",
    ),
  elevation_source: ElevationSourceSchema.describe(
    "The altitude stream grade and elevation were read from: corrected is intervals.icu's corrected elevation (the activity has elevation correction on), barometric the recorded altitude. Null when grade_source is not computed",
  ),
  elevation_note: ElevationNoteSchema,
  gap_source: z
    .enum(["model", "intervals.icu"])
    .describe(
      "intervals.icu when grade-adjusted pace here is intervals.icu's own, as in get-activity and get-activity-laps; model when it is computed here from grade. gap_model names the model",
    ),
  gap_model: GapModelSchema.nullable().describe(
    `${GAP_MODEL_TEXT}. Null when there is no grade-adjusted pace`,
  ),
  gap_note: GapNoteSchema,
  verdict: z
    .object({
      shape: SplitShapeSchema.describe(
        "On the clock: positive = second half slower",
      ),
      gap_shape: SplitShapeSchema.nullable().describe(
        "Same, corrected for grade; null without elevation data",
      ),
      first_half_pace_sec_per_km: z.number(),
      second_half_pace_sec_per_km: z.number(),
      first_half_pace_min_per_km: z.string().nullable(),
      second_half_pace_min_per_km: z.string().nullable(),
      first_half_gap_pace_sec_per_km: z.number().nullable(),
      second_half_gap_pace_sec_per_km: z.number().nullable(),
      delta_pct: z
        .number()
        .describe("Pace change second half vs first; positive = slower"),
      gap_delta_pct: z.number().nullable().describe("Same, grade-adjusted"),
      terrain_pct: z
        .number()
        .nullable()
        .describe(
          "Percentage points of delta_pct the terrain accounts for (delta − gap delta)",
        ),
      first_half_elevation_change_m: z.number().nullable(),
      second_half_elevation_change_m: z.number().nullable(),
      interpretation: z.string(),
    })
    .nullable()
    .describe("Null when either half is too short for a verdict to mean much"),
  splits: z.array(SplitSchema),
  fastest_split: z
    .number()
    .int()
    .nullable()
    .describe("Split number, ignoring a trailing partial split"),
  slowest_split: z.number().int().nullable(),
  totals: z.object({
    distance_m: z.number(),
    moving_time_s: z.number().int(),
    moving_time_source: movingTimeSourceField("streams"),
    intervals_icu_moving_time_s: z
      .number()
      .int()
      .nullable()
      .describe(
        "The activity's own moving_time, which get-activity and get-running-summary report; null when intervals.icu has none",
      ),
    elapsed_time_s: z.number().int(),
    elevation_gain_m: z
      .number()
      .nullable()
      .describe(
        "Total ascent in whole metres; null with neither a recorded value nor an altitude stream",
      ),
    elevation_gain_source: z
      .enum(["intervals.icu", "computed"])
      .nullable()
      .describe(
        "intervals.icu: the activity's own total_elevation_gain, as get-activity reports it; computed: summed from the altitude samples with a 3 m hysteresis",
      ),
    avg_pace_sec_per_km: z.number().nullable(),
    avg_pace_min_per_km: z.string().nullable(),
    avg_gap_pace_sec_per_km: z.number().nullable(),
  }),
  elevation_comparison: z
    .object({
      corrected: SplitElevationResultSchema.nullable(),
      barometric: SplitElevationResultSchema.nullable(),
      gap_delta_difference_pts: z
        .number()
        .nullable()
        .describe(
          "Absolute difference of the grade-adjusted second-half change; null without both sources' verdicts",
        ),
      ...elevationComparisonFields(),
    })
    .nullable()
    .describe(comparisonDescription("")),
  wind_by_half: z
    .object({
      first_half: ActivityWindSchema,
      second_half: ActivityWindSchema,
      note: z
        .string()
        .nullable()
        .describe(
          "Set when the halves' headwind shares differ by 30 points or more and the half with the larger share had at least 10.8 km/h of wind. The verdict is not corrected for wind",
        ),
    })
    .nullable()
    .describe(
      "Modelled wind over each of the verdict's halves; null when intervals.icu has no wind for the run, when there is no verdict, or when the wind could not be read",
    ),
  units: z.object({
    distance: z.literal("km"),
    elevation: z.literal("m"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
    grade: z.literal("%"),
    hr: z.literal("bpm"),
    ...cadenceUnitFields(),
    power: z.literal("W"),
  }),
  warnings: z.array(z.string()),
});

// ---------- get-interval-analysis ----------
const IntervalRepSchema = z.object({
  index: z.number().int(),
  start_km: z.number(),
  distance_m: z.number(),
  moving_time_s: z.number().int(),
  moving_time_formatted: z.string(),
  pace_sec_per_km: z.number().nullable(),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Set for Run/TrailRun/VirtualRun only"),
  pace_min_per_100m: swimPaceField(),
  speed_kmh: speedKmhField(),
  avg_hr: z.number().nullable(),
  avg_cadence: z
    .number()
    .nullable()
    .describe("spm (doubled) for runs, rpm for rides"),
  avg_watts: z.number().nullable(),
  intensity_pct: z
    .number()
    .int()
    .nullable()
    .describe(
      "intervals.icu interval intensity: % of the sport's threshold (HR or pace, per the athlete's settings). Null for reps from streams or laps with no intensity",
    ),
});
const RepStructureSchema = z.object({
  rep_count: z
    .number()
    .int()
    .describe("Number of typical reps (within 20% of the median rep time)"),
  rep_time_s: z
    .number()
    .int()
    .describe("Median moving time of the typical reps"),
  rep_distance_m: z
    .number()
    .int()
    .describe("Median distance of the typical reps"),
  pace_sec_per_km: z
    .number()
    .int()
    .nullable()
    .describe("Total time over total distance of the typical reps"),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Set for Run/TrailRun/VirtualRun only"),
  pace_min_per_100m: swimPaceField(),
  speed_kmh: speedKmhField(),
  avg_hr: z
    .number()
    .int()
    .nullable()
    .describe("Time-weighted across the typical reps"),
  intensity_pct: z
    .number()
    .int()
    .nullable()
    .describe(
      "Time-weighted intervals.icu interval intensity; null for reps from streams",
    ),
  pace_drift_pct: z
    .number()
    .nullable()
    .describe("Last typical rep against the first; positive = slower"),
  hr_drift_bpm: z
    .number()
    .nullable()
    .describe("Last typical rep against the first"),
});
const SimilarSessionSchema = RepStructureSchema.extend({
  activity_id: z.string(),
  name: z.string(),
  date: z.string().describe("Local start time"),
  type: z.string(),
  pace_delta_sec_per_km: z
    .number()
    .int()
    .nullable()
    .describe("pace_sec_per_km minus this_session's; positive = slower"),
  hr_delta_bpm: z
    .number()
    .int()
    .nullable()
    .describe("avg_hr minus this_session's; positive = higher"),
});
const SimilarSessionsSchema = z.object({
  status: z
    .enum(["found", "none_found", "not_intervals", "mixed_reps", "unavailable"])
    .describe(
      "not_intervals and mixed_reps make no search; unavailable: the search or the read of the candidates failed, and the rest of the response is still complete",
    ),
  reason: z
    .string()
    .nullable()
    .describe("Why sessions is empty; null when status is found"),
  this_session: RepStructureSchema.nullable().describe(
    "This activity's typical reps, the basis of every comparison",
  ),
  search: z
    .object({
      rep_time_min_s: z.number().int(),
      rep_time_max_s: z.number().int(),
      intensity_min_pct: z
        .number()
        .int()
        .nullable()
        .describe(
          "null: the reps carry no intensity, so any intensity was searched",
        ),
      intensity_max_pct: z.number().int().nullable(),
      rep_count_min: z.number().int(),
      rep_count_max: z.number().int(),
    })
    .nullable()
    .describe(
      "The band sent to intervals.icu's interval search; null when no search ran",
    ),
  candidates: z
    .number()
    .int()
    .describe("Earlier sessions of the same sport the search returned"),
  checked: z
    .number()
    .int()
    .describe("Candidates read and checked from their own laps, newest first"),
  skipped: z.object({
    no_clean_reps: z.number().int().describe("Laps show no clean reps"),
    different_reps: z
      .number()
      .int()
      .describe("Typical rep time or count differs"),
  }),
  sessions: z.array(SimilarSessionSchema).describe("Up to 5, newest first"),
});
export type SimilarSessionsOutput = z.infer<typeof SimilarSessionsSchema>;
const PlannedStepSchema = z.object({
  step: z
    .number()
    .int()
    .describe("Its place in the workout, repeats written out"),
  work_step: z
    .number()
    .int()
    .nullable()
    .describe(
      "Its number among the work steps; null for a warm-up, recovery or cool-down",
    ),
  planned: z.string().describe("The step with its target, as text"),
  lap_index: z
    .number()
    .int()
    .nullable()
    .describe(
      "The lap that ran it, as get-activity-laps numbers them; null with no lap, or for the whole run",
    ),
  last_lap_index: z
    .number()
    .int()
    .nullable()
    .describe(
      "The last lap, when the step ran over several in a row, added up here",
    ),
  goal: z
    .enum(["met", "short", "long"])
    .nullable()
    .describe("Whether the lap reached the step's distance or time"),
  distance_m: z.number().nullable(),
  time_s: z.number().nullable(),
  pace_min_per_km: z.string().nullable(),
  gap_min_per_km: z.string().nullable(),
  avg_hr: z.number().nullable(),
  result: z
    .enum([
      "in_range",
      "faster",
      "slower",
      "higher",
      "lower",
      "not_judged",
      "no_lap",
    ])
    .describe(
      "Against the target range: faster or slower for a pace, higher or lower for a heart rate. no_lap: no lap was found for it, which does not prove that it was skipped",
    ),
  outside_sec_per_km: z
    .number()
    .nullable()
    .describe(
      "Seconds per km outside a pace range; 0 inside it. With two targets, each has its own number",
    ),
  outside_bpm: z
    .number()
    .nullable()
    .describe("bpm outside a heart rate range; 0 inside it"),
  reason: z
    .string()
    .nullable()
    .describe("Why it, or one of its two targets, was not judged"),
});
const PlanComparisonSchema = z.object({
  status: z.enum([
    "matched",
    "not_matched",
    "no_steps",
    "not_paired",
    "unavailable",
  ]),
  reason: z
    .string()
    .nullable()
    .describe("Why there is no comparison; null when matched"),
  event_id: z.number().nullable(),
  name: z.string().nullable(),
  planned_date: z.string().nullable(),
  description: z
    .string()
    .nullable()
    .describe(
      "The workout's text; it can hold a target that no step has. Quote it, do not work out a pace",
    ),
  match_basis: z
    .enum(["index", "goal_order", "whole_run"])
    .nullable()
    .describe(
      "index: one lap per step, in order. goal_order: laps lined up by distance or time, because one was missing or extra. whole_run: a one-step workout against the whole run",
    ),
  work_steps: z.number().int(),
  work_steps_judged: z.number().int(),
  work_steps_in_range: z.number().int(),
  verdict: z.string().nullable(),
  steps: z.array(PlannedStepSchema),
  steps_left_out: z.number().int().describe("Steps after the last one listed"),
});
const TargetSessionSchema = z.object({
  activity_id: z.string(),
  name: z.string(),
  date: z.string(),
  structure: z.string().describe("The planned reps, e.g. 3 x 2 km"),
  rest: z
    .string()
    .nullable()
    .describe("Planned recovery between reps; varied when they differ"),
  target_low_sec_per_km: z.number().describe("The faster end"),
  target_high_sec_per_km: z.number(),
  reps_judged: z
    .number()
    .int()
    .describe(
      "Reps with a lap of their own; the pace, HR and time below cover only these",
    ),
  reps_planned: z.number().int(),
  reps_in_range: z.number().int(),
  work_time_s: z.number(),
  work_pace_sec_per_km: z.number(),
  work_pace_min_per_km: z.string(),
  work_gap_sec_per_km: z
    .number()
    .nullable()
    .describe("Grade-adjusted; null when a rep has none"),
  avg_hr: z
    .number()
    .nullable()
    .describe("Null when a judged rep has no heart rate"),
  efficiency_factor: z
    .number()
    .nullable()
    .describe("m/min per beat over the reps; higher is better"),
  temperature_c: z.number().nullable(),
  indoor: z.boolean(),
});
const TargetProgressSchema = z.object({
  status: z
    .enum(["found", "none_found", "not_comparable", "unavailable"])
    .describe(
      "not_comparable: this activity has no paired plan, no pace target or no laps that show the reps",
    ),
  reason: z.string().nullable().describe("Set unless status is found"),
  this_session: TargetSessionSchema.nullable(),
  sessions: z
    .array(TargetSessionSchema)
    .describe("Earlier sessions at the same target pace, oldest first"),
  progress: z
    .string()
    .nullable()
    .describe("This session against the earliest comparable one"),
  searched_from: z.string().nullable(),
  skipped: z
    .object({
      different_target: z.number().int(),
      no_pace_target: z
        .number()
        .int()
        .describe("Easy runs and others with no pace range of 60 s or more"),
      reps_not_in_laps: z.number().int(),
      not_read: z
        .number()
        .int()
        .describe("Older than the newest 20, or deleted"),
    })
    .describe("Completed planned runs that were left out"),
});
export type TargetProgressOutput = z.infer<typeof TargetProgressSchema>;

export const IntervalAnalysisOutputSchema = z.object({
  activity_id: z.union([z.string(), z.number()]),
  name: z.string(),
  date: z.string(),
  type: z.string(),
  is_intervals: z.boolean(),
  source: z
    .enum(["laps", "streams", "none"])
    .describe(
      "Where the reps came from: clean device laps or stream reconstruction",
    ),
  confidence: z.enum(["high", "medium", "low"]),
  reasoning: z
    .string()
    .describe("Audit trail: rest counts by classification and rep source"),
  reps: z.array(IntervalRepSchema),
  rests: z.array(
    z.object({
      start_time_s: z.number().int(),
      at_km: z.number(),
      duration_s: z.number().int(),
      kind: z.enum(["traffic_light", "recovery", "long_stop", "other_stop"]),
      reason: z.string(),
    }),
  ),
  fade: z
    .object({
      pace_drift_pct: z
        .number()
        .nullable()
        .describe("Positive = last rep slower than first"),
      hr_drift_bpm: z.number().nullable(),
      cadence_drift_pct: z.number().nullable(),
      summary: z.string(),
    })
    .nullable(),
  hr_signal: z
    .object({
      max_hr: z.number().describe("Max HR the share is measured against"),
      max_hr_source: z
        .enum(["athlete_max_hr", "hr_zones", "activity_peak"])
        .describe(
          "athlete_max_hr or the top icu_hr_zones bound; activity_peak (this run's own peak) is a fallback that cannot tell easy from hard",
        ),
      high_intensity_share_pct: z
        .number()
        .describe("% of moving time at ≥ 88% of max_hr"),
      assessment: z.string(),
    })
    .nullable(),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
    hr: z.literal("bpm"),
    ...cadenceUnitFields(),
    power: z.literal("W"),
  }),
  warnings: z.array(z.string()),
  similar: SimilarSessionsSchema.optional().describe(
    "Present only with findSimilar: true",
  ),
  same_target: TargetProgressSchema.optional().describe(
    'Present only with similarBy: "target"',
  ),
  planned: PlanComparisonSchema.optional().describe(
    "Each step of the planned workout this activity is paired with, beside the lap that ran it",
  ),
});

// ---------- intervals.icu reads ----------
function caloriesField() {
  return z
    .number()
    .nullable()
    .describe("Energy in kcal from intervals.icu; null when it has none");
}
const ActivitySummarySchema = z.object({
  id: z.string(),
  date: z
    .string()
    .describe("ISO date YYYY-MM-DD, the date part of start_date_local"),
  start_local: z.string().describe("Full local start timestamp"),
  type: z.string(),
  name: z.string(),
  distance_km: z
    .number()
    .nullable()
    .describe("2 dp; null when the activity recorded no distance"),
  moving_time_s: z.number().int(),
  moving_time: z.string().describe("h:mm:ss, or mm:ss under an hour"),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Set for Run/TrailRun/VirtualRun only"),
  pace_min_per_100m: swimPaceField(),
  speed_kmh: speedKmhField(),
  average_hr: z.number().nullable(),
  load: z.number().nullable().describe("icu_training_load"),
  calories: caloriesField(),
  gear_id: z.string().nullable(),
  source: z.string().nullable(),
  is_strava_stub: z
    .boolean()
    .describe(
      "True when source is STRAVA: details are unavailable through the API",
    ),
  tags: z.array(z.string()).describe("intervals.icu tags; empty when none"),
  race: z.boolean().describe("Marked as a race in intervals.icu"),
  achievement_types: z
    .array(z.string())
    .describe(
      "intervals.icu achievement types this activity set (BEST_PACE, BEST_POWER, LTHR_UP, FTP_UP); empty when none. get-activity has the detail",
    ),
  interval_summary: z
    .array(z.string())
    .describe(
      'intervals.icu\'s interval groups as "<reps>x <duration> <avg HR>", e.g. "10x 4m57s 175bpm"; empty when none. The text names only groups of 2 or more reps',
    ),
  description_excerpt: z
    .string()
    .optional()
    .describe(
      "With textContains or search, when the name does not have the text and the description does: the text around the first match",
    ),
});
export const ActivityListOutputSchema = z.object({
  oldest: z
    .string()
    .describe(
      "ISO date YYYY-MM-DD, inclusive lower bound: the window, or with search and no window the span the matches cover, or with allHistory the first day read",
    ),
  newest: z
    .string()
    .describe(
      "ISO date YYYY-MM-DD, inclusive upper bound: the window, or with search and no window the span the matches cover",
    ),
  search: z
    .string()
    .nullable()
    .describe("The search query, or null for a listing by date"),
  sort: z
    .enum(["newest", "longest"])
    .describe("Order of activities: newest first, or longest distance first"),
  history_note: z
    .string()
    .nullable()
    .describe(
      "With allHistory, the first day read, why the read stopped there and the newest to send for anything older; null otherwise",
    ),
  strava_unchecked: z
    .number()
    .int()
    .describe(
      "Activities synced from Strava left out because they lack the data a filter needs, so they may or may not match",
    ),
  count: z.number().int().describe("Activities included in this response"),
  matched: z
    .number()
    .int()
    .describe("Activities matching the filters before limit truncated them"),
  truncated: z.boolean().describe("True when matched > limit"),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    speed: z.literal("km/h"),
    time: z.literal("s"),
    hr: z.literal("bpm"),
  }),
  activities: z.array(ActivitySummarySchema),
});

// ---------- get-activity ----------
const ActivityLoadSchema = z.object({
  training_load: z.number().nullable().describe("icu_training_load"),
  hr_load: z.number().nullable(),
  pace_load: z.number().nullable(),
  trimp: z.number().nullable(),
  intensity: z.number().nullable().describe("icu_intensity, %"),
});
const HrZoneEntrySchema = z.object({
  zone: z.number().int().describe("1-based zone number"),
  min_bpm: z.number().nullable().describe("0 for zone 1"),
  max_bpm: z.number().nullable(),
  seconds: z.number().int(),
});
const RunningDynamicsSchema = z.object({
  stance_time_ms: z.number().nullable(),
  vertical_oscillation_mm: z.number().nullable(),
  vertical_ratio_pct: z.number().nullable(),
  step_length_mm: z.number().nullable(),
  stride_m: z.number().nullable(),
});
const AchievementSchema = z.object({
  type: z
    .string()
    .describe(
      "intervals.icu achievement type: BEST_PACE, BEST_POWER, LTHR_UP or FTP_UP. LTHR_UP and FTP_UP concern the sport settings of this activity's type: a swim's LTHR_UP is about the swim LTHR, not the run LTHR",
    ),
  message: z
    .string()
    .nullable()
    .describe('intervals.icu\'s own summary, e.g. "1h at 172 bpm"'),
  value: z
    .number()
    .nullable()
    .describe(
      "intervals.icu's value as sent. For LTHR_UP, the LTHR in bpm that intervals.icu estimated from this effort, above the LTHR this activity was analysed with. It does not show that the sport settings changed",
    ),
  duration_s: z
    .number()
    .nullable()
    .describe("Length of the effort behind it, in seconds"),
  distance_m: z
    .number()
    .nullable()
    .describe("Distance of the effort in metres, when intervals.icu sends one"),
  watts: z
    .number()
    .nullable()
    .describe(
      "Power of the effort in W, as sent (BEST_POWER, FTP_UP); not seen live",
    ),
  pace_mps: z
    .number()
    .nullable()
    .describe(
      "Pace of the effort as sent, a speed in m/s like intervals.icu's other pace fields (BEST_PACE); not seen live",
    ),
});
const HrRecoverySchema = z.object({
  drop_bpm: z
    .number()
    .describe("HR fall across the window: start_bpm minus end_bpm"),
  start_bpm: z.number(),
  end_bpm: z.number(),
  window_s: z
    .number()
    .nullable()
    .describe("Window length in seconds; 60 on every activity checked"),
  start_time_s: z
    .number()
    .nullable()
    .describe("Where the window starts, in seconds from the activity start"),
});
const ActivityIntervalEntrySchema = z.object({
  type: z.string().nullable().describe("e.g. WORK, RECOVERY"),
  label: z.string().nullable(),
  distance_km: z.number().nullable(),
  moving_time_s: z.number().int().nullable(),
  moving_time_source: movingTimeSourceField("lap"),
  moving_time_basis: movingTimeBasisField(),
  pace_min_per_km: z.string().nullable().describe("Set for runs only"),
  pace_min_per_100m: swimIntervalPaceField(),
  speed_kmh: speedKmhField(),
  average_hr: z.number().nullable(),
  average_cadence_spm: z
    .number()
    .nullable()
    .describe("Strides doubled to steps/min, runs only"),
  stance_time_ms: z
    .number()
    .nullable()
    .describe("Ground contact time, ms; runs, walks and hikes only"),
  vertical_oscillation_mm: z
    .number()
    .nullable()
    .describe("mm; runs, walks and hikes only"),
  step_length_mm: z
    .number()
    .nullable()
    .describe("mm; runs, walks and hikes only"),
});
export const ActivityDetailOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  date: z
    .string()
    .describe("ISO date YYYY-MM-DD, the date part of start_date_local"),
  start_local: z.string().describe("Full local start timestamp"),
  source: z.string().nullable(),
  is_strava_stub: z
    .boolean()
    .describe(
      "True when source is STRAVA: details are unavailable through the API",
    ),
  indoor: z
    .boolean()
    .describe(
      "True for an indoor activity (intervals.icu's trainer flag: a treadmill run, a trainer ride). It has no GPS, no elevation, no grade-adjusted pace and no weather",
    ),
  device: z.string().nullable(),
  distance_km: z
    .number()
    .nullable()
    .describe("2 dp; null when the activity recorded no distance"),
  moving_time_s: z.number().int(),
  moving_time: z.string().describe("h:mm:ss, or mm:ss under an hour"),
  moving_time_source: movingTimeSourceField("intervals.icu"),
  elapsed_time_s: z.number().int().nullable(),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Set for Run/TrailRun/VirtualRun only"),
  pace_min_per_100m: swimPaceField(),
  speed_kmh: speedKmhField(),
  gap_min_per_km: z
    .string()
    .nullable()
    .describe(
      "Grade-adjusted pace, from the activity's gap field (m/s, same unit as average_speed); runs only",
    ),
  gap_source: z
    .literal("intervals.icu")
    .describe(
      "GAP here is intervals.icu's own gap field, distinct from get-hill-analysis/get-split-analysis's locally-modelled GAP",
    ),
  average_hr: z.number().nullable(),
  max_hr: z.number().nullable(),
  average_cadence_spm: z
    .number()
    .nullable()
    .describe("Strides doubled to steps/min, runs only"),
  elevation_gain_m: z.number().nullable(),
  pool_length_m: z
    .number()
    .nullable()
    .describe("Pool length in metres; pool swims only"),
  lengths: z
    .number()
    .int()
    .nullable()
    .describe("Pool lengths swum; pool swims only"),
  swolf: z
    .number()
    .nullable()
    .describe(
      "intervals.icu's SWOLF: seconds plus strokes per 25 m, whatever the pool length; swims only",
    ),
  distance_per_stroke_m: z
    .number()
    .nullable()
    .describe(
      "Distance over intervals.icu's stroke count (average_cadence × moving_time / 60); swims only",
    ),
  load: ActivityLoadSchema,
  calories: caloriesField(),
  decoupling_pct: z.number().nullable(),
  efficiency_factor: z.number().nullable(),
  rpe: z.number().nullable(),
  feel: z.number().nullable(),
  race: z.boolean().describe("Marked as a race in intervals.icu"),
  tags: z.array(z.string()).describe("intervals.icu tags; empty when none"),
  achievements: z
    .array(AchievementSchema)
    .describe(
      "Bests and threshold rises intervals.icu marked on this activity; empty when none",
    ),
  hr_recovery: HrRecoverySchema.nullable().describe(
    "intervals.icu's heart-rate recovery: the HR drop over a window it picked in this activity (60 s on every activity checked). The window can start before an effort ends; null when it found none",
  ),
  hr_zones: z
    .array(HrZoneEntrySchema)
    .describe("Empty when sport settings or icu_hr_zone_times are unavailable"),
  pace_zone_seconds: z.array(z.number()).nullable(),
  running_dynamics: RunningDynamicsSchema.nullable(),
  intervals: z
    .array(ActivityIntervalEntrySchema)
    .nullable()
    .describe(
      "Null when not requested or the activity has none. A very long list keeps the first intervals that fit the response size limit",
    ),
  interval_count: z
    .number()
    .int()
    .nullable()
    .describe(
      "Every interval the activity has, even when intervals keeps fewer; null when intervals is null",
    ),
  gear_id: z.string().nullable(),
  gear_name: z
    .string()
    .nullable()
    .describe(
      "From the athlete's gear list (list-gear's source, cached 10 minutes); the activity sends only the gear id. Null when the activity has no gear or the gear read fails",
    ),
  weather: ActivityWeatherSchema.nullable().describe(
    "Null when the activity has no weather at all",
  ),
  description: z.string().nullable(),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    speed: z.literal("km/h"),
    time: z.literal("s"),
    hr: z.literal("bpm"),
    elevation: z.literal("m"),
    cadence: z.literal("spm"),
    temp: z.literal("C"),
  }),
});

// ---------- get-activity-streams ----------
/** A downsampled sample: a plain value, `null` where every sample in its
 * bucket was null, or a `[lat, lng]` pair for the `latlng` stream. */
const StreamValueSchema = z.union([
  z.number(),
  z.null(),
  z.tuple([z.number(), z.number()]),
]);
export const ActivityStreamsOutputSchema = z.object({
  activity_id: z.string(),
  type: z.string(),
  original_points: z.number().int(),
  returned_points: z.number().int(),
  requested: z.array(z.string()),
  missing: z
    .array(z.string())
    .describe("Requested types the activity's streams don't include"),
  units: z.record(z.string(), z.string()),
  streams: z.record(z.string(), z.array(StreamValueSchema)),
});

// ---------- list-gear ----------
const GearReminderEntrySchema = z
  .object({
    id: z
      .number()
      .int()
      .optional()
      .describe("Reminder id, for update-gear's resetReminderId"),
    name: z.string().nullable(),
    distance_km: z
      .number()
      .optional()
      .describe("1 dp; the usage after which the reminder fires"),
    distance_used_km: z
      .number()
      .optional()
      .describe("1 dp; usage counted since last_reset or since it was added"),
    days: z.number().optional(),
    last_reset: z
      .string()
      .nullable()
      .optional()
      .describe("When the usage count last restarted (ISO date-time)"),
    percent_used: z.number().optional(),
  })
  .catchall(z.number())
  .describe(
    "Known reminder fields mapped; any other numeric field the API sends passes through raw",
  );
const GearAutoAssignRuleSchema = z.object({
  field: z
    .string()
    .nullable()
    .describe("The activity field the rule tests, e.g. type"),
  operator: z.string().nullable(),
  value: z.unknown().describe('The value it matches, e.g. ["Run"]'),
  not: z.boolean().describe("True when the rule matches the opposite"),
});
/** One gear item, as list-gear and update-gear report it. */
const GearEntrySchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  distance_km: z
    .number()
    .describe(
      "1 dp; includes any starting distance entered in the UI, not just distance logged through this API",
    ),
  activities: z.number().int(),
  retired: z
    .union([z.string(), z.boolean()])
    .nullable()
    .describe("Retirement date; null while the item is in use"),
  purchased: z.string().nullable().describe("Purchase date YYYY-MM-DD"),
  notes: z.string().nullable(),
  reminders: z.array(GearReminderEntrySchema),
  auto_assign: z
    .array(GearAutoAssignRuleSchema)
    .describe("Rules that make intervals.icu put this gear on a new activity"),
});
/** Kept out of GearEntrySchema, which update-gear also returns. */
const GearUsageSchema = z.object({
  oldest: z.string().describe("ISO date YYYY-MM-DD, first day of the window"),
  newest: z.string().describe("Today"),
  days: z.number().int(),
  runs: z.number().int().describe("Runs in the window, with gear or not"),
  runs_without_gear: z.number().int(),
  runs_without_gear_ids: z
    .array(z.string())
    .describe("The newest 10 at most, newest first"),
  strava_unchecked: z
    .number()
    .int()
    .describe("Activities synced from Strava, left out: no gear or distance"),
  gear: z
    .array(
      z.object({
        gear_id: z.string(),
        name: z.string().nullable().describe("Null when not in the gear list"),
        retired: z.boolean(),
        last_worn: z
          .string()
          .nullable()
          .describe(
            "Last day in the window; null means not worn in this window, not never worn",
          ),
        distance_km: z
          .number()
          .describe("Over every activity with this item, walks included"),
        activities: z.number().int(),
        runs: z.number().int(),
        share_pct: z
          .number()
          .nullable()
          .describe(
            "Share of the window's km on gear of the same type; runs with no gear are not in it",
          ),
        longest_run_km: z.number().nullable(),
        rep_sessions: z
          .number()
          .int()
          .describe(
            "Runs with repeated intervals; auto-laps and steady hard runs are not counted",
          ),
        km_per_week: z
          .number()
          .nullable()
          .describe(
            "Rate in the window, from the purchase date when that is later; null under 3 activities or 14 days",
          ),
        reminders: z
          .array(
            z.object({
              id: z.number().nullable(),
              name: z.string().nullable(),
              km_left: z
                .number()
                .describe("1 dp; 0 when reached, below 0 when past"),
              estimated_date: z
                .string()
                .nullable()
                .describe(
                  "When km_per_week reaches it; null when past, over a year away or with no rate",
                ),
            }),
          )
          .describe("Distance reminders only"),
      }),
    )
    .describe(
      "Most km first: every active item, and a retired one only when worn",
    ),
  notes: z.array(z.string()),
});
export const GearListOutputSchema = z.object({
  count: z.number().int(),
  units: z.object({ distance: z.literal("km") }),
  gear: z.array(GearEntrySchema),
  usage: GearUsageSchema.optional().describe("Present only with usageDays"),
});

// ---------- update-gear ----------
/** One field a write changed, echoing the pre-write and post-write values
 * (the post-write value comes from a fresh re-read). Shared by
 * update-wellness and update-gear. */
const WriteChangeSchema = z.object({
  field: z.string(),
  before: z.union([z.string(), z.number(), z.null()]),
  after: z.union([z.string(), z.number(), z.null()]),
});
export const GearWriteOutputSchema = z.object({
  action: z.enum(["retire", "unretire", "add_reminder", "reset_reminder"]),
  gear: GearEntrySchema.describe("The item as freshly re-read"),
  changes: z.array(WriteChangeSchema),
  warnings: z.array(z.string()),
});

// ---------- get-wellness ----------
const intakeField = (what: string) =>
  z.number().optional().describe(`${what}; absent when none synced`);
const intakeAverage = () =>
  z
    .object({
      avg: z.number(),
      days: z.number().int().describe("Logged days averaged, today left out"),
    })
    .optional();
/** Food and fluid averages, shared by the weekly rows and a daily range. */
const WellnessIntakeAveragesSchema = z.object({
  energy_eaten_kcal: intakeAverage(),
  carbohydrates_g: intakeAverage(),
  protein_g: intakeAverage(),
  fluid_l: intakeAverage(),
});
const WellnessDayEntrySchema = z.object({
  date: z.string().describe("ISO date YYYY-MM-DD"),
  hrv_sdnn_ms: z.number().nullable().describe("1 dp"),
  hrv_rmssd_ms: z.number().nullable().describe("1 dp"),
  resting_hr: z.number().nullable(),
  sleep_hours: z.number().nullable().describe("1 dp"),
  sleep_score: z.number().nullable(),
  weight_kg: z.number().nullable(),
  vo2max: z.number().nullable().describe("As synced from the device"),
  steps: z.number().nullable(),
  ctl: z.number().nullable(),
  atl: z.number().nullable(),
  tsb: z.number().nullable().describe("ctl minus atl, 1 dp"),
  ramp_rate: z.number().nullable(),
  readiness: z.number().nullable(),
  soreness: z
    .number()
    .nullable()
    .describe("1 low, 2 average, 3 high, 4 extreme"),
  fatigue: z
    .number()
    .nullable()
    .describe("1 low, 2 average, 3 high, 4 extreme"),
  stress: z.number().nullable().describe("1 low, 2 average, 3 high, 4 extreme"),
  mood: z.number().nullable().describe("1 great, 2 good, 3 OK, 4 grumpy"),
  motivation: z
    .number()
    .nullable()
    .describe("1 extreme, 2 high, 3 average, 4 low"),
  injury: z.number().nullable().describe("1 none, 2 niggle, 3 poor, 4 injured"),
  sleep_quality: z
    .number()
    .nullable()
    .describe("1 great, 2 good, 3 average, 4 poor"),
  spo2: z.number().nullable(),
  respiration: z.number().nullable(),
  comments: z.string().nullable(),
  energy_eaten_kcal: intakeField(
    "Energy eaten as logged, so it can be incomplete",
  ),
  carbohydrates_g: intakeField("Carbohydrate eaten, grams"),
  carbohydrates_g_per_kg: z
    .number()
    .optional()
    .describe("1 dp; present only when the same day has a weight"),
  protein_g: intakeField("Protein eaten, grams"),
  fluid_l: intakeField("Fluid drunk, litres, 2 dp"),
});
const WellnessWeekEntrySchema = z.object({
  week_start: z
    .string()
    .describe(
      "Monday of the week, YYYY-MM-DD; the first and last may be partial",
    ),
  days: z.number().int().describe("Days in the week with a wellness record"),
  hrv_sdnn_ms: z.number().nullable().describe("Mean SDNN, 1 dp"),
  hrv_rmssd_ms: z
    .number()
    .nullable()
    .describe("Mean rMSSD, 1 dp; never mixed with SDNN"),
  resting_hr: z.number().nullable().describe("Mean, 1 dp"),
  sleep_hours: z.number().nullable().describe("Mean, 1 dp"),
  weight_kg: z.number().nullable().describe("Mean, 1 dp"),
  vo2max: z.number().nullable().describe("Mean, 1 dp"),
  steps: z.number().nullable().describe("Mean per day with steps, 1 dp"),
  readiness: z.number().nullable().describe("Mean, 1 dp"),
  soreness: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  fatigue: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  stress: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  mood: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  motivation: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  injury: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  sleep_quality: z.number().nullable().describe("Mean 1 to 4 score, 1 dp"),
  intake: WellnessIntakeAveragesSchema.optional().describe(
    "Food and fluid per logged day; absent when no day has any",
  ),
});
const WellnessBaselineMeasureSchema = z.object({
  avg_7d: z
    .number()
    .nullable()
    .describe("Average of the recent days, 1 dp; null under 4 days"),
  days_7d: z.number().int().describe("Recent days with a value, of 7"),
  avg_60d: z
    .number()
    .nullable()
    .describe("Average of the usual days, 1 dp; null under 30 days"),
  days_60d: z.number().int().describe("Usual days with a value, of 60"),
  usual_low: z
    .number()
    .nullable()
    .describe("avg_60d minus 1 standard deviation of the daily values, 1 dp"),
  usual_high: z
    .number()
    .nullable()
    .describe("avg_60d plus 1 standard deviation of the daily values, 1 dp"),
  status: z
    .enum(["below", "within", "above"])
    .nullable()
    .describe(
      "avg_7d against the usual range, compared before rounding; null when either has too few days",
    ),
});
export const WellnessOutputSchema = z.object({
  oldest: z.string().describe("ISO date YYYY-MM-DD, inclusive lower bound"),
  newest: z.string().describe("ISO date YYYY-MM-DD, inclusive upper bound"),
  count: z.number().int(),
  units: z.object({
    hrv: z.literal("ms"),
    resting_hr: z.literal("bpm"),
    sleep: z.literal("hours"),
    weight: z.literal("kg"),
    spo2: z.literal("%"),
    respiration: z.literal("breaths/min"),
  }),
  hrv_note: z.string(),
  intake_note: z
    .string()
    .optional()
    .describe("What the food and fluid totals can show; absent with none"),
  intake_averages: WellnessIntakeAveragesSchema.optional().describe(
    "Food and fluid per logged day of a daily range; absent with none",
  ),
  days: z
    .array(WellnessDayEntrySchema)
    .describe("Daily rows; empty when the range is past 90 days (see weeks)"),
  last_synced_day: WellnessDayEntrySchema.nullable()
    .optional()
    .describe(
      "Present only for a one-day read of today with no HRV, resting HR or sleep yet: the latest of the 7 days before that has any, or null when none has",
    ),
  baseline: z
    .object({
      recent_oldest: z.string().describe("First of the 7 days averaged"),
      recent_newest: z.string().describe("Last of them: the range's last day"),
      usual_oldest: z.string().describe("First of the 60 days before those 7"),
      usual_newest: z.string(),
      hrv_rmssd_ms: WellnessBaselineMeasureSchema,
      hrv_sdnn_ms: WellnessBaselineMeasureSchema,
      resting_hr: WellnessBaselineMeasureSchema,
      sleep_hours: WellnessBaselineMeasureSchema,
    })
    .optional()
    .describe(
      "The athlete's own usual range and where the 7-day average sits; absent past 90 days",
    ),
  granularity: z
    .literal("weekly")
    .optional()
    .describe("Present only when the range is past 90 days"),
  weeks: z
    .array(WellnessWeekEntrySchema)
    .optional()
    .describe("Weekly means, newest first; present only past 90 days"),
});

// ---------- search-wellness-comments ----------
const scoreField = (scale: string) =>
  z.number().nullable().describe(`${scale}; null when not logged`);
/** One span of training, or the average of two 14-day spans. */
const TRAINING_SPAN = {
  oldest: z.string().describe("ISO date YYYY-MM-DD, inclusive"),
  newest: z.string().describe("ISO date YYYY-MM-DD, inclusive"),
  run_km: z.number(),
  run_days: z.number(),
  longest_run_km: z.number(),
  climb_m: z.number().describe("Over runs"),
  rep_sessions: z
    .number()
    .describe("Runs with repeated intervals; auto-laps are not counted"),
  strength_sessions: z.number().describe("WeightTraining activities"),
};
const NiggleEpisodesSchema = z.object({
  gap_days: z
    .number()
    .int()
    .describe("Days in a row with no mention that end an episode"),
  episode_count: z.number().int(),
  episodes_left_out: z
    .number()
    .int()
    .describe("Older than the newest 5, which episodes holds"),
  activities_oldest: z.string().describe("First day activities were read for"),
  strava_unchecked: z
    .number()
    .int()
    .describe("Activities synced from Strava, not in the figures"),
  since_last_mention: z
    .object({ days: z.number().int(), run_km: z.number() })
    .nullable()
    .describe(
      "From the newest episode's last mention to newest; no mention does not show that it has healed",
    ),
  episodes: z
    .array(
      z.object({
        first_mention: z.string(),
        last_mention: z.string(),
        days_mentioned: z.number().int(),
        worst_injury: scoreField("1 none, 2 niggle, 3 poor, 4 injured"),
        may_start_earlier: z
          .boolean()
          .describe(
            "True when the search starts too close to first_mention to be sure of the start",
          ),
        before: z
          .object({
            ...TRAINING_SPAN,
            gear_first_used: z
              .array(z.string())
              .describe(
                "Gear ids with no earlier use from activities_oldest on; not proof that a pair was new",
              ),
          })
          .describe("Totals for the 14 days before first_mention"),
        earlier_average: z
          .object(TRAINING_SPAN)
          .describe(
            "Average 14 days of the 4 weeks before those, to set beside before",
          ),
        mentions: z
          .array(
            z.object({
              date: z.string(),
              source: z.enum(["wellness_comment", "run_description"]),
              text: z
                .string()
                .describe("It can say that the niggle is gone, so read it"),
              activity_id: z.string().nullable(),
              injury: z.number().nullable(),
              soreness: z.number().nullable(),
            }),
          )
          .describe("Newest first; the first mention is always kept"),
        mentions_left_out: z.number().int(),
      }),
    )
    .describe("Newest first"),
});
export const WellnessCommentSearchOutputSchema = z.object({
  query: z.string().describe("The phrase searched for, trimmed"),
  oldest: z
    .string()
    .describe("ISO date YYYY-MM-DD, the oldest day searched (inclusive)"),
  newest: z.string().describe("ISO date YYYY-MM-DD, inclusive upper bound"),
  all_history: z.boolean(),
  earliest_record: z
    .string()
    .nullable()
    .describe("Oldest day with a wellness record read, or null when none was"),
  days_read: z.number().int().describe("Wellness records read"),
  days_with_comments: z.number().int(),
  match_count: z.number().int().describe("Every matching day in the range"),
  count: z.number().int().describe("Matches in this response"),
  truncated: z
    .boolean()
    .describe(
      "True when limit or the response size limit dropped older matches",
    ),
  search_note: z
    .string()
    .nullable()
    .describe("Why the search stopped where it did, or null for a plain range"),
  matches: z
    .array(
      z.object({
        date: z.string().describe("ISO date YYYY-MM-DD"),
        comments: z.string().describe("The full comment"),
        soreness: scoreField("1 low, 2 average, 3 high, 4 extreme"),
        fatigue: scoreField("1 low, 2 average, 3 high, 4 extreme"),
        stress: scoreField("1 low, 2 average, 3 high, 4 extreme"),
        mood: scoreField("1 great, 2 good, 3 OK, 4 grumpy"),
        motivation: scoreField("1 extreme, 2 high, 3 average, 4 low"),
        injury: scoreField("1 none, 2 niggle, 3 poor, 4 injured"),
        sleep_quality: scoreField("1 great, 2 good, 3 average, 4 poor"),
      }),
    )
    .describe("Newest first; empty with episodes: true"),
  episodes: NiggleEpisodesSchema.optional().describe(
    "Present only with episodes: true",
  ),
});

// ---------- update-wellness ----------
export const WellnessWriteOutputSchema = z.object({
  date: z.string().describe("ISO date YYYY-MM-DD"),
  locked: z
    .boolean()
    .describe(
      "True when the day is locked in intervals.icu, which stops the API changing it",
    ),
  day: WellnessDayEntrySchema.describe(
    "The day as freshly re-read, in get-wellness's shape",
  ),
  changes: z.array(WriteChangeSchema),
  warnings: z.array(z.string()),
});

const RoutePlaceSchema = z.object({
  label: z.string(),
  lat: z.number(),
  lng: z.number(),
});

/** The OpenStreetMap index's measures of a whole route (routeOsmStats), shared by suggestions and stored routes. */
const OSM_MEASURES = {
  crossings_per_km: z
    .number()
    .nullable()
    .describe(
      "Road crossings per km from the server's OpenStreetMap index (crossings and signals within 25 m are one stop); null when the route is outside the index",
    ),
  signals_per_km: z
    .number()
    .nullable()
    .describe(
      "Crossing stops with traffic signals per km; null when not counted",
    ),
  main_road_km: z
    .number()
    .nullable()
    .describe(
      "km on or beside trunk, primary and secondary roads; null when not counted",
    ),
  green_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) within 50 m of a park, water or coastline, or inside a park; null when not counted",
    ),
};

const RouteCandidateSchema = z.object({
  kind: z
    .enum(["past", "generated"])
    .describe(
      "past: one of the athlete's runs; generated: a new route (stitched from sections of past runs when history_share is set)",
    ),
  activity_id: z
    .string()
    .nullable()
    .describe("The past run's intervals.icu id; null for a generated route"),
  name: z.string(),
  date: z
    .string()
    .nullable()
    .describe("The past run's date, YYYY-MM-DD; null for a generated route"),
  shape: z.enum(["loop", "out-and-back", "point-to-point"]),
  route_id: z
    .string()
    .nullable()
    .optional()
    .describe(
      "A generated route's stored id, for view-route-map, export-route or a stitch-route segment; null for a past run (use activity_id)",
    ),
  distance_m: z.number(),
  distance_diff_m: z.number().describe("distance_m minus the planned distance"),
  climb_m: z.number(),
  climb_per_km: z.number(),
  path_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) on off-road paths (footways, paths, tracks, shared cycleways; not street footpaths) from the server's OpenStreetMap index; for a generated route outside it, from OpenRouteService way types; null when unknown",
    ),
  history_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) of a route stitched from the athlete's past runs that follows them; null for any other route",
    ),
  ...OSM_MEASURES,
  park_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) inside a park or within 50 m of one; null when not counted",
    ),
  waterfront_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) within 50 m of the water's edge (coastline, harbour, lake or river bank); null when not counted",
    ),
  score: z
    .number()
    .describe(
      "0-100 running score that orders the routes: paths, known lines, crossings, main roads, backtracking, green and fit to the plan (and the waterfront with prefer waterfront), less 10 for a past run repeated within 7 days",
    ),
  score_breakdown: z
    .object({
      paths: z.number().nullable(),
      known_lines: z.number().nullable(),
      crossings: z.number().nullable(),
      main_roads: z.number().nullable(),
      backtracking: z.number().nullable(),
      green: z.number().nullable(),
      fit: z.number().nullable(),
      waterfront: z.number().nullable(),
      recency: z.number(),
    })
    .describe(
      "Points per factor (maxima 25, 20, 15, 15, 10, 10, 5; with prefer waterfront 15, 15, 15, 10, 5, 5 (parks only), 5 and waterfront 30, else waterfront null; recency 0 or -10), scaled up when the OpenStreetMap index could not measure crossings, main roads, green or waterfront (those are then null; paths is null for a past run with no path share); they add up to score unless it is floored at 0. known_lines gives half its points on lines 3-5 recent runs follow and all on lines 6 or more follow or a saved corridor",
    ),
  known_share: z
    .number()
    .describe(
      "Share (0-1) on lines at least 3 of the athlete's recent runs follow, or a saved corridor",
    ),
  frequent_share: z
    .number()
    .describe(
      "Share (0-1) on lines at least 6 of the athlete's recent runs follow, or a saved corridor",
    ),
  retraced_km: z
    .number()
    .describe("km where the route runs back over itself the other way"),
  notes: z
    .array(z.string())
    .describe("Notes on the route, such as a dead-end spur"),
  hill: z
    .object({
      start_m: z.number(),
      length_m: z.number(),
      grade_pct: z.number(),
    })
    .nullable()
    .describe(
      "A 60-200 m stretch at 5-12% for hill repeats; only looked for with terrain hill-repeats",
    ),
  summary: z.string(),
});

export const RouteSuggestionsOutputSchema = z.object({
  count: z.number().int().describe("Planned runs in the result"),
  generation_available: z
    .boolean()
    .describe(
      "False when ORS_API_KEY is unset: nothing is routed, so only past runs and saved corridors are offered",
    ),
  runs: z.array(
    z.object({
      event_id: z.number().nullable(),
      date: z.string(),
      name: z.string(),
      description: z
        .string()
        .nullable()
        .describe("The planned run's description from the calendar"),
      distance_m: z.number(),
      distance_source: z.enum(["argument", "event"]),
      start: RoutePlaceSchema.extend({
        source: z.enum(["argument", "env", "inferred"]),
        history_runs: z
          .number()
          .int()
          .describe("Recent runs that started near this start"),
      }),
      end: RoutePlaceSchema.nullable(),
      via: RoutePlaceSchema.nullable().describe(
        "The first via point; via_points lists them all",
      ),
      via_points: z
        .array(
          RoutePlaceSchema.extend({
            corridor: z
              .object({
                route_id: z.string(),
                name: z.string(),
                reversed: z.boolean(),
              })
              .nullable()
              .describe(
                "The saved corridor this via is, run end to end; null for a place",
              ),
          }),
        )
        .describe("Places the route passes, in order"),
      shape: z.enum(["loop", "out-and-back", "point-to-point"]),
      terrain: z.enum(["any", "flat", "rolling", "hilly", "hill-repeats"]),
      prefer: z
        .enum(["waterfront"])
        .nullable()
        .describe("What the routes were asked to favour; null for none"),
      candidates: z.array(RouteCandidateSchema),
      routes_note: z
        .string()
        .nullable()
        .describe("Why fewer than 3 routes came back; null otherwise"),
      warnings: z.array(z.string()),
    }),
  ),
  warnings: z.array(z.string()),
});

// ---------- stitch-route / amend-route ----------
const SegmentSourceSchema = z
  .object({
    type: z.enum(["activity", "route", "ors"]),
    activity_id: z.string().optional(),
    route_id: z.string().optional(),
    version: z.number().int().optional(),
    from_km: z
      .number()
      .optional()
      .describe(
        "The source's own km this section starts at; above to_km when it is run the other way",
      ),
    to_km: z.number().optional(),
    purpose: z
      .enum(["route", "out_and_back", "join"])
      .optional()
      .describe("For ors: a routed section, an out-and-back, or a routed gap"),
  })
  .describe("Where the section's track came from");

const StoredRouteSegmentSchema = z.object({
  index: z.number().int().describe("1-based position on the route"),
  kind: z.enum(["activity", "route", "generated", "out_and_back", "join"]),
  label: z.string(),
  source: SegmentSourceSchema,
  from_km: z.number().describe("Route km the section starts at"),
  to_km: z.number(),
  distance_m: z.number(),
  climb_m: z
    .number()
    .nullable()
    .describe("Null when the section has no altitude"),
  climb_source: z
    .enum(["recorded", "elevation_model", "none"])
    .describe(
      "recorded: the run's own altitude; elevation_model: OpenRouteService's",
    ),
  path_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) on paths: OpenRouteService way types, or the OpenStreetMap index for a route suggest-run-route stored; null for a recorded run",
    ),
  flexible: z.boolean().describe("fit_distance may change this section"),
  vias: z.array(
    z.object({
      id: z.string().describe("Pass to amend-route's remove_via or move_via"),
      km: z.number(),
      label: z.string(),
      kind: z.enum(["via", "turnaround"]),
      lat: z.number().describe("Where it was asked for"),
      lng: z.number(),
      snapped_lat: z.number().describe("Where the route passes the via"),
      snapped_lng: z.number(),
      snap_m: z
        .number()
        .describe("Metres from lat,lng to where the route passes it"),
      moved_m: z
        .number()
        .describe(
          "Metres snap through moved it from lat,lng before routing; 0 when it did not",
        ),
      match_name: z
        .string()
        .nullable()
        .describe(
          "What the place lookup matched; null for a lat,lng, a shifted point or a turnaround",
        ),
      match_type: z
        .string()
        .nullable()
        .describe(
          "The match's kind: venue, address, street, neighbourhood, locality, ...",
        ),
    }),
  ),
  notes: z
    .array(z.string())
    .describe("Why a value of this section is estimated or uncertain"),
});

export const StoredRouteOutputSchema = z.object({
  route_id: z.string(),
  name: z.string(),
  version: z.number().int().describe("The version this result describes"),
  latest_version: z.number().int(),
  applied: z
    .boolean()
    .describe(
      "False when nothing was stored: the routing budget ran out (amend-route keeps the latest version)",
    ),
  created: z
    .boolean()
    .describe(
      "False when stitch-route had already stored this exact request, so it returned that route",
    ),
  distance_m: z.number(),
  climb_m: z.number().describe("Sum of the sections' climbs"),
  climb_complete: z
    .boolean()
    .describe("False when a section has no altitude, so climb_m is low"),
  path_share: z
    .number()
    .nullable()
    .describe(
      "Share (0-1) on off-road paths over the whole route from the server's OpenStreetMap index; outside it, the OpenRouteService way-type share over the sections where it is known",
    ),
  path_share_coverage: z
    .number()
    .describe(
      "Share (0-1) of the distance whose path share is known; 1 from the OpenStreetMap index",
    ),
  ...OSM_MEASURES,
  segments: z.array(StoredRouteSegmentSchema),
  change: z
    .object({
      from_version: z.number().int(),
      to_version: z.number().int(),
      distance_change_m: z.number(),
      changed: z.boolean(),
      from_km: z.number().describe("Changed part on the new version"),
      to_km: z.number(),
      old_from_km: z.number().describe("The same part on the old version"),
      old_to_km: z.number(),
    })
    .nullable()
    .describe("What changed from the base version; null for stitch-route"),
  ors_calls: z
    .number()
    .int()
    .describe("OpenRouteService routing calls this call made"),
  warnings: z.array(z.string()),
});

// ---------- list-corridors, manage-corridors ----------
const CorridorEntrySchema = z.object({
  route_id: z.string(),
  name: z.string(),
  length_m: z.number().int(),
  path_share: z
    .number()
    .nullable()
    .describe("Share on paths, 0-1; null outside the OpenStreetMap index"),
  one_way: z.boolean(),
  from_run: z
    .object({
      activity_id: z.string(),
      from_km: z.number(),
      to_km: z.number(),
    })
    .nullable()
    .describe(
      "The past run and its km this corridor was cut from; null when it spans several sections",
    ),
  runs: z
    .number()
    .int()
    .nullable()
    .describe(
      "Runs that follow 80% or more of it, either way, of those in history; get-corridor-efforts times only the ones that follow it all the way from end to end, so it can list fewer; null from manage-corridors, which reads no history",
    ),
  distance_m: z
    .number()
    .int()
    .nullable()
    .describe(
      "Metres from the search point to its nearest point; null from manage-corridors, which reads no history",
    ),
  created_at: z.string(),
});

export const CorridorListOutputSchema = z.object({
  count: z.number().int().describe("Saved corridors"),
  near: z
    .object({ label: z.string(), lat: z.number(), lng: z.number() })
    .nullable()
    .describe(
      "The point corridors are ordered from; null when no start is known",
    ),
  corridors: z
    .array(CorridorEntrySchema)
    .describe("Nearest first; by name when near is null"),
  found: z
    .array(
      z.object({
        n: z.number().int().describe("1-based position in this list"),
        activity_id: z.string(),
        name: z.string(),
        date: z.string(),
        from_km: z.number(),
        to_km: z.number(),
        length_m: z.number().int(),
        runs: z.number().int(),
        overlaps_found: z
          .array(z.number().int())
          .describe("The n of other found stretches this shares a line with"),
        overlaps_corridors: z
          .array(z.string())
          .describe("Names of saved corridors this shares a line with"),
        start_lat: z.number(),
        start_lng: z.number(),
        end_lat: z.number(),
        end_lng: z.number(),
        start_place: z
          .string()
          .nullable()
          .describe(
            "A park or street at this end; null when the OpenStreetMap index has nothing near",
          ),
        end_place: z
          .string()
          .nullable()
          .describe(
            "A park or street at this end; null when the OpenStreetMap index has nothing near",
          ),
      }),
    )
    .describe("Stretches the recent runs repeat that are not saved"),
  through: z
    .array(
      z.object({
        activity_id: z.string(),
        name: z.string(),
        date: z.string(),
        from_km: z.number(),
        to_km: z
          .number()
          .nullable()
          .describe(
            "Null for one place; below from_km means the run went the other way",
          ),
      }),
    )
    .nullable()
    .describe(
      "Runs through the asked places, newest first, at most 10; null when not asked",
    ),
  history: HistoryScopeSchema.describe(
    "The runs that corridors.runs and through looked at",
  ),
  warnings: z.array(z.string()),
});

const EffortVerdictEnum = z.enum(["faster", "slower", "level"]);
const CorridorEffortSchema = z.object({
  activity_id: z.string(),
  name: z.string(),
  date: z.string(),
  from_km: z.number().describe("The run's own km where the pass starts"),
  to_km: z.number(),
  elapsed_s: z.number().int().describe("Clock time, stops included"),
  moving_s: z.number().int().describe("elapsed_s less the stops"),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("From moving time and the run's own recorded distance"),
  gap_min_per_km: z
    .string()
    .nullable()
    .describe("Grade-adjusted pace; null without elevation data"),
  gap_model: GapModelSchema.nullable().describe(
    "The model behind this effort's GAP, and so its efficiency on the gap basis: strava is intervals.icu's own; minetti is computed here, when that is missing or follows another elevation than the run was read on. Two models are not like for like",
  ),
  average_hr: z.number().nullable(),
  efficiency: z
    .number()
    .nullable()
    .describe("m/min per beat, higher is better"),
  efficiency_basis: z.enum(["gap", "pace"]).nullable(),
  temperature_c: z.number().nullable().describe("The whole run's"),
  rank: z
    .number()
    .int()
    .nullable()
    .describe(
      "By elapsed time in this direction: 1 plus the efforts that were clearly faster, so level efforts share a rank; null when not ranked",
    ),
  level_with: z
    .number()
    .int()
    .nullable()
    .describe(
      "Other ranked efforts within the GPS error of this one; null when not ranked",
    ),
  unranked: z.string().nullable().describe("Why there is no rank"),
  previous: z
    .object({
      activity_id: z.string(),
      date: z.string(),
      elapsed_s: z.number().int(),
      change_s: z.number().int().describe("Negative: this effort was faster"),
      verdict: EffortVerdictEnum,
    })
    .nullable()
    .describe("The ranked effort before this one in the same direction"),
});

/** view-run-heatmap's numbers; the lines go to the app alone. */
export const RunHeatmapOutputSchema = z.object({
  oldest: z.string(),
  newest: z.string(),
  activity_type: z.string().nullable().describe("Null for every run type"),
  runs: z.number().int().describe("Runs on the map"),
  from: z
    .string()
    .nullable()
    .describe("The date of the earliest run on the map; null for none"),
  no_gps: z
    .number()
    .int()
    .describe("Runs in the range left out: no outdoor GPS track"),
  not_drawn: z
    .number()
    .int()
    .describe(
      "Older outdoor runs in the range that the map does not have; above 0 the numbers are not for the whole range, and warnings says why",
    ),
  total_km: z.number().describe("The distance of the runs on the map"),
  distinct_km: z
    .number()
    .describe("Kilometres of different lines, each counted once"),
  places: z
    .array(
      z.object({
        name: z
          .string()
          .nullable()
          .describe(
            "A park or street; null when the OpenStreetMap index has nothing near",
          ),
        lat: z.number(),
        lng: z.number(),
        runs: z.number().int(),
        latest: z.string().describe("The date of the latest run there"),
      }),
    )
    .describe("The most-run places, 1 km or more apart, at most 5"),
  corridors: z
    .array(
      z.object({
        route_id: z.string(),
        name: z.string(),
        runs: z
          .number()
          .int()
          .describe(
            "Runs on the map that follow 80% or more of it, either way; get-corridor-efforts times only the ones that follow it all the way from end to end, so it can list fewer",
          ),
      }),
    )
    .describe("The saved corridors, most runs first"),
  warnings: z.array(z.string()),
});

export const CorridorEffortsOutputSchema = z.object({
  activity_id: z
    .string()
    .nullable()
    .describe("The run asked about; null when a corridor was"),
  count: z.number().int().describe("Corridors in the list"),
  corridors: z
    .array(
      z.object({
        route_id: z.string(),
        name: z.string(),
        length_m: z.number().int(),
        ranks: z
          .boolean()
          .describe("False for a corridor too short to rank (under 400 m)"),
        partial_runs: z
          .number()
          .int()
          .nullable()
          .describe(
            "Runs in history that follow 80% or more of it but miss an end or leave the line on the way, so they are not timed; null when an activity was asked about",
          ),
        directions: z
          .array(
            z.object({
              direction: z
                .enum(["stored", "reverse"])
                .describe("As the corridor is saved, or the other way"),
              from_place: z
                .string()
                .nullable()
                .describe(
                  "A park or street where this direction starts; null when the OpenStreetMap index has nothing near",
                ),
              to_place: z.string().nullable(),
              total: z.number().int().describe("Every effort found"),
              ranked: z.number().int().describe("The efforts with a rank"),
              this_run: z
                .number()
                .int()
                .nullable()
                .describe(
                  "How many of the efforts are the activity's own, also those that efforts has no room for; null when a corridor was asked about",
                ),
              best: CorridorEffortSchema.nullable(),
              latest: CorridorEffortSchema.nullable().describe(
                "The newest ranked effort",
              ),
              trend: z
                .object({
                  recent_efforts: z.number().int(),
                  recent_median_s: z.number().int().describe("Elapsed"),
                  recent_median_moving_s: z.number().int(),
                  earlier_efforts: z.number().int(),
                  earlier_median_s: z.number().int().describe("Elapsed"),
                  earlier_median_moving_s: z.number().int(),
                  verdict: EffortVerdictEnum.describe(
                    "The recent median moving time against the earlier one",
                  ),
                })
                .nullable()
                .describe(
                  "The newer half of the ranked efforts against the older half; null under 6",
                ),
              efforts: z
                .array(CorridorEffortSchema)
                .describe(
                  "Newest first, at most 20; with an activity, only that run's, all that fit",
                ),
            }),
          )
          .describe("The directions that were run, never compared"),
      }),
    )
    .describe("With an activity, the saved corridors that run covered"),
  history: HistoryScopeSchema,
  warnings: z.array(z.string()),
});

export const CorridorResultOutputSchema = z.object({
  action: z.enum(["add", "rename", "set_one_way", "delete", "recut"]),
  corridor: CorridorEntrySchema.nullable().describe("Null after delete"),
  created: z.boolean().describe("add only: false when it was already saved"),
  deleted: z.boolean(),
  warnings: z.array(z.string()),
});

// ---------- export-route ----------
export const RouteExportOutputSchema = z.object({
  format: z.enum(["gpx", "geojson"]),
  name: z.string(),
  route_id: z.string().nullable(),
  version: z.number().int().nullable(),
  activity_id: z.string().nullable(),
  distance_m: z.number(),
  points: z.number().int().describe("Track points in the file"),
  simplified_m: z
    .number()
    .describe("Tolerance the track was simplified to, metres"),
  waypoints: z.number().int().describe("Km markers and pins in the file"),
  uri: z.string().describe("The attached file's URI"),
  download_url: z
    .string()
    .nullable()
    .describe(
      "A browser link that downloads the file, for 1 hour; null when the server has no PUBLIC_URL",
    ),
  download_expires_at: z
    .string()
    .nullable()
    .describe("When download_url stops working, ISO 8601"),
  warnings: z.array(z.string()),
});

// ---------- dev-only schema drift guard ----------
export function warnOnSchemaDrift<T>(
  toolName: string,
  schema: z.ZodType<T>,
  value: unknown,
): void {
  if (process.env.NODE_ENV === "production") return;
  const result = schema.safeParse(value);
  if (!result.success) {
    console.error(
      `[${toolName}] structuredContent schema drift:`,
      result.error,
    );
  }
}

// ---------- get-best-efforts ----------
const BestEffortEntrySchema = z.object({
  rank: z.number().int(),
  time_seconds: z
    .number()
    .describe("Elapsed seconds across the stretch; a stop inside it counts"),
  time_formatted: z.string(),
  pace_min_per_km: z.string().nullable().describe("null for a swim best"),
  pace_min_per_100m: z
    .string()
    .nullable()
    .optional()
    .describe('m:ss per 100 m; swim bests only (sport: "swim")'),
  distance_m: z
    .number()
    .describe(
      "Metres the time covers: the requested distance with id, or over a window the matched curve point",
    ),
  date: z.string().describe("ISO date YYYY-MM-DD"),
  activity_id: z.string(),
  activity_name: z.string(),
  race: z.boolean(),
  start_km: z
    .number()
    .nullable()
    .describe(
      "With id: km into the run where the stretch starts; null over a window",
    ),
  end_km: z
    .number()
    .nullable()
    .describe(
      "With id: km into the run where the stretch ends; null over a window",
    ),
  stopped_seconds: z
    .number()
    .int()
    .nullable()
    .describe(
      "With id: seconds of the time spent stopped (an auto-pause gap, or speed under 0.5 m/s); null over a window",
    ),
});
export const BestEffortsOutputSchema = z.object({
  mode: z
    .enum(["window", "activity"])
    .describe(
      '"window" searched your history; "activity" searched the one run in activity',
    ),
  window: z
    .object({
      id: z.string().describe('"all", "1y", "90d", or "r.<oldest>.<newest>"'),
      oldest: z.string().describe("ISO date YYYY-MM-DD"),
      newest: z.string().describe("ISO date YYYY-MM-DD"),
    })
    .nullable()
    .describe("The searched range; null with id"),
  activity: z
    .object({
      id: z.string(),
      name: z.string(),
      date: z.string().describe("ISO date YYYY-MM-DD"),
      type: z.string(),
      covered_km: z
        .number()
        .describe(
          "Distance the run's distance stream covers, km, rounded down",
        ),
    })
    .nullable()
    .describe("The searched run; null over a window"),
  top_n: z.number().int(),
  grade_adjusted: z
    .boolean()
    .describe(
      "true: times and paces are grade-adjusted (gap: true over a window)",
    ),
  sport: z
    .literal("swim")
    .optional()
    .describe(
      'Set for swim bests (sport: "swim"): each pace is pace_min_per_100m, units.pace does not apply. Absent for runs',
    ),
  units: z.object({
    time: z.literal("s"),
    pace: z.literal("min/km"),
  }),
  note: z
    .string()
    .describe(
      "Time basis: elapsed time across the fastest stretch (intervals.icu's pace-curve rule); a stop inside it counts",
    ),
  best_efforts: z.record(z.string(), z.array(BestEffortEntrySchema)),
  missing: z
    .array(z.string())
    .describe(
      "Requested distances with no result: over a window, no curve point within tolerance (2% of the target or 50m, whichever is larger); with id, longer than the run or only inside parts marked to ignore for pace",
    ),
  warnings: z.array(z.string()),
  progression: z
    .object({
      unit: z.enum(["month", "quarter", "year"]),
      periods: z
        .array(
          z.object({
            id: z.string().describe('"r.<oldest>.<newest>"'),
            oldest: z.string().describe("ISO date YYYY-MM-DD"),
            newest: z.string().describe("ISO date YYYY-MM-DD"),
            has_runs: z
              .boolean()
              .describe("False when the period holds no runs"),
            best_efforts: z
              .record(z.string(), z.array(BestEffortEntrySchema))
              .describe("Each distance's best in the period (rank 1 only)"),
            missing: z.array(z.string()),
            critical_speed: z
              .object({
                meters_per_sec: z.number(),
                pace_min_per_km: z.string(),
              })
              .nullable()
              .describe(
                "intervals.icu's critical-speed model for the period; null when it gives none",
              ),
          }),
        )
        .describe("Calendar periods of the window, oldest first, at most 12"),
      left_out: z
        .number()
        .int()
        .describe("Older periods of the window not reported"),
    })
    .optional()
    .describe("Only with progression: the window split by calendar period"),
});

// ---------- get-race-prediction ----------
const PredictionSourceSchema = z.object({
  name: z.string().describe("A label for the effort, e.g. '5000 m'"),
  distance_m: z.number(),
  time_seconds: z.number().int(),
  time_formatted: z.string(),
  date: z.string().describe("ISO date YYYY-MM-DD"),
  activity_id: z.string(),
  activity_name: z.string(),
});
const PredictionContributionSchema = z.object({
  source: PredictionSourceSchema,
  predicted_seconds: z.number().int(),
  predicted_formatted: z.string(),
  age_days: z.number().int(),
  weight: z
    .number()
    .describe("Recency x extrapolation weight in the consensus"),
});
const CriticalSpeedPredictionSchema = z
  .object({
    predicted_seconds: z.number().int(),
    predicted_formatted: z.string(),
    pace_sec_per_km: z.number().nullable(),
    pace_min_per_km: z.string().nullable(),
    within_model_range: z
      .boolean()
      .describe(
        "True when the predicted time falls inside the model's roughly 3-60 minute validity window",
      ),
  })
  .nullable()
  .describe(
    "intervals.icu's critical-speed prediction at this distance; null when no CS model is available or the target does not exceed dPrime",
  );
const RacePredictionEntrySchema = z.object({
  distance: z.string(),
  distance_m: z.number(),
  predicted_seconds: z.number().int(),
  predicted_formatted: z.string(),
  pace_sec_per_km: z.number().nullable(),
  pace_min_per_km: z.string().nullable(),
  confidence: z.enum(["high", "medium", "low"]),
  confidence_notes: z.array(z.string()),
  primary_source: PredictionSourceSchema.describe(
    "The pace-curve point driving the estimate",
  ),
  spread: z
    .object({
      fastest_seconds: z.number().int(),
      slowest_seconds: z.number().int(),
      range_seconds: z.number().int(),
      range_pct: z.number(),
    })
    .nullable()
    .describe("Disagreement across sources; null with a single source"),
  contributions: z.array(PredictionContributionSchema),
  critical_speed: CriticalSpeedPredictionSchema,
});
const SplitRowSchema = z.object({
  index: z.number().int(),
  cumulative_m: z.number(),
  segment_m: z
    .number()
    .describe("Length of this split; the last may be partial"),
  split_seconds: z.number(),
  split_formatted: z.string(),
  cumulative_seconds: z.number(),
  cumulative_formatted: z.string(),
  pace_sec_per_km: z.number().describe("Pace over this split, per full km"),
  pace_min_per_km: z.string().describe("Pace over this split, per full km"),
});
const SplitPlanSchema = z.object({
  unit: z.enum(["km"]),
  strategy: z.enum(["even", "negative"]),
  negative_split_pct: z.number(),
  total_seconds: z.number().int(),
  total_formatted: z.string(),
  splits: z.array(SplitRowSchema),
});
const RaceCourseSchema = z.object({
  type: z.enum(["activity", "route"]),
  id: z.string(),
  version: z.number().int().nullable().describe("The route's version"),
  name: z.string(),
  distance_m: z.number().describe("The course's own length"),
  distance_difference_m: z
    .number()
    .describe("Course length minus race distance; the table is scaled for it"),
  climb_m: z.number().int(),
  descent_m: z.number().int(),
  elevation_source: z
    .string()
    .nullable()
    .describe(
      "corrected or barometric (an activity); recorded, elevation_model or both joined by + (a route); null with no altitude",
    ),
  grade_model: z
    .string()
    .describe("The model that turns grade into time at an even effort"),
  cost_seconds: z
    .number()
    .int()
    .describe(
      "Estimated seconds the hills add against a flat course at the same effort; negative when the course is faster than flat. A goal time already includes them, a prediction does not",
    ),
  flat_equivalent_seconds: z
    .number()
    .int()
    .nullable()
    .describe("With a goal: the flat time that takes the same effort"),
  splits: z
    .array(
      SplitRowSchema.extend({
        climb_m: z.number().int(),
        descent_m: z.number().int(),
      }),
    )
    .describe("Splits at an even effort; they end on target.total_seconds"),
  climbs: z
    .array(
      z.object({
        from_km: z.number().describe("Race km"),
        to_km: z.number(),
        gain_m: z.number().int(),
        avg_grade_pct: z.number(),
        extra_seconds: z
          .number()
          .int()
          .describe("Seconds to allow over flat ground at the same effort"),
      }),
    )
    .describe("The main climbs, in course order"),
});
export const RunningBreaksOutputSchema = z.object({
  oldest: z.string(),
  newest: z.string(),
  min_days: z.number().int(),
  first_run_found: z
    .string()
    .nullable()
    .describe("The first run in the days read; days before it are no break"),
  break_count: z.number().int().describe("All breaks; the list can be cut"),
  breaks: z
    .array(
      z.object({
        last_run_before: z.string(),
        start: z.string().describe("First day without a run"),
        end: z.string().describe("Last day without a run"),
        days: z.number().int(),
        first_run_after: z
          .string()
          .nullable()
          .describe("Null while the break goes on"),
        before_km_per_week: z
          .number()
          .describe("Average of the 28 days up to last_run_before"),
        before_note: z
          .enum(["no_earlier_run", "another_break", "no_distance"])
          .nullable()
          .describe("Why before_km_per_week is not a fair level"),
        return_status: z.enum([
          "reached",
          "not_yet",
          "next_break_first",
          "no_level",
          "still_in_break",
        ]),
        weeks_to_level: z
          .number()
          .int()
          .nullable()
          .describe(
            "The first week back with at least before_km_per_week; 1 is the first week",
          ),
        return_weeks: z
          .array(
            z.object({
              week: z.number().int(),
              start: z.string(),
              days: z
                .number()
                .int()
                .describe(
                  "Under 7 when the week is not over, or a break cut it",
                ),
              runs: z.number().int(),
              distance_km: z.number(),
            }),
          )
          .describe("From the first run back, at most 8 weeks"),
        other_training: z
          .object({
            activities: z.number().int(),
            moving_time_s: z.number(),
            load: z.number(),
            without_load: z
              .number()
              .int()
              .describe("Activities with no load, counted as 0 in load"),
            types: z.array(z.string()),
          })
          .describe("Activities in the break that are not runs"),
        strava_unreadable: z
          .number()
          .int()
          .describe(
            "Strava activities in the break without data; one can be a run",
          ),
        distance_unknown: z
          .number()
          .int()
          .describe(
            "Runs without a distance and unreadable Strava activities in the weeks before and after; each can make a weekly distance too low",
          ),
        wellness_notes: z
          .array(
            z.object({
              date: z.string(),
              injury: z.number().nullable().describe("2 Niggle to 4 Injured"),
              comment: z.string().nullable(),
            }),
          )
          .describe(
            "From 14 days before to 7 days after last_run_before. Not a known cause",
          ),
        wellness_notes_left_out: z.number().int(),
      }),
    )
    .describe("Newest first"),
  warnings: z.array(z.string()),
  units: z.object({ distance: z.literal("km"), time: z.literal("s") }),
});

const PastRunRefSchema = z.object({
  id: z.string(),
  date: z.string(),
  name: z.string(),
  distance_km: z.number(),
  time_seconds: z.number().int().describe("Start to finish, stops included"),
});

export const CheckRacePredictionsOutputSchema = z.object({
  searched: z
    .object({ oldest: z.string(), newest: z.string() })
    .describe("Where marked races were looked for"),
  races: z
    .array(
      PastRunRefSchema.extend({
        marked_as_race: z.boolean(),
        moving_time_seconds: z.number().nullable(),
        predicted_seconds: z
          .number()
          .int()
          .nullable()
          .describe(
            "For distance_km, from efforts before that day only; null with none",
          ),
        prediction_distance_m: z
          .number()
          .nullable()
          .describe(
            "The distance get-race-prediction's rules were asked for: the standard one within 3%, else the nearest curve distance",
          ),
        prediction_distance_seconds: z
          .number()
          .int()
          .nullable()
          .describe(
            "Their time for it, which predicted_seconds brings to distance_km",
          ),
        difference_seconds: z
          .number()
          .int()
          .nullable()
          .describe("Above 0: slower than predicted"),
        difference_pct: z.number().nullable(),
        confidence: z.enum(["high", "medium", "low"]).nullable(),
        confidence_notes: z.array(z.string()),
        based_on: z
          .object({
            activity_id: z.string(),
            activity_name: z.string(),
            date: z.string(),
            distance_m: z.number(),
            time_seconds: z.number(),
          })
          .nullable()
          .describe("The effort with the most weight in the prediction"),
        elevation_gain_m: z.number().nullable(),
        temperature_c: z
          .number()
          .nullable()
          .describe("From temperature_source only"),
      }),
    )
    .describe("Newest first"),
  judged: z.number().int().describe("Races with a prediction"),
  summary: z
    .object({
      races: z.number().int(),
      mean_difference_pct: z
        .number()
        .describe("Above 0: slower than predicted on average"),
      mean_error_pct: z.number().describe("Average size, either direction"),
      slower_than_predicted: z.number().int(),
      faster_than_predicted: z.number().int(),
    })
    .nullable()
    .describe("Null with fewer than 3 judged races: too few to judge"),
  candidate_count: z.number().int(),
  candidates: z
    .array(PastRunRefSchema)
    .describe(
      "Runs not marked as a race that may be one. Not judged: ask the athlete, then pass their ids",
    ),
  temperature_source: z.enum(["intervals.icu", "file"]).nullable(),
  warnings: z.array(z.string()),
  units: z.object({
    distance: z.literal("km"),
    time: z.literal("s"),
    elevation: z.literal("m"),
  }),
});

export const RacePredictionOutputSchema = z.object({
  predictions: z.array(RacePredictionEntrySchema),
  target: z
    .object({
      distance: z.string(),
      distance_m: z.number(),
      /** "goal" when the caller supplied a goal time, else "predicted". */
      basis: z.enum(["goal", "predicted"]),
      total_seconds: z.number().int(),
      total_formatted: z.string(),
      pace_sec_per_km: z.number().nullable(),
      pace_min_per_km: z.string().nullable(),
      /** Seconds the goal is faster (negative) or slower than the prediction. */
      goal_vs_predicted_seconds: z.number().int().nullable(),
      goal_assessment: z
        .string()
        .nullable()
        .describe(
          "How realistic the goal is. With a course it compares course.flat_equivalent_seconds with the prediction, not the goal itself",
        ),
      splits: z.array(SplitPlanSchema),
      course: RaceCourseSchema.nullable().describe(
        "Splits for the course's hills; null when no course was given",
      ),
    })
    .nullable()
    .describe("Set only when raceDistance was supplied"),
  sources: z
    .array(PredictionSourceSchema)
    .describe("Pace-curve points used as prediction inputs, shortest first"),
  critical_speed_model: z
    .object({
      critical_speed_min_per_km: z.string(),
      d_prime_m: z.number(),
      r2: z.number(),
      source: z
        .enum(["90d", "all"])
        .describe(
          "Which pace curve the fit came from: 90d (current fitness) preferred, all as fallback",
        ),
    })
    .nullable()
    .describe(
      "intervals.icu's type: CS model from the athlete's pace curve; null when no fit is available",
    ),
  units: z.object({
    distance: z.literal("m"),
    pace: z.literal("min/km"),
    time: z.literal("s"),
  }),
  warnings: z.array(z.string()),
  method: z.string(),
});

// ---------- get-activity-laps ----------
const IntervalsLapEntrySchema = z.object({
  lap_index: z
    .number()
    .int()
    .describe("1-based; icu_intervals carry no lap number of their own"),
  type: z.string().nullable().describe("e.g. WORK, RECOVERY"),
  label: z.string().nullable(),
  distance_km: z.number().nullable(),
  moving_time_s: z.number().int().nullable(),
  moving_time: z.string().describe("h:mm:ss, or mm:ss under an hour"),
  moving_time_source: movingTimeSourceField("lap"),
  moving_time_basis: movingTimeBasisField(),
  elapsed_time_s: z.number().int().nullable(),
  pace_min_per_km: z
    .string()
    .nullable()
    .describe("Set for Run/TrailRun/VirtualRun only"),
  gap_min_per_km: z
    .string()
    .nullable()
    .describe(
      "Grade-adjusted pace from the interval's gap field (m/s, same unit as average_speed); runs only",
    ),
  gap_source: z
    .literal("intervals.icu")
    .describe(
      "GAP here is intervals.icu's own gap field, distinct from get-hill-analysis/get-split-analysis's locally-modelled GAP",
    ),
  pace_min_per_100m: swimIntervalPaceField(),
  speed_kmh: speedKmhField(),
  average_hr: z.number().nullable(),
  max_hr: z.number().nullable(),
  average_cadence: z
    .number()
    .nullable()
    .describe(
      "Strides doubled to steps/min for a step-cadence type, raw rpm otherwise; see units.cadence",
    ),
  average_watts: z.number().nullable(),
  elevation_gain_m: z.number().nullable(),
  average_gradient_pct: z.number().nullable(),
});
export const ActivityLapsOutputSchema = z.object({
  activity_id: z.string(),
  activity_name: z.string(),
  sport_type: z.string(),
  lap_count: z.number().int(),
  lap_source: z
    .literal("intervals.icu intervals")
    .describe("icu_intervals, usually mirroring the device's laps"),
  device_lap_count: z
    .number()
    .int()
    .nullable()
    .describe("icu_lap_count; may differ from lap_count"),
  intervals_edited: z.boolean().nullable().describe("icu_intervals_edited"),
  units: z.object({
    distance: z.literal("km"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    speed: z.literal("km/h"),
    time: z.literal("s"),
    hr: z.literal("bpm"),
    elevation: z.literal("m"),
    ...cadenceUnitFields(),
    gradient: z.literal("%"),
  }),
  laps: z.array(IntervalsLapEntrySchema),
});

// ---------- get-running-summary ----------
// A thin wrapper over get-activity: every ActivityDetailOutputSchema field,
// plus run-specific assessments and a lap breakdown. No power fields.
const HrZoneSummaryEntrySchema = z.object({
  zone: z.number().int().describe("1-based zone number"),
  min_bpm: z.number().nullable().describe("0 for zone 1"),
  max_bpm: z
    .number()
    .nullable()
    .describe("null only for an open-ended top bucket"),
  seconds: z.number().int(),
  percent: z.number().describe("Share of recorded zone time, 1 dp"),
});
const AerobicSourceSchema = z
  .enum(["intervals.icu", "computed"])
  .nullable()
  .describe(
    "intervals.icu: its own value (basis not reported); computed: from the streams, as get-aerobic-analysis computes it, because intervals.icu has none; null when there is no value",
  );
const LOAD_VS_PLANNED_TEXT =
  "intervals.icu's compliance: actual load as a percentage of planned load. Not a measure of pace";
const RunPlanSchema = z.object({
  status: z
    .enum(["found", "not_paired", "unavailable"])
    .describe(
      "not_paired: intervals.icu links no planned workout to this run. unavailable: it could not be read",
    ),
  reason: z.string().nullable().describe("Set unless status is found"),
  workout: z
    .object({
      event_id: z.number(),
      date: z
        .string()
        .describe("The planned day, which can differ from the day it was run"),
      name: z.string(),
      planned_distance_km: z.number().nullable(),
      planned_time_s: z.number().nullable(),
      planned_load: z.number().nullable(),
      steps: z
        .array(z.string())
        .describe("One line per step; a repeat is one line with its count"),
      target_source: z
        .string()
        .describe(
          "Where the targets of the main steps are: steps, some_steps, text (the step text or description) or none",
        ),
      description: z
        .string()
        .nullable()
        .describe("Null when every main step has a target"),
      load_vs_planned_pct: z.number().nullable().describe(LOAD_VS_PLANNED_TEXT),
      warning: z.string().nullable(),
    })
    .nullable(),
});
export const RunningSummaryOutputSchema = ActivityDetailOutputSchema.omit({
  intervals: true,
  interval_count: true,
}).extend({
  decoupling_source: AerobicSourceSchema,
  efficiency_factor_source: AerobicSourceSchema,
  aerobic_basis: z
    .enum(["gap", "pace"])
    .nullable()
    .describe(
      "Basis of the computed values: gap (grade-adjusted; efficiency factor in m/min per beat) or pace when the activity has no elevation data; null when nothing was computed",
    ),
  aerobic_note: z
    .string()
    .nullable()
    .describe(
      "Why a missing value was not computed (no streams, no heart rate), or a warning on the computed values",
    ),
  elevation_source: ElevationSourceSchema.describe(
    "The altitude stream the computed values read on the gap basis: corrected is intervals.icu's corrected elevation, barometric the recorded altitude. Null when nothing was computed on the gap basis",
  ),
  elevation_note: ElevationNoteSchema,
  gap_model: GapModelSchema.nullable().describe(
    `${GAP_MODEL_TEXT}. For the computed values; null when nothing was computed on the gap basis`,
  ),
  gap_note: GapNoteSchema,
  cadence_assessment: z
    .string()
    .nullable()
    .describe("From average_cadence_spm via assessCadence"),
  hr_zone_summary: z
    .object({
      source: z
        .union([z.literal("activity"), z.literal("sport_settings")])
        .describe(
          "Bounds from the activity's own icu_hr_zones when present, else the Run sport settings group",
        ),
      total_seconds: z.number().int(),
      zones: z.array(HrZoneSummaryEntrySchema),
    })
    .nullable()
    .describe(
      "Null when no zone bounds match the recorded zone time count; see hr_zone_note",
    ),
  hr_zone_note: z
    .string()
    .nullable()
    .describe("Set when hr_zone_summary is omitted, explaining why"),
  dynamics_assessment: z
    .object({
      vertical_oscillation: z.string().nullable(),
      ground_contact_time: z.string().nullable(),
    })
    .nullable()
    .describe("Only set when running_dynamics is present"),
  planned: RunPlanSchema.optional().describe(
    "What the run was meant to be; get-interval-analysis sets its steps against the laps",
  ),
  laps: z.array(IntervalsLapEntrySchema).describe("From mapIntervalsToLaps"),
});

// ---------- get-running-dynamics ----------
const DynamicsStatusSchema = z.union([
  z.literal("within"),
  z.literal("high"),
  z.literal("low"),
]);
const DynamicsMetricAssessmentSchema = z.object({
  value: z.number().nullable(),
  target: z.string(),
  status: DynamicsStatusSchema.nullable().describe("Null when value is null"),
  message: z.string().nullable(),
});
const RunningDynamicsAveragesSchema = z.object({
  stance_time_ms: z.number().nullable(),
  vertical_oscillation_mm: z.number().nullable(),
  vertical_ratio_pct: z
    .number()
    .nullable()
    .describe("No assessed status; reported for context only"),
  step_length_mm: z.number().nullable(),
  stride_m: z.number().nullable(),
  cadence_spm: z.number().nullable(),
});
const RunningDynamicsIntervalRowSchema = z.object({
  lap_index: z
    .number()
    .int()
    .describe("1-based position in icu_intervals, WORK rows only"),
  label: z.string().nullable(),
  distance_km: z.number().nullable(),
  pace_sec_per_km: z.number().nullable(),
  pace_min_per_km: z.string().nullable(),
  stance_time_ms: z.number().nullable(),
  stance_time_status: DynamicsStatusSchema.nullable(),
  vertical_oscillation_mm: z.number().nullable(),
  vertical_oscillation_status: DynamicsStatusSchema.nullable(),
  vertical_ratio_pct: z.number().nullable(),
  step_length_mm: z.number().nullable(),
  stride_m: z.number().nullable(),
  cadence_spm: z.number().nullable(),
});
export const RunningDynamicsOutputSchema = z.object({
  activity_id: z.string(),
  activity_name: z.string(),
  type: z.string(),
  has_dynamics: z.boolean(),
  message: z
    .string()
    .nullable()
    .describe("Set when the device/activity type recorded no running dynamics"),
  averages: RunningDynamicsAveragesSchema.nullable(),
  assessments: z
    .object({
      vertical_oscillation: DynamicsMetricAssessmentSchema,
      ground_contact_time: DynamicsMetricAssessmentSchema,
    })
    .nullable(),
  intervals: z
    .array(RunningDynamicsIntervalRowSchema)
    .describe(
      "WORK intervals only, from fromLap; empty when includeIntervals is false. A very long list keeps the first rows that fit the response size limit",
    ),
  interval_count: z
    .number()
    .int()
    .describe(
      "Every WORK interval the activity has, even when intervals keeps fewer",
    ),
  units: z.object({
    stance_time: z.literal("ms"),
    vertical_oscillation: z.literal("mm"),
    vertical_ratio: z.literal("%"),
    step_length: z.literal("mm"),
    stride: z.literal("m"),
    cadence: z.literal("spm"),
    pace: z.literal("min/km"),
  }),
});

// ---------- get-planned-workouts ----------
const DoneActivityFields = {
  activity_id: z.string(),
  date: z
    .string()
    .describe("The day it was recorded; can differ from the planned day"),
  type: z.string(),
  name: z.string(),
  distance_km: z.number().nullable(),
  moving_time_s: z.number().nullable(),
  pace_min_per_km: z.string().nullable().describe("Runs only"),
  pace_min_per_100m: z.string().nullable().describe("Swims only"),
  speed_kmh: z.number().nullable().describe("Other sports only"),
  load: z.number().nullable(),
};
const PlannedWorkoutSchema = z.object({
  event_id: z.number(),
  date: z.string(),
  type: z.string(),
  name: z.string(),
  status: z
    .string()
    .describe(
      "done (intervals.icu paired it with an activity), to_do (today or later), or not_done (a past day with no paired activity)",
    ),
  planned_distance_km: z.number().nullable(),
  planned_time_s: z.number().nullable(),
  planned_load: z.number().nullable(),
  steps: z
    .array(z.string())
    .describe("One line per step; a repeat is one line with its count"),
  target_source: z
    .string()
    .describe(
      "Where the targets of the main steps are: steps (all have one), some_steps, text (none has one, so read the step text and description), or none",
    ),
  description: z.string().nullable().describe("Ends in (cut) when shortened"),
  activity_id: z.string().nullable(),
  done: z
    .object(DoneActivityFields)
    .nullable()
    .describe(
      "The activity that completed it; null when not done, or when it was not among the activities read",
    ),
  load_vs_planned_pct: z.number().nullable().describe(LOAD_VS_PLANNED_TEXT),
  warning: z.string().nullable(),
});
const PlannedWeekSchema = z.object({
  week_starting: z.string().describe("Monday"),
  from: z.string().describe("First day of this week that was read"),
  to: z.string().describe("Last day of this week that was read"),
  whole_week: z
    .boolean()
    .describe("False when the dates asked for cut this week short"),
  planned_runs: z.number(),
  planned_km: z.number(),
  planned_time_s: z.number(),
  planned_load: z.number(),
  planned_runs_without_distance: z
    .number()
    .describe("Counted as 0 in planned_km"),
  planned_runs_without_load: z
    .number()
    .describe("Counted as 0 in planned_load"),
  planned_runs_done: z.number(),
  planned_runs_not_done: z.number(),
  planned_runs_to_do: z.number(),
  to_do_km: z.number(),
  to_do_time_s: z.number(),
  runs_done: z
    .number()
    .nullable()
    .describe(
      "Every run recorded, planned or not; null here and below when activities were not read or the week has not started",
    ),
  unplanned_runs: z.number().nullable(),
  done_km: z.number().nullable(),
  done_time_s: z.number().nullable(),
  done_load: z.number().nullable(),
  runs_without_load: z
    .number()
    .nullable()
    .describe("Runs with no training load, counted as 0 in done_load"),
});
export const PlannedWorkoutsOutputSchema = z.object({
  oldest: z.string(),
  newest: z.string(),
  today: z.string(),
  planned_today: z
    .number()
    .nullable()
    .describe("Workouts planned today; null when today is outside the dates"),
  count: z.number().describe("Planned workouts in the dates"),
  truncated: z
    .boolean()
    .describe("True when later days were cut to stay under the size limit"),
  workouts: z.array(PlannedWorkoutSchema).describe("Oldest first"),
  other_activities: z
    .array(
      z.object({
        ...DoneActivityFields,
        linked_event_id: z
          .number()
          .nullable()
          .describe(
            "A calendar event it is linked to that is not listed, or is listed with another activity; null when unplanned",
          ),
      }),
    )
    .nullable()
    .describe(
      "Runs that completed no listed workout, and other sports with an open workout of that type; null when activities were not read",
    ),
  weeks: z
    .array(PlannedWeekSchema)
    .describe("Run, TrailRun and VirtualRun only"),
  last_planned_date: z
    .string()
    .nullable()
    .describe(
      "Last day with a planned workout up to checked_to; null when there is none, or for past dates",
    ),
  checked_to: z
    .string()
    .nullable()
    .describe("Last day of the calendar read for last_planned_date"),
  units: z.object({
    distance: z.literal("km"),
    time: z.literal("s"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    speed: z.literal("km/h"),
  }),
  warnings: z.array(z.string()),
});

// ---------- get-run-conditions ----------
const RunWindowSchema = z.object({
  start_from: z
    .string()
    .describe("First start of this window, HH:mm local on date"),
  start_to: z
    .string()
    .describe(
      "Last start; every start from start_from to here has the same forecast steps",
    ),
  end_from: z.string().describe("End of a run from start_from, HH:mm"),
  end_to: z.string().describe("End of a run from start_to, HH:mm"),
  steps_from: z
    .string()
    .describe("First 3-hour step judged, YYYY-MM-DD HH:mm local"),
  steps_to: z
    .string()
    .describe("Last 3-hour step judged: at or after the end of the run"),
  dry: z
    .boolean()
    .nullable()
    .describe("Under 0.5 mm of rain and of snow in every step"),
  rain_max_mm_per_3h: z.number().nullable().describe("The wettest step"),
  snow_max_mm_per_3h: z.number().nullable(),
  temp_max_c: z.number().nullable(),
  feels_like_max_c: z
    .number()
    .nullable()
    .describe("Warmth and humidity; it leaves out the wind"),
  feels_like_min_c: z.number().nullable(),
  feels_like_start_from_c: z
    .number()
    .nullable()
    .describe("At start_from, estimated between the two nearest steps"),
  feels_like_start_to_c: z.number().nullable().describe("At start_to"),
  feels_like_end_from_c: z
    .number()
    .nullable()
    .describe("At end_from: how the end of a run from start_from feels"),
  feels_like_end_to_c: z.number().nullable().describe("At end_to"),
  dew_point_max_c: z.number().nullable(),
  wind_max_kmh: z.number().nullable(),
  gust_max_kmh: z.number().nullable(),
  daylight: z
    .string()
    .nullable()
    .describe(
      "Whether the run is between sunrise and sunset: all, part or none",
    ),
  pm2_5_max_ug_m3: z
    .number()
    .nullable()
    .describe(
      "Highest hourly PM2.5 (smoke and other fine dust) from start_from to end_to; null when not read, see air_quality",
    ),
  ozone_max_ug_m3: z.number().nullable(),
  uv_index_max: z.number().nullable().describe("Highest UV index, no unit"),
});
export const RunConditionsOutputSchema = z.object({
  status: z
    .string()
    .describe(
      "ok; daily_only (past the 3-hour steps, see day); beyond_forecast; no_duration (no planned run to do, or it has no time); no_time_left (today); no_location; location_disabled; no_forecast (none now, or none for these start times)",
    ),
  message: z
    .string()
    .nullable()
    .describe("Why there are no windows; null when status is ok"),
  date: z.string(),
  location: z
    .string()
    .nullable()
    .describe(
      "Label of the forecast location, a fixed intervals.icu setting: wrong when the athlete is elsewhere",
    ),
  step_hours: z.literal(3).describe("The forecast has one step per 3 hours"),
  earliest_start: z
    .string()
    .describe("First start considered; not before now when date is today"),
  latest_start: z.string(),
  duration_min: z.number().nullable(),
  duration_source: z
    .string()
    .nullable()
    .describe("argument or planned_run; null with no duration"),
  planned_run: z
    .object({ event_id: z.number(), date: z.string(), name: z.string() })
    .nullable()
    .describe("The run the duration is from; null when durationMin was given"),
  ranking: z.string().describe("The rule that orders windows"),
  windows: z
    .array(RunWindowSchema)
    .describe(
      "Best first; each max or min is over every step around the whole run",
    ),
  heat_note: z
    .string()
    .nullable()
    .describe(
      "Set when the best window, or the day with no windows, is hot or humid",
    ),
  air_quality: z
    .object({
      status: z
        .string()
        .describe(
          "ok; off (not turned on for this server); no_windows; unavailable (see message)",
        ),
      message: z
        .string()
        .nullable()
        .describe(
          "Why every value, or some, is null, or can be beside the wrong time",
        ),
      notes: z
        .array(z.string())
        .describe("What to do about smoke, ozone or UV in the best window"),
      caveat: z
        .string()
        .nullable()
        .describe("The limits of the model: say them with any value"),
      attribution: z
        .string()
        .nullable()
        .describe("The credit to give with any value"),
    })
    .describe(
      "Smoke, ozone and UV of the windows, which do not change their order",
    ),
  day: z
    .object({
      date: z.string(),
      description: z.string().nullable(),
      temp_min_c: z.number().nullable(),
      temp_max_c: z.number().nullable(),
      feels_like_morning_c: z.number().nullable(),
      feels_like_day_c: z.number().nullable(),
      feels_like_evening_c: z.number().nullable(),
      rain_mm: z.number().nullable().describe("Total for the day"),
      snow_mm: z.number().nullable(),
      wind_max_kmh: z.number().nullable(),
      gust_max_kmh: z.number().nullable(),
      sunrise: z.string().nullable().describe("HH:mm local"),
      sunset: z.string().nullable(),
    })
    .nullable()
    .describe("The forecast's one row for the whole day"),
  recent_run: z
    .object({
      activity_id: z.string(),
      date: z.string(),
      name: z.string(),
      duration_min: z.number(),
      weather: ActivityWeatherSchema,
      difference: z
        .object({
          temperature_c: z.number().nullable(),
          humidity_pct: z.number().nullable(),
          dew_point_c: z.number().nullable(),
        })
        .describe("Mean of the best window's steps minus this run"),
      note: z
        .string()
        .nullable()
        .describe("Set when they differ by more than 5 °C"),
    })
    .nullable()
    .describe("The newest outdoor run of similar length in the last 42 days"),
  units: z.object({
    temperature: z.literal("°C"),
    wind: z.literal("km/h"),
    precipitation: z.literal("mm"),
    duration: z.literal("min"),
    air: z.literal("µg/m³"),
  }),
  warnings: z.array(z.string()),
});

// ---------- get-daily-brief ----------
const BriefSessionFields = {
  event_id: z.number(),
  date: z.string(),
  type: z.string(),
  name: z.string(),
  status: z
    .string()
    .describe("done (intervals.icu paired it with an activity) or to_do"),
  planned_distance_km: z.number().nullable(),
  planned_time_s: z.number().nullable(),
  planned_load: z.number().nullable(),
  activity_id: z
    .string()
    .nullable()
    .describe("The activity that completed it; null when to_do"),
};
const BriefMeasureSchema = z
  .object({
    value: z.number().nullable().describe("On the date of recovery.date"),
    avg_7d: z.number().nullable().describe("The 7 days to today"),
    days_7d: z.number(),
    avg_60d: z.number().nullable(),
    days_60d: z.number(),
    usual_low: z.number().nullable(),
    usual_high: z.number().nullable(),
    status: z
      .string()
      .nullable()
      .describe(
        "avg_7d against the usual range: below, within or above; null with too few days",
      ),
  })
  .nullable();
export const DailyBriefOutputSchema = z.object({
  today: z.string(),
  headline: z.string().describe("The facts in one sentence, to read aloud"),
  sessions_today: z
    .array(
      z.object({
        ...BriefSessionFields,
        steps: z.array(z.string()),
        target_source: z
          .string()
          .describe("steps, some_steps, text (read description) or none"),
        description: z
          .string()
          .nullable()
          .describe("Null when every main step has a target"),
      }),
    )
    .nullable()
    .describe(
      "Empty: no workout is planned today (races and notes are not read). Null: the plan was not read",
    ),
  next_sessions: z
    .array(z.object(BriefSessionFields))
    .nullable()
    .describe("The sessions of the next two days that have any"),
  plan_read_to: z.string().describe("Last day of the calendar read"),
  recovery: z
    .object({
      date: z
        .string()
        .nullable()
        .describe(
          "The newest synced day; null when none of the last 8 days has synced",
        ),
      synced_today: z.boolean(),
      hrv_rmssd_ms: BriefMeasureSchema,
      hrv_sdnn_ms: BriefMeasureSchema,
      resting_hr: BriefMeasureSchema,
      sleep_hours: BriefMeasureSchema,
    })
    .nullable()
    .describe("A measure with no value in the last 67 days is null"),
  today_scores: z
    .object({
      sleep_score: z.number().nullable(),
      readiness: z.number().nullable(),
    })
    .nullable()
    .describe(
      "Today's scores as the athlete's device or app gave them, set even when synced_today is false. No usual range, and they can change when the night syncs. Null when today has neither",
    ),
  form: z
    .object({
      as_of: z.string(),
      scope: z.string().describe("whole-body: every sport"),
      ctl: z.number(),
      atl: z.number(),
      tsb: z.number(),
      state: z
        .string()
        .describe(
          "Which is higher, fitness (ctl) or fatigue (atl): the sign of tsb in words, not a verdict",
        ),
      ctl_7d_delta: z.number().nullable(),
      tsb_7d_delta: z.number().nullable(),
    })
    .nullable(),
  recent_from: z
    .string()
    .describe("First of the 3 days, today included, of the two lists below"),
  recent_activities: z
    .array(
      z.object({
        activity_id: z.string(),
        date: z.string(),
        type: z.string(),
        name: z.string(),
        distance_km: z.number().nullable(),
        moving_time_s: z.number().nullable(),
        load: z.number().nullable().describe("Null is unknown, not 0"),
        hard_zone_s: z
          .number()
          .nullable()
          .describe(
            "Runs only: time in HR zone 4 and above; null with no zone times",
          ),
        hard_zone_pct: z.number().nullable(),
      }),
    )
    .nullable()
    .describe("Every sport, newest first; null when not read"),
  logged_scores: z
    .array(
      z.object({
        date: z.string(),
        soreness: z.number().nullable(),
        fatigue: z.number().nullable(),
        injury: z.number().nullable(),
        labels: z.string().nullable().describe("The scores with their labels"),
        comment: z.string().nullable().describe("Ends in (cut) when shortened"),
      }),
    )
    .nullable()
    .describe("Newest first; 1 is the best state and 4 the worst"),
  care_note: z
    .string()
    .nullable()
    .describe("Set when the newest injury score in logged_scores is 2 or more"),
  volume_spikes: z
    .array(z.object({ week_starting: z.string(), reason: z.string() }))
    .nullable()
    .describe("This week's and last week's run volume; empty with no spike"),
  best_time: z
    .object({
      event_id: z.number(),
      session: z.string(),
      duration_min: z.number(),
      location: z
        .string()
        .nullable()
        .describe(
          "A fixed intervals.icu setting: wrong when the athlete is elsewhere",
        ),
      start_from: z.string().describe("HH:mm local"),
      start_to: z.string(),
      dry: z.boolean().nullable(),
      rain_max_mm_per_3h: z.number().nullable(),
      snow_max_mm_per_3h: z.number().nullable(),
      feels_like_max_c: z.number().nullable(),
      feels_like_min_c: z
        .number()
        .nullable()
        .describe("What decides the time on a cold day"),
      dew_point_max_c: z.number().nullable(),
      gust_max_kmh: z.number().nullable(),
      daylight: z.string().nullable().describe("all, part or none"),
      heat_note: z.string().nullable(),
    })
    .nullable()
    .describe(
      "For the first outdoor run still to do today; null with none, or when missing says why",
    ),
  missing: z
    .array(z.string())
    .describe("Each input that was absent or could not be read, and why"),
  warnings: z.array(z.string()),
  units: z.object({
    distance: z.literal("km"),
    time: z.literal("s"),
    load: z.literal("intervals.icu training load"),
    hrv: z.literal("ms"),
    resting_hr: z.literal("bpm"),
    sleep: z.literal("hours"),
  }),
});

// ---------- get-athlete-zones ----------
const AthleteHrZoneSchema = z.object({
  zone: z.number().int().describe("1-based zone number"),
  name: z.string().nullable(),
  min_bpm: z
    .number()
    .describe(
      "The previous zone's upper bound; this zone starts above it. 0 for zone 1",
    ),
  max_bpm: z.number().describe("Upper bound, inclusive"),
});
const AthletePaceZoneSchema = z.object({
  zone: z.number().int().describe("1-based zone number"),
  name: z.string().nullable(),
  min_pct: z
    .number()
    .describe("% of threshold speed where the zone starts; 0 for zone 1"),
  max_pct: z
    .number()
    .nullable()
    .describe(
      "% of threshold speed where the zone ends; null for the open top zone",
    ),
  slowest_min_per_km: z
    .string()
    .nullable()
    .describe(
      "Pace at min_pct, m:ss; null for zone 1 or with no threshold pace",
    ),
  fastest_min_per_km: z
    .string()
    .nullable()
    .describe(
      "Pace at max_pct, m:ss; null for the top zone or with no threshold pace",
    ),
  slowest_min_per_100m: z
    .string()
    .nullable()
    .describe("As slowest_min_per_km, per 100 m; swim groups only"),
  fastest_min_per_100m: z
    .string()
    .nullable()
    .describe("As fastest_min_per_km, per 100 m; swim groups only"),
});
const HrCurveWindowSchema = z
  .enum(["90d", "1y"])
  .describe("intervals.icu HR curve: the last 90 days or the last year");
const HrBestSchema = z.object({
  window: HrCurveWindowSchema,
  duration_s: z.number().int(),
  bpm: z.number().describe("Best average heart rate over duration_s"),
  activity_id: z.string().nullable(),
  date: z
    .string()
    .nullable()
    .describe("Local start date of that activity, YYYY-MM-DD"),
});
const ThresholdCheckSchema = z.object({
  status: z
    .enum(["above", "not_above", "unknown"])
    .describe(
      "above: the estimate is above the setting, which may be out of date. not_above does not show that the setting is too high",
    ),
  setting_bpm: z.number().nullable(),
  estimate_bpm: z
    .number()
    .nullable()
    .describe("What the heart rate bests point to; null when not known"),
  basis: HrBestSchema.nullable().describe(
    "The heart rate best behind estimate_bpm",
  ),
  message: z.string(),
});
const ThresholdPaceCheckSchema = z.object({
  status: z
    .enum(["above", "not_above", "unknown"])
    .describe(
      "above: critical speed is faster than the setting by more than margin_pct, so the setting may be out of date. not_above does not show that the setting is right or too fast",
    ),
  setting_speed_mps: z.number().nullable(),
  setting_pace_min_per_km: z.string().nullable(),
  critical_speed_mps: z
    .number()
    .nullable()
    .describe("intervals.icu's fit to the last 90 days; null when not known"),
  critical_speed_pace_min_per_km: z.string().nullable(),
  faster_by_pct: z
    .number()
    .nullable()
    .describe("Critical speed above the setting, in percent; negative below"),
  margin_pct: z
    .number()
    .describe(
      "Critical speed is normally faster than threshold; only a gap over this is flagged",
    ),
  runs: z
    .array(
      z.object({
        distance_km: z.number(),
        time_s: z.number(),
        pace_min_per_km: z.string(),
        activity_id: z.string().nullable(),
        date: z.string().nullable(),
      }),
    )
    .describe("The 90-day bests at 3, 5 and 10 km, to check for errors"),
  message: z.string(),
});
export const AthleteZonesOutputSchema = z.object({
  sport: z.string().describe("Activity type the settings were matched on"),
  settings_types: z
    .array(z.string())
    .describe("Every activity type this settings group covers"),
  default_group: z
    .boolean()
    .describe(
      "True when no group lists the sport and intervals.icu's default Other group applies",
    ),
  lthr_bpm: z.number().nullable(),
  max_hr_bpm: z.number().nullable(),
  hr_zones: z.array(AthleteHrZoneSchema),
  threshold_speed_mps: z
    .number()
    .nullable()
    .describe("intervals.icu's threshold_pace, which is a speed in m/s"),
  threshold_pace_min_per_km: z.string().nullable().describe("m:ss per km"),
  threshold_pace_min_per_100m: z
    .string()
    .nullable()
    .describe("m:ss per 100 m; swim groups only"),
  pace_units: z
    .string()
    .nullable()
    .describe(
      "The athlete's pace display setting in intervals.icu, e.g. MINS_KM or SECS_100M",
    ),
  pace_zones: z.array(AthletePaceZoneSchema),
  ftp_watts: z.number().nullable(),
  hr_bests: z
    .array(HrBestSchema)
    .describe(
      "Best 20-, 30- and 60-min heart rate of the last 90 days and best 60-s of the last year, when known",
    ),
  threshold_checks: z.object({
    lthr: ThresholdCheckSchema.describe(
      "intervals.icu's own rule: the higher of the best 60-min HR and 98% of the best 20-min HR, last 90 days",
    ),
    max_hr: ThresholdCheckSchema.describe(
      "The best 60-s HR of the last year against max HR",
    ),
    threshold_pace: ThresholdPaceCheckSchema.nullable().describe(
      "Threshold pace against critical speed; null for a group that does not cover running",
    ),
  }),
  other_groups: z
    .array(z.array(z.string()))
    .describe("The types of each other settings group"),
  warnings: z.array(z.string()),
  units: z.object({
    hr: z.literal("bpm"),
    time: z.literal("s"),
    pace: z.literal("min/km"),
    swim_pace: z.literal("min/100m"),
    power: z.literal("W"),
    pace_zones: z.literal("% of threshold speed"),
  }),
});
