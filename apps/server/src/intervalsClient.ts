import { z } from "zod";
import { basicAuthHeader, getIntervalsAthleteId } from "./config";
import {
  HttpError,
  type HttpErrorResponse,
  intervalsApi,
  RateLimitError,
  summarizeErrorBody,
} from "./fetchClient";
import { round } from "./formatters";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import { addDays } from "./utils/localDate";
import { SERVER_VERSION } from "./version";

/**
 * Typed intervals.icu API client for Phase 1 reads.
 *
 * Mirrors the retired Strava client's structure (schemas at the top, a
 * shared `handleApiError`, one function per endpoint) without importing from
 * it: that transitional client sends no `Authorization` header on purpose
 * (see its module comment), which this client must never copy.
 *
 * Every function takes `apiKey` first and sends it as HTTP Basic
 * (`basicAuthHeader`, username `API_KEY`) plus a descriptive `User-Agent`:
 * some clients meet a Cloudflare challenge without one (docs/api-notes.md).
 * Athlete-scoped paths use `getIntervalsAthleteId()`.
 */

/** Loose gear reference as it appears embedded on an activity. */
const IntervalsActivityGearRefSchema = z
  .object({
    id: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    primary: z.boolean().nullable().optional(),
  })
  .passthrough();

/** One zone's time-in-zone entry within `icu_zone_times` (per the OpenAPI
 * spec's `ZoneTime`: `{ id, secs }`, not a bare number). */
const IntervalsZoneTimeSchema = z
  .object({
    id: z.string().nullable().optional(),
    secs: z.number().nullable().optional(),
  })
  .passthrough();

// --- Interval (within-activity) schema ---
// Declared before the activity schema so a detailed activity's embedded
// `icu_intervals` (present when fetched with `?intervals=true`) can reuse it.
const IntervalsIntervalSchema = z
  .object({
    id: z.number().nullable().optional(),
    type: z.string().nullable().optional(),
    label: z.string().nullable().optional(),
    start_index: z.number().nullable().optional(),
    end_index: z.number().nullable().optional(),
    distance: z.number().nullable().optional(),
    moving_time: z.number().nullable().optional(),
    elapsed_time: z.number().nullable().optional(),
    average_heartrate: z.number().nullable().optional(),
    max_heartrate: z.number().nullable().optional(),
    average_cadence: z.number().nullable().optional(),
    average_speed: z.number().nullable().optional(),
    average_stance_time: z.number().nullable().optional(),
    average_vertical_oscillation: z.number().nullable().optional(),
    average_vertical_ratio: z.number().nullable().optional(),
    average_step_length: z.number().nullable().optional(),
    average_stride: z.number().nullable().optional(),
    zone: z.number().nullable().optional(),
    gap: z.number().nullable().optional(),
    total_elevation_gain: z.number().nullable().optional(),
    average_watts: z.number().nullable().optional(),
    average_gradient: z.number().nullable().optional(),
    intensity: z.number().nullable().optional(),
    decoupling: z.number().nullable().optional(),
    group_id: z.string().nullable().optional(),
    start_time: z.number().nullable().optional(),
    end_time: z.number().nullable().optional(),
  })
  .passthrough();

export type IntervalsInterval = z.infer<typeof IntervalsIntervalSchema>;

/** One `icu_achievements` entry (OpenAPI `IcuAchievement`). Only LTHR_UP
 * has been seen live (docs/api-notes.md), so every field is optional. */
const IntervalsAchievementSchema = z
  .object({
    id: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    message: z.string().nullable().optional(),
    value: z.number().nullable().optional(),
    secs: z.number().nullable().optional(),
    distance: z.number().nullable().optional(),
    pace: z.number().nullable().optional(),
    watts: z.number().nullable().optional(),
    /** The curve point behind the achievement; `secs` is the effort length. */
    point: z
      .object({
        start_index: z.number().nullable().optional(),
        end_index: z.number().nullable().optional(),
        secs: z.number().nullable().optional(),
        value: z.number().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

/** `icu_hrr` (OpenAPI `HRRecovery`): a 60 s heart-rate recovery window.
 * The times are `time` stream seconds; the indexes are sample indexes. */
const IntervalsHrrSchema = z
  .object({
    start_index: z.number().nullable().optional(),
    end_index: z.number().nullable().optional(),
    start_time: z.number().nullable().optional(),
    end_time: z.number().nullable().optional(),
    start_bpm: z.number().nullable().optional(),
    end_bpm: z.number().nullable().optional(),
    average_watts: z.number().nullable().optional(),
    hrr: z.number().nullable().optional(),
  })
  .passthrough();

// --- Weather fields ---
/** Wind, with the same names on an activity and on its weather summary. */
const WIND_FIELDS = {
  /** m/s, whatever the athlete's own unit setting. */
  average_wind_speed: z.number().nullable().optional().catch(null),
  average_wind_gust: z.number().nullable().optional().catch(null),
  /** Degrees the wind blows from; 180 is a south wind. */
  prevailing_wind_deg: z.number().nullable().optional().catch(null),
  /** 0-100, share of samples; the rest after both is crosswind. */
  headwind_percent: z.number().nullable().optional().catch(null),
  tailwind_percent: z.number().nullable().optional().catch(null),
};

/** Only the wind: `max_rain` here leaves out showers, unlike the activity's,
 * and is 0, not null, when there is no weather at all. */
const IntervalsWeatherSummarySchema = z.object(WIND_FIELDS);

export type IntervalsWeatherSummary = z.infer<
  typeof IntervalsWeatherSummarySchema
>;

// --- Activity schema ---
// intervals.icu activities carry hundreds of fields (running dynamics,
// power-meter data, weather, etc.); only the fields a tool reads are typed,
// everything else passes through untouched. Verified against
// __fixtures__/intervals/activity.json and activities.json (2026-09-24).
const IntervalsActivitySchema = z
  .object({
    id: z.string(),
    start_date: z.string().nullable().optional(),
    start_date_local: z.string(),
    type: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    source: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    moving_time: z.number().nullable().optional(),
    elapsed_time: z.number().nullable().optional(),
    total_elevation_gain: z.number().nullable().optional(),
    /** True when the athlete has "Use elevation correction" on for the
     * activity; `total_elevation_gain` and `grade_smooth` then follow the
     * `fixed_altitude` stream (docs/api-notes.md). */
    use_elevation_correction: z.boolean().nullable().optional(),
    /** When intervals.icu last analysed the activity. It moves on a
     * re-analysis, not on every edit (docs/api-notes.md). */
    analyzed: z.string().nullable().optional().catch(null),
    gap: z.number().nullable().optional(),
    /** The GAP model behind `gap` and the `ga_velocity` stream:
     * `STRAVA_RUN` on a run, `NONE` on other sports (docs/api-notes.md).
     * A plain string, so a model intervals.icu adds later does not fail the
     * read; `resolveGapModel` follows only the one it knows. */
    gap_model: z.string().nullable().optional().catch(null),
    /** True for an indoor activity (a treadmill run, a trainer ride): no
     * GPS, no altitude and no `gap` (docs/api-notes.md). Null on most
     * outdoor activities. Read through `isIndoor` (`utils/running.ts`). */
    trainer: z.boolean().nullable().optional().catch(null),
    /** The athlete's "ignore" marks for the whole activity. intervals.icu
     * keeps the data in the activity's own numbers and streams
     * (docs/api-notes.md); the stream tools warn through `ignoreWarnings`
     * (`activityIgnore.ts`). `ignore_parts` passes through untyped. */
    icu_ignore_hr: z.boolean().nullable().optional().catch(null),
    icu_ignore_time: z.boolean().nullable().optional().catch(null),
    ignore_pace: z.boolean().nullable().optional().catch(null),
    ignore_velocity: z.boolean().nullable().optional().catch(null),
    /** Detected work intervals, e.g. ["5x 4m51s 164bpm", "1x 25s 164bpm"];
     * null when none. `.catch(null)`, like `icu_achievements`: a malformed
     * value must not fail every activity read. */
    interval_summary: z.array(z.string()).nullable().optional().catch(null),
    device_name: z.string().nullable().optional(),
    average_heartrate: z.number().nullable().optional(),
    max_heartrate: z.number().nullable().optional(),
    average_cadence: z.number().nullable().optional(),
    /** intervals.icu's own weather for the activity (its weather service);
     * null when it has none, as on most older activities. */
    average_weather_temp: z.number().nullable().optional(),
    average_feels_like: z.number().nullable().optional(),
    /** The same service's wind and rain (docs/api-notes.md); read through
     * `buildActivityWeather` (`activityWeather.ts`). */
    ...WIND_FIELDS,
    /** mm per hour in the wettest hour, showers included; not a total. */
    max_rain: z.number().nullable().optional().catch(null),
    /** The activity file's own average temperature (a FIT session's
     * `avg_temperature`): a watch sensor, or the weather an exporter such as
     * HealthFit wrote there (docs/api-notes.md). */
    average_temp: z.number().nullable().optional(),
    /** The uploaded file's format, e.g. "fit"; null for a manual entry. */
    file_type: z.string().nullable().optional(),
    average_stance_time: z.number().nullable().optional(),
    average_vertical_oscillation: z.number().nullable().optional(),
    average_vertical_ratio: z.number().nullable().optional(),
    average_step_length: z.number().nullable().optional(),
    average_stride: z.number().nullable().optional(),
    icu_hr_zone_times: z.array(z.number()).nullable().optional(),
    pace_zone_times: z.array(z.number()).nullable().optional(),
    gap_zone_times: z.array(z.number()).nullable().optional(),
    icu_training_load: z.number().nullable().optional(),
    /** The planned workout this activity completed; null when unplanned. */
    paired_event_id: z.number().nullable().optional().catch(null),
    /** Actual training load as a percentage of the paired workout's planned
     * load, never a measure of pace (docs/api-notes.md). */
    compliance: z.number().nullable().optional().catch(null),
    /** Energy in kcal, as the device or intervals.icu reports it. */
    calories: z.number().nullable().optional(),
    hr_load: z.number().nullable().optional(),
    pace_load: z.number().nullable().optional(),
    trimp: z.number().nullable().optional(),
    icu_intensity: z.number().nullable().optional(),
    /** Power-meter load; null on every activity on the account this client
     * was verified against (no power meter, docs/api-notes.md). */
    power_load: z.number().nullable().optional(),
    /** Session RPE (icu_rpe scaled by duration), populated by most uploads. */
    session_rpe: z.number().nullable().optional(),
    /** Present on every activity but observed always null (no power meter,
     * docs/api-notes.md). */
    strain_score: z.number().nullable().optional(),
    decoupling: z.number().nullable().optional(),
    icu_efficiency_factor: z.number().nullable().optional(),
    icu_rpe: z.number().nullable().optional(),
    feel: z.number().nullable().optional(),
    icu_atl: z.number().nullable().optional(),
    icu_ctl: z.number().nullable().optional(),
    icu_athlete_id: z.string().nullable().optional(),
    stream_types: z.array(z.string()).nullable().optional(),
    gear: IntervalsActivityGearRefSchema.nullable().optional(),
    average_speed: z.number().nullable().optional(),
    icu_hr_zones: z.array(z.number()).nullable().optional(),
    /** The athlete's max HR setting when the activity was processed. */
    athlete_max_hr: z.number().nullable().optional(),
    /** The athlete's LTHR when the activity was recorded. */
    lthr: z.number().nullable().optional(),
    icu_power_zones: z.array(z.number()).nullable().optional(),
    icu_zone_times: z.array(IntervalsZoneTimeSchema).nullable().optional(),
    /** Percentages of `threshold_pace` (a speed in m/s), 999 the open top,
     * as they stood when the activity was processed (docs/api-notes.md). */
    pace_zones: z.array(z.number()).nullable().optional(),
    threshold_pace: z.number().nullable().optional(),
    /** Whether intervals.icu's own zone view shows `gap_zone_times` (true)
     * or `pace_zone_times`; the activity's copy of the Run setting. */
    use_gap_zone_times: z.boolean().nullable().optional(),
    race: z.boolean().nullable().optional(),
    tags: z.array(z.string()).nullable().optional(),
    sub_type: z.string().nullable().optional(),
    icu_lap_count: z.number().nullable().optional(),
    /** True when the device's laps were edited/merged in the intervals.icu UI
     * (e.g. the multi-lap fixture: 12 device laps became 18 icu_intervals). */
    icu_intervals_edited: z.boolean().nullable().optional(),
    recording_stops: z.array(z.number()).nullable().optional(),
    icu_warmup_time: z.number().nullable().optional(),
    icu_cooldown_time: z.number().nullable().optional(),
    icu_average_watts: z.number().nullable().optional(),
    icu_ftp: z.number().nullable().optional(),
    /** Pool swims only: the length count and the pool length (m). */
    lengths: z.number().nullable().optional(),
    pool_length: z.number().nullable().optional(),
    /** Seconds plus strokes per 25 m. Set on runs too, where it means
     * nothing and can be the string "Infinity" (docs/api-notes.md, Swims). */
    SWOLF: z.union([z.number(), z.string()]).nullable().optional(),
    /** Bests and threshold rises intervals.icu marked; null when none.
     * `.catch(null)`: a malformed entry must not fail every activity read. */
    icu_achievements: z
      .array(IntervalsAchievementSchema)
      .nullable()
      .optional()
      .catch(null),
    /** Heart-rate recovery; null when intervals.icu found none. Same
     * `.catch(null)` as `icu_achievements`. */
    icu_hrr: IntervalsHrrSchema.nullable().optional().catch(null),
    /** Present from `getActivity`, and from `getActivitiesByIds` with `intervals: true`. */
    /** Null on a manual entry from `/intervals` (docs/api-notes.md). */
    icu_intervals: z.array(IntervalsIntervalSchema).nullable().optional(),
  })
  .passthrough();

export type IntervalsActivity = z.infer<typeof IntervalsActivitySchema>;
const IntervalsActivitiesResponseSchema = z.array(IntervalsActivitySchema);

const IntervalsIntervalsSchema = z
  .object({
    id: z.string(),
    analyzed: z.string().nullable().optional(),
    /** Null on a manual entry, which reads as no intervals. */
    icu_intervals: z
      .array(IntervalsIntervalSchema)
      .nullable()
      .transform((intervals) => intervals ?? []),
    icu_groups: z.array(z.unknown()).nullable().optional(),
  })
  .passthrough();

export type IntervalsIntervals = z.infer<typeof IntervalsIntervalsSchema>;

// --- Stream schema ---
// `latlng` puts latitude in `data` and longitude in `data2`
// (docs/api-notes.md). Samples may be `null` where the sensor dropped out.
const IntervalsStreamSchema = z
  .object({
    type: z.string(),
    data: z.array(z.number().nullable()),
    data2: z.array(z.number().nullable()).nullable().optional(),
  })
  .passthrough();

export type IntervalsStream = z.infer<typeof IntervalsStreamSchema>;
const IntervalsStreamsResponseSchema = z.array(IntervalsStreamSchema);

// --- Gear schema ---
// A reminder's known fields per the intervals.icu OpenAPI spec's
// GearReminder (id, name, distance in metres, days, last_reset,
// percent_used, distance_used in metres); the real account's gear all has
// `reminders: []`, so this is unverified against a live response and
// deliberately permissive (`.passthrough()`) so an unrecognised field is
// preserved rather than dropped.
const IntervalsGearReminderSchema = z
  .object({
    id: z.number().nullable().optional(),
    name: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    days: z.number().nullable().optional(),
    last_reset: z.string().nullable().optional(),
    percent_used: z.number().nullable().optional(),
    distance_used: z.number().nullable().optional(),
  })
  .passthrough();

export type IntervalsGearReminder = z.infer<typeof IntervalsGearReminderSchema>;

/** One auto-assign rule (OpenAPI `ActivityFilter`): intervals.icu puts the
 * gear on a new activity whose `field_id` matches `value`. The fixture's one
 * rule is `{ field_id: "type", value: ["Run"] }`; `value` is untyped in the
 * spec, so it stays loose. */
const IntervalsActivityFilterSchema = z
  .object({
    field_id: z.string().nullable().optional(),
    operator: z.string().nullable().optional(),
    value: z.unknown().optional(),
    not: z.boolean().nullable().optional(),
  })
  .passthrough();

export type IntervalsActivityFilter = z.infer<
  typeof IntervalsActivityFilterSchema
>;

const IntervalsGearSchema = z
  .object({
    id: z.string(),
    name: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    activities: z.number().nullable().optional(),
    // The OpenAPI spec types `retired` as a string (a retirement date), and
    // the web app writes a local YYYY-MM-DD to retire and "" to un-retire
    // (docs/api-notes.md). Accepting a boolean too is defensive: a strict
    // `z.string()` would throw on any account where the API reports it that
    // way instead.
    retired: z.union([z.string(), z.boolean()]).nullable().optional(),
    /** Purchase date: seen as both `2026-09-01T00:00:00` and `2026-09-24`
     * (docs/api-notes.md). */
    purchased: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    activity_filters: z
      .array(IntervalsActivityFilterSchema)
      .nullable()
      .optional(),
    reminders: z.array(IntervalsGearReminderSchema).optional(),
    /** The owning athlete, equal to an activity's `icu_athlete_id`
     * (docs/api-notes.md). */
    athlete_id: z.string().nullable().optional(),
  })
  .passthrough();

export type IntervalsGear = z.infer<typeof IntervalsGearSchema>;
const IntervalsGearResponseSchema = z.array(IntervalsGearSchema);

// --- Calendar event schema (planned workouts) ---
const IntervalsEventSchema = z
  .object({
    id: z.number(),
    start_date_local: z.string(),
    category: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    moving_time: z.number().nullable().optional(),
    /** The activity that completed this planned workout ("i206456178"); null until it is done (docs/api-notes.md). */
    paired_activity_id: z.union([z.string(), z.number()]).nullable().optional(),
    /** The load intervals.icu computes for the workout as planned. */
    icu_training_load: z.number().nullable().optional().catch(null),
    /** The structured steps. The OpenAPI file gives no shape, so only
     * `readWorkoutSteps` (`workoutSteps.ts`) reads it. */
    workout_doc: z.unknown().optional(),
  })
  .passthrough();

export type IntervalsEvent = z.infer<typeof IntervalsEventSchema>;
const IntervalsEventsResponseSchema = z.array(IntervalsEventSchema);

// --- Weather forecast schemas ---
// No `.passthrough()` here, unlike the rest of this file: `location` (a place
// string that can be more exact than `label`) is dropped at the parse, and
// `lat` and `lon` are rounded to 0.1 degrees (about 11 km), so the exact point
// cannot reach a result, a log or Open-Meteo. The spec types only the location
// fields, so a bad value in a row reads as absent (docs/api-notes.md, "Weather
// forecast").
const forecastNumber = z.number().nullable().optional().catch(null);
const forecastText = z.string().nullable().optional().catch(null);
const forecastRowFields = {
  /** Local wall-clock time, no offset: "2031-03-04 09:00", or the date for a
   * daily row. */
  id: forecastText,
  /** Metres per second. */
  wind_speed: forecastNumber,
  wind_gust: forecastNumber,
  /** Totals for the row, mm. */
  rain: forecastNumber,
  snow: forecastNumber,
};

const IntervalsForecastStepSchema = z.object({
  ...forecastRowFields,
  temp: forecastNumber,
  feels_like: forecastNumber,
  humidity: forecastNumber,
  dew_point: forecastNumber,
});

export type IntervalsForecastStep = z.infer<typeof IntervalsForecastStepSchema>;

const IntervalsForecastDaySchema = z.object({
  ...forecastRowFields,
  /** "HH:mm", local. */
  sunrise: forecastText,
  sunset: forecastText,
  temp: z
    .object({ min: forecastNumber, max: forecastNumber })
    .nullable()
    .optional()
    .catch(null),
  feels_like: z
    .object({ morn: forecastNumber, day: forecastNumber, eve: forecastNumber })
    .nullable()
    .optional()
    .catch(null),
  weather: z
    .array(z.object({ description: forecastText }))
    .nullable()
    .optional()
    .catch(null),
});

export type IntervalsForecastDay = z.infer<typeof IntervalsForecastDaySchema>;

const coarseDegrees = (max: number) =>
  z
    .number()
    .min(-max)
    .max(max)
    .transform((degrees) => round(degrees, 1))
    .nullable()
    .optional()
    .catch(null);

/** A forecast location rounded to 0.1 degrees. Never log or return it. */
export interface ForecastArea {
  lat: number;
  lon: number;
}

const IntervalsForecastSchema = z.object({
  label: forecastText,
  /** Rounded; only for {@link ForecastArea}. */
  lat: coarseDegrees(90),
  lon: coarseDegrees(180),
  /** Null when the provider answered. Only its presence is read: its text is
   * unknown and could name the place. */
  error: z.unknown().optional(),
  daily: z.array(IntervalsForecastDaySchema).nullable().optional(),
  /** The 3-hour rows, in spite of the name. */
  hourly: z.array(IntervalsForecastStepSchema).nullable().optional(),
});

export type IntervalsForecast = z.infer<typeof IntervalsForecastSchema>;
const IntervalsForecastResponseSchema = z.object({
  forecasts: z.array(IntervalsForecastSchema).nullable().optional(),
});

const IntervalsWeatherConfigSchema = z.object({
  forecasts: z
    .array(
      z.object({
        label: forecastText,
        enabled: z.boolean().nullable().optional().catch(null),
      }),
    )
    .nullable()
    .optional(),
});

/** One forecast location of the athlete's settings, by label only. */
export type IntervalsForecastLocation = NonNullable<
  z.infer<typeof IntervalsWeatherConfigSchema>["forecasts"]
>[number];

// --- Wellness schema ---
// `id` is the record's date (YYYY-MM-DD). Apple Watch HRV arrives as
// `hrvSDNN`; `hrv` (rMSSD) is null on those devices (docs/api-notes.md).
// `spO2` keeps the API's own capitalisation.
const IntervalsWellnessSchema = z
  .object({
    id: z.string(),
    ctl: z.number().nullable().optional(),
    atl: z.number().nullable().optional(),
    /** That day's load fed into the CTL curve; differs from `atlLoad` on
     * days the account's WeightTraining/Workout activities are excluded
     * from fitness but still count toward fatigue (docs/api-notes.md). */
    ctlLoad: z.number().nullable().optional(),
    /** That day's load fed into the ATL curve (the daily sum of activity
     * `icu_training_load`, docs/api-notes.md). */
    atlLoad: z.number().nullable().optional(),
    rampRate: z.number().nullable().optional(),
    /** Per-sport eFTP snapshot, not a per-sport CTL/ATL (docs/api-notes.md);
     * kept loose since the shape is unconfirmed beyond one observed
     * `{type, eftp, wPrime, pMax}` row and is always null on this account. */
    sportInfo: z.array(z.unknown()).nullable().optional(),
    weight: z.number().nullable().optional(),
    vo2max: z.number().nullable().optional(),
    steps: z.number().nullable().optional(),
    restingHR: z.number().nullable().optional(),
    hrv: z.number().nullable().optional(),
    hrvSDNN: z.number().nullable().optional(),
    sleepSecs: z.number().nullable().optional(),
    sleepScore: z.number().nullable().optional(),
    readiness: z.number().nullable().optional(),
    soreness: z.number().nullable().optional(),
    fatigue: z.number().nullable().optional(),
    stress: z.number().nullable().optional(),
    mood: z.number().nullable().optional(),
    motivation: z.number().nullable().optional(),
    injury: z.number().nullable().optional(),
    sleepQuality: z.number().nullable().optional(),
    spO2: z.number().nullable().optional(),
    respiration: z.number().nullable().optional(),
    comments: z.string().nullable().optional(),
    /** Food and fluid totals a food app syncs: kcal, grams and litres; null,
     * never 0, on a day with none (docs/api-notes.md). */
    kcalConsumed: z.number().nullable().optional(),
    carbohydrates: z.number().nullable().optional(),
    protein: z.number().nullable().optional(),
    hydrationVolume: z.number().nullable().optional(),
    /** Set in the web app's wellness dialog: it stops integrations and the
     * API from changing the day (docs/api-notes.md). Null when never set. */
    locked: z.boolean().nullable().optional(),
  })
  .passthrough();

export type IntervalsWellness = z.infer<typeof IntervalsWellnessSchema>;
const IntervalsWellnessResponseSchema = z.array(IntervalsWellnessSchema);

// --- Sport settings schema ---
const IntervalsSportSettingsSchema = z
  .object({
    id: z.union([z.string(), z.number()]).nullable().optional(),
    athlete_id: z.string().nullable().optional(),
    types: z.array(z.string()).optional(),
    /** True on intervals.icu's default group, which covers every type that
     * no other group lists (verified 2026-10-08). */
    other: z.boolean().nullable().optional(),
    lthr: z.number().nullable().optional(),
    max_hr: z.number().nullable().optional(),
    hr_zones: z.array(z.number()).nullable().optional(),
    /** Display only, so a bad value never fails the whole parse (and with it
     * every caller of the settings): a null name stays null, and any other
     * bad value gives null. The same for `pace_units` and `pace_zone_names`. */
    hr_zone_names: z
      .array(z.string().nullable())
      .nullable()
      .optional()
      .catch(null),
    /** A speed in m/s, not a pace (verified 2026-10-08). */
    threshold_pace: z.number().nullable().optional(),
    /** A display setting only: MINS_KM, SECS_100M, ... */
    pace_units: z.string().nullable().optional().catch(null),
    /** Ascending percentages of threshold speed; 999 is the open top. */
    pace_zones: z.array(z.number()).nullable().optional(),
    pace_zone_names: z
      .array(z.string().nullable())
      .nullable()
      .optional()
      .catch(null),
    ftp: z.number().nullable().optional(),
    warmup_time: z.number().nullable().optional(),
    cooldown_time: z.number().nullable().optional(),
  })
  .passthrough();

export type IntervalsSportSettings = z.infer<
  typeof IntervalsSportSettingsSchema
>;
const IntervalsSportSettingsListSchema = z.array(IntervalsSportSettingsSchema);

// --- Pace curve schemas ---
// Verified against __fixtures__/intervals/pace-curves.json (2026-09-25) and
// pace-curves-submax.json (2026-10-08), live probes.
const IntervalsPaceModelSchema = z
  .object({
    type: z.string().nullable().optional(),
    criticalSpeed: z.number().nullable().optional(),
    dPrime: z.number().nullable().optional(),
    r2: z.number().nullable().optional(),
    inputPointIndexes: z.array(z.number()).nullable().optional(),
  })
  .passthrough();

/** One named curve (`all`, `1y`, `90d`, or a `r.YYYY-MM-DD.YYYY-MM-DD`
 * custom range) from `GET /athlete/{id}/pace-curves.json`: index-aligned
 * `distance`/`values`/`activity_id` arrays over a fixed distance grid. */
const IntervalsPaceCurveListItemSchema = z
  .object({
    id: z.string(),
    label: z.string().nullable().optional(),
    start_date_local: z.string().nullable().optional(),
    end_date_local: z.string().nullable().optional(),
    days: z.number().nullable().optional(),
    /** Metres, index-aligned with `values` and `activity_id`. */
    distance: z.array(z.number()),
    /** Best time in seconds at the matching `distance` index: elapsed time
     * across the fastest stretch, a stop inside it included (verified
     * 2026-10-08, docs/api-notes.md). */
    values: z.array(z.number().nullable()),
    /** The `i`-prefixed activity id that set the best time at the matching
     * index, or `null` where no activity reaches that distance. */
    activity_id: z.array(z.string().nullable()),
    /** With `subMaxEfforts=N`: N rows, row r the (r+2)th best time (s) at
     * each `distance` index, each from a different activity. A row is
     * truncated, not null-padded, where fewer activities reach the distance
     * (verified 2026-10-08, docs/api-notes.md). */
    submax_values: z
      .array(z.array(z.number().nullable()))
      .nullable()
      .optional(),
    /** The activity ids for `submax_values`, in the same shape. */
    submax_activity_id: z
      .array(z.array(z.string().nullable()))
      .nullable()
      .optional(),
    paceModels: z.array(IntervalsPaceModelSchema).nullable().optional(),
  })
  .passthrough();

/** One entry in `pace-curves.json`'s `activities` map: enough to label a
 * curve point (name, race flag, date) without a second request. */
const IntervalsPaceCurveActivityRefSchema = z
  .object({
    id: z.string(),
    name: z.string().nullable().optional(),
    distance: z.number().nullable().optional(),
    moving_time: z.number().nullable().optional(),
    start_date_local: z.string().nullable().optional(),
    race: z.boolean().nullable().optional(),
    training_load: z.number().nullable().optional(),
    icu_weight: z.number().nullable().optional(),
  })
  .passthrough();

/** One named curve (`90d`, `1y`, ...) from `GET /athlete/{id}/hr-curves.json`:
 * index-aligned `secs`/`values`/`activity_id` arrays (verified 2026-10-08). */
const IntervalsHrCurveListItemSchema = z
  .object({
    id: z.string(),
    label: z.string().nullable().optional(),
    start_date_local: z.string().nullable().optional(),
    end_date_local: z.string().nullable().optional(),
    days: z.number().nullable().optional(),
    /** Durations in seconds on intervals.icu's fixed grid, up to the
     * longest activity in the window. */
    secs: z.array(z.number()),
    /** Best average heart rate (bpm) over the matching duration. */
    values: z.array(z.number().nullable()),
    /** The `i`-prefixed activity id that set the matching best. */
    activity_id: z.array(z.string().nullable()),
  })
  .passthrough();

const IntervalsAthleteHrCurvesSchema = z
  .object({
    list: z.array(IntervalsHrCurveListItemSchema),
    // The same map shape as the pace curves (verified 2026-10-08).
    activities: z.record(z.string(), IntervalsPaceCurveActivityRefSchema),
  })
  .passthrough();

export type IntervalsAthleteHrCurves = z.infer<
  typeof IntervalsAthleteHrCurvesSchema
>;

const IntervalsAthletePaceCurvesSchema = z
  .object({
    list: z.array(IntervalsPaceCurveListItemSchema),
    activities: z.record(z.string(), IntervalsPaceCurveActivityRefSchema),
  })
  .passthrough();

export type IntervalsAthletePaceCurves = z.infer<
  typeof IntervalsAthletePaceCurvesSchema
>;

/** Only the field {@link getAthleteTimeZone} reads off `GET /athlete/{id}`.
 * A plain object, never `.passthrough()`: the self record also carries
 * `icu_api_key`, and parsing strips it. */
const IntervalsAthleteTimeZoneSchema = z.object({
  timezone: z.string().nullable().optional(),
  /** "Form as percent" on the fitness page; read by
   * {@link getAthleteFormAsPercent}. `.catch`: a malformed value must not
   * fail the time-zone read at startup. */
  icu_form_as_percent: z.boolean().nullable().optional().catch(null),
});

/**
 * An intervals.icu API failure that {@link handleApiError} has already
 * interpreted: the user-facing message, with the HTTP status still attached.
 *
 * Extends {@link HttpError} so the status survives translation, same as the
 * Strava client's `StravaApiError`: a caller degrading on a specific status
 * needs `instanceof`/`.response.status` to still work.
 */
export class IntervalsApiError extends HttpError {
  constructor(message: string, response: HttpErrorResponse) {
    super(message, response);
    this.name = "IntervalsApiError";
  }
}

/**
 * Pulls a human-readable detail out of an error response: a JSON body's
 * `message`, else a one-line summary of the body (an HTML error page becomes
 * its title; see `summarizeErrorBody`), else the status text.
 */
function extractDetail(response: HttpErrorResponse): string {
  const { data, statusText, contentType } = response;
  try {
    const parsed: unknown = JSON.parse(data);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "message" in parsed &&
      typeof (parsed as { message: unknown }).message === "string"
    ) {
      return (parsed as { message: string }).message;
    }
  } catch {
    // data is not JSON; fall through.
  }
  return summarizeErrorBody(data, contentType) || statusText;
}

/**
 * Translates a caught request failure into the shape a caller can rely on.
 *
 * A `RateLimitError` is rethrown intact (unmodified): callers that branch on
 * `instanceof RateLimitError` need the type, and its `detail` already reads as
 * a complete sentence on its own without a context prefix. Every other
 * `HttpError` is wrapped in {@link IntervalsApiError} so the status survives.
 * Anything else (a genuine network/programming fault) is rethrown as-is.
 */
function handleApiError(error: unknown, context: string): never {
  if (error instanceof RateLimitError) {
    throw error;
  }
  if (error instanceof HttpError) {
    const detail = extractDetail(error.response);
    throw new IntervalsApiError(
      `${context}: ${error.response.status} ${detail}`,
      error.response,
    );
  }
  if (error instanceof Error) {
    throw error;
  }
  throw new Error(`An unknown error occurred in ${context}: ${String(error)}`);
}

/**
 * Validates a response body against its schema, or throws a plain `Error`
 * naming the function and the first zod issue path. Deliberately not an
 * {@link IntervalsApiError}: a schema mismatch is not an HTTP failure, and a
 * caller checking `instanceof IntervalsApiError` / `.response.status` must
 * not mistake "the shape changed" for "the request failed".
 */
function parseOrThrow<T>(
  schema: z.ZodType<T>,
  data: unknown,
  context: string,
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path =
      issue && issue.path.length > 0 ? issue.path.join(".") : "(root)";
    throw new Error(
      `${context}: invalid intervals.icu response at ${path}: ${
        issue?.message ?? "validation failed"
      }`,
    );
  }
  return result.data;
}

/** Throws before any network call if `apiKey` is empty. */
function requireApiKey(apiKey: string): void {
  if (!apiKey) {
    throw new Error("An intervals.icu API key is required.");
  }
}

/** `Authorization` (Basic) + a descriptive `User-Agent`. Never logged. */
function authHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: basicAuthHeader(apiKey),
    "User-Agent": `intervals-mcp/${SERVER_VERSION} (+https://github.com/ljcl/intervals-mcp)`,
  };
}

/** Builds an athlete-scoped path using the configured athlete id. */
function athletePath(suffix: string): string {
  return `/athlete/${getIntervalsAthleteId()}${suffix}`;
}

/** intervals.icu list endpoints paginate by date, not by page, and serve a
 * year or more in one request (docs/api-notes.md). Capped at list-activities'
 * own maximum range, so only a longer run-only runway takes a second request. */
export const MAX_WINDOW_DAYS = 366;

export interface DateRange {
  /** Inclusive lower bound, `YYYY-MM-DD`. */
  oldest: string;
  /** Inclusive upper bound, `YYYY-MM-DD`. */
  newest: string;
}

/**
 * Splits `[oldest, newest]` into consecutive inclusive windows of at most
 * {@link MAX_WINDOW_DAYS} calendar days each. A range that already fits in
 * one window comes back as a single-element array. Built entirely on
 * `addDays` (`utils/localDate.ts`) rather than its own date parse/format, so
 * the UTC-midnight day math has one implementation shared with every other
 * date-window tool.
 */
export function splitDateRangeIntoWindows(
  oldest: string,
  newest: string,
): DateRange[] {
  const windows: DateRange[] = [];
  let windowStart = oldest;
  while (windowStart <= newest) {
    const windowEnd = addDays(windowStart, MAX_WINDOW_DAYS - 1);
    const cappedEnd = windowEnd > newest ? newest : windowEnd;
    windows.push({ oldest: windowStart, newest: cappedEnd });
    windowStart = addDays(cappedEnd, 1);
  }
  return windows;
}

/**
 * Lists activities across `range`, splitting anything longer than
 * {@link MAX_WINDOW_DAYS} days into consecutive windows fetched sequentially
 * (never in parallel, so the shared client's request spacing and any future
 * rate-limit backoff apply per request as intended). Results are concatenated, de-duplicated by
 * `id`, and sorted by `start_date_local` descending.
 *
 * A multi-window scan reports progress once per window, so a streamed call
 * shows something between its requests (#51).
 */
export async function listActivities(
  apiKey: string,
  range: DateRange,
  progress: ReportProgress = NO_PROGRESS,
  options: ReadOptions = {},
): Promise<IntervalsActivity[]> {
  requireApiKey(apiKey);
  const windows = splitDateRangeIntoWindows(range.oldest, range.newest);
  const collected: IntervalsActivity[] = [];

  for (const [index, window] of windows.entries()) {
    if (windows.length > 1) {
      progress(
        `Listing activities ${window.oldest} to ${window.newest} (window ${index + 1} of ${windows.length})…`,
      );
    }
    const context = `listActivities for ${window.oldest} to ${window.newest}`;
    let data: unknown;
    try {
      const response = await intervalsApi.get<unknown>(
        athletePath("/activities"),
        {
          headers: authHeaders(apiKey),
          params: { oldest: window.oldest, newest: window.newest },
          ...options,
        },
      );
      data = response.data;
    } catch (error) {
      handleApiError(error, context);
    }
    collected.push(
      ...parseOrThrow(IntervalsActivitiesResponseSchema, data, context),
    );
  }

  const byId = new Map<string, IntervalsActivity>();
  for (const activity of collected) byId.set(activity.id, activity);
  return Array.from(byId.values()).sort((a, b) =>
    a.start_date_local < b.start_date_local
      ? 1
      : a.start_date_local > b.start_date_local
        ? -1
        : 0,
  );
}

/**
 * Planned workouts (WORKOUT events, every sport) on the athlete's calendar
 * in `range`, oldest first. Read only: RunFun writes the plan, this server
 * never does.
 */
export async function listPlannedWorkouts(
  apiKey: string,
  range: DateRange,
): Promise<IntervalsEvent[]> {
  requireApiKey(apiKey);
  const context = `listPlannedWorkouts for ${range.oldest} to ${range.newest}`;
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(athletePath("/events"), {
      headers: authHeaders(apiKey),
      params: {
        oldest: range.oldest,
        newest: range.newest,
        category: "WORKOUT",
      },
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsEventsResponseSchema, data, context).sort(
    (a, b) => a.start_date_local.localeCompare(b.start_date_local),
  );
}

/**
 * The weather forecast of each location in the athlete's settings
 * (`GET /athlete/{id}/weather-forecast`): 14 daily rows and 40 rows in 3-hour
 * steps. Its coordinates are rounded; see the schema.
 */
export async function getWeatherForecasts(
  apiKey: string,
): Promise<IntervalsForecast[]> {
  requireApiKey(apiKey);
  const context = "getWeatherForecasts";
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/weather-forecast"),
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return (
    parseOrThrow(IntervalsForecastResponseSchema, data, context).forecasts ?? []
  );
}

/**
 * The athlete's forecast locations and whether each is on
 * (`GET /athlete/{id}/weather-config`). Read only when no forecast came back,
 * to say why. Not cached, so a setting just changed shows at once.
 */
export async function getForecastLocations(
  apiKey: string,
): Promise<IntervalsForecastLocation[]> {
  requireApiKey(apiKey);
  const context = "getForecastLocations";
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/weather-config"),
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return (
    parseOrThrow(IntervalsWeatherConfigSchema, data, context).forecasts ?? []
  );
}

/**
 * Searches every activity in the athlete's history by name, or by exact tag
 * when `query` starts with `#`, via `GET /athlete/{id}/activities/search-full`
 * (full Activity rows, case-insensitive name match, not bounded by date;
 * verified 2026-10-05, docs/api-notes.md). Sorted newest first.
 */
export async function searchActivities(
  apiKey: string,
  query: string,
  limit: number,
): Promise<IntervalsActivity[]> {
  requireApiKey(apiKey);
  const context = `searchActivities for "${query}"`;
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/activities/search-full"),
      { headers: authHeaders(apiKey), params: { q: query, limit } },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsActivitiesResponseSchema, data, context).sort(
    (a, b) =>
      a.start_date_local < b.start_date_local
        ? 1
        : a.start_date_local > b.start_date_local
          ? -1
          : 0,
  );
}

/** Query for {@link searchActivitiesByIntervals}; every field is sent. */
export interface IntervalsIntervalSearchQuery {
  /** Shortest matching interval, s. */
  minSecs: number;
  /** Longest matching interval, s. */
  maxSecs: number;
  /** Lowest interval `intensity`, whole %. */
  minIntensity: number;
  /** Highest interval `intensity`, whole %. */
  maxIntensity: number;
  /** Fewest matching intervals. */
  minReps: number;
  /** Most matching intervals. */
  maxReps: number;
  /** At most 100 (a larger value is a 422). */
  limit: number;
}

/**
 * Finds activities with intervals in a time and intensity band, across the
 * athlete's whole history and every sport, via
 * `GET /athlete/{id}/activities/interval-search`. Full Activity rows, newest
 * first, without `icu_intervals`. It also matches recovery intervals, and
 * its count rule does not follow the current intervals, so treat the rows
 * as candidates (verified 2026-10-08, docs/api-notes.md). Sends no `type`:
 * on the verified account only no type (or `HR`) returned rows.
 */
export async function searchActivitiesByIntervals(
  apiKey: string,
  query: IntervalsIntervalSearchQuery,
): Promise<IntervalsActivity[]> {
  requireApiKey(apiKey);
  const context = `searchActivitiesByIntervals for ${query.minSecs}-${query.maxSecs} s`;
  // The seven named fields only: a caller's wider object (the search band
  // also carries `intensityUsed`) must not leak extra query keys.
  const params = {
    minSecs: query.minSecs,
    maxSecs: query.maxSecs,
    minIntensity: query.minIntensity,
    maxIntensity: query.maxIntensity,
    minReps: query.minReps,
    maxReps: query.maxReps,
    limit: query.limit,
  };
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/activities/interval-search"),
      { headers: authHeaders(apiKey), params },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsActivitiesResponseSchema, data, context).sort(
    (a, b) =>
      a.start_date_local < b.start_date_local
        ? 1
        : a.start_date_local > b.start_date_local
          ? -1
          : 0,
  );
}

/**
 * Reads several activities in one request via
 * `GET /athlete/{athleteId}/activities/{ids}` (comma-separated). Pass the
 * `i`-prefixed ids the API returns: a bare numeric id is dropped. Unknown
 * and repeated ids are dropped with no error, and the rows do not come
 * back in request order, so key the result by `id`.
 * `options.intervals: true` adds `icu_intervals` and `icu_groups` to every
 * row. An empty `ids` returns `[]` with no request.
 */
export async function getActivitiesByIds(
  apiKey: string,
  ids: readonly string[],
  options: { intervals?: boolean } = {},
): Promise<IntervalsActivity[]> {
  requireApiKey(apiKey);
  if (ids.length === 0) return [];
  const context = `getActivitiesByIds for ${ids.length} ids`;
  const params: Record<string, string | number | boolean> = {};
  if (options.intervals) params.intervals = true;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath(`/activities/${ids.join(",")}`),
      { headers: authHeaders(apiKey), params },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsActivitiesResponseSchema, data, context);
}

/**
 * Fetches a single activity, always with `?intervals=true`, which populates
 * its `icu_intervals` field (empty otherwise; see docs/api-notes.md). One URL
 * per activity, so every tool shares one cached read (#322), as the streams
 * superset does for streams (#71). `options.skipCache: true` bypasses
 * the response cache entirely (neither reads nor stores), for a caller that
 * needs a guaranteed-fresh read, e.g. immediately after `updateActivity`.
 */
export async function getActivity(
  apiKey: string,
  id: string,
  options: { skipCache?: boolean } = {},
): Promise<IntervalsActivity> {
  requireApiKey(apiKey);
  const context = `getActivity for ID ${id}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(`/activity/${id}`, {
      headers: authHeaders(apiKey),
      params: { intervals: true },
      skipCache: options.skipCache,
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsActivitySchema, data, context);
}

/** Writable activity fields for {@link updateActivity}; only the keys the
 * caller supplies are sent (unset keys are `undefined`, dropped by
 * `JSON.stringify`), so a partial patch never overwrites an untouched field. */
export interface IntervalsActivityUpdate {
  name?: string;
  description?: string;
  gear?: { id: string };
  icu_rpe?: number;
  feel?: number;
  /** intervals.icu sets `sub_type` ("RACE" or null) to match. */
  race?: boolean;
  /** Replaces the whole list; an empty one clears it. */
  tags?: string[];
}

/**
 * Updates an activity via `PUT /activity/{id}`, sending only the keys in
 * `patch`. Like every write in this client, it goes through `intervalsApi`
 * unretried (fetchClient.ts only retries GET/HEAD; a PUT that fails mid-flight
 * may already have mutated state, so it surfaces the error instead of
 * silently repeating it): a `RateLimitError` is rethrown intact, anything else
 * wrapped in {@link IntervalsApiError}.
 *
 * Invalidates the activity's own cached reads, the athlete's activities
 * list, the gear list, and the athlete pace curves (their `activities` map
 * carries each ranked run's name, which `get-best-efforts` reports) in a
 * `finally`, whatever the outcome: a failed PUT (a 5xx, a network fault, a
 * timeout) may still have mutated state server-side, and `fetchClient.ts`'s automatic write invalidation only
 * fires on a successful response, so without this a caller reading right
 * after a failed write could keep being served the pre-write cache entry.
 */
export async function updateActivity(
  apiKey: string,
  id: string,
  patch: IntervalsActivityUpdate,
): Promise<IntervalsActivity> {
  requireApiKey(apiKey);
  const context = `updateActivity for ID ${id}`;

  let data: unknown;
  try {
    const response = await intervalsApi.put<unknown>(`/activity/${id}`, patch, {
      headers: authHeaders(apiKey),
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  } finally {
    intervalsApi.invalidateWritten(`/activity/${id}`);
    intervalsApi.invalidateWritten(athletePath("/activities"));
    intervalsApi.invalidateWritten(athletePath("/gear"));
    intervalsApi.invalidateWritten(athletePath("/pace-curves.json"));
  }
  return parseOrThrow(IntervalsActivitySchema, data, context);
}

/** A completed activity as {@link createManualActivity} sends it. Distance in
 * metres, time in seconds, `start_date_local` with no zone. */
export interface IntervalsManualActivity {
  start_date_local: string;
  type: string;
  name: string;
  distance: number;
  moving_time: number;
  description?: string;
  icu_rpe?: number;
  feel?: number;
}

const IntervalsCreatedActivitySchema = z.object({ id: z.string() });

/**
 * Creates a completed activity via `POST /athlete/{id}/activities/manual` and
 * returns its id. Unretried, like every write: a repeat would add a second
 * activity.
 *
 * A new activity changes the activity lists and searches, the gear list
 * (intervals.icu can assign the default shoe), fitness in the wellness
 * records from its day on, and it may change the curves and the plan's paired
 * workouts. All are invalidated in a `finally`, whatever the outcome, for the
 * same reason as {@link updateActivity}.
 */
export async function createManualActivity(
  apiKey: string,
  entry: IntervalsManualActivity,
): Promise<{ id: string }> {
  requireApiKey(apiKey);
  const context = `createManualActivity for ${entry.start_date_local}`;

  let data: unknown;
  try {
    const response = await intervalsApi.post<unknown>(
      athletePath("/activities/manual"),
      entry,
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  } finally {
    for (const branch of [
      "/activities",
      "/gear",
      "/wellness",
      "/pace-curves.json",
      "/hr-curves.json",
      "/events",
    ]) {
      intervalsApi.invalidateWritten(athletePath(branch));
    }
  }
  return parseOrThrow(IntervalsCreatedActivitySchema, data, context);
}

/** Fetches an activity's interval (WORK/RECOVERY) breakdown. */
export async function getActivityIntervals(
  apiKey: string,
  id: string,
): Promise<IntervalsIntervals> {
  requireApiKey(apiKey);
  const context = `getActivityIntervals for ID ${id}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      `/activity/${id}/intervals`,
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsIntervalsSchema, data, context);
}

/** How a background read asks for data, apart from the tool calls' cached reads. */
export interface ReadOptions {
  /** Neither read nor store a cached response. */
  skipCache?: boolean;
  /** One attempt only (`FetchClient`). */
  noRetry?: boolean;
}

/** Fetches the requested data streams for an activity. */
export async function getActivityStreams(
  apiKey: string,
  id: string,
  types: string[],
  options: ReadOptions = {},
): Promise<IntervalsStream[]> {
  requireApiKey(apiKey);
  const context = `getActivityStreams for ID ${id}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      `/activity/${id}/streams.json?types=${types.join(",")}`,
      { headers: authHeaders(apiKey), ...options },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsStreamsResponseSchema, data, context);
}

/**
 * The modelled wind over part of an activity
 * (`GET /activity/{id}/weather-summary`). `range` is a pair of indexes into
 * the raw streams, `end` exclusive; an `end` past the stream length is an
 * HTTP 500, so the caller clamps it.
 *
 * INVARIANT: call this only for an activity whose own record already has
 * wind values (`average_wind_speed`), and never call
 * `GET /activity/{id}/map?weather=true`. On an activity with no weather that
 * GET is a write: intervals.icu fetches the weather, analyses the activity
 * again and stores the result, which can change its load and the athlete's
 * fitness. Whether this endpoint can do the same is not known
 * (docs/api-notes.md, "Wind, rain and weather coverage").
 */
export async function getActivityWeatherSummary(
  apiKey: string,
  id: string,
  range: { start: number; end: number },
): Promise<IntervalsWeatherSummary> {
  requireApiKey(apiKey);
  const context = `getActivityWeatherSummary for ID ${id}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      `/activity/${id}/weather-summary`,
      {
        headers: authHeaders(apiKey),
        params: { start_index: range.start, end_index: range.end },
      },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsWeatherSummarySchema, data, context);
}

/**
 * Downloads an activity's original uploaded file (`GET /activity/{id}/file`)
 * as raw bytes: a FIT file for a FIT upload, which is the only file a tool
 * reads (for weather the activity record leaves out, `activityWeather.ts`).
 * intervals.icu has no file for a Strava stub or a manual entry; that is a
 * 404 like any other.
 */
export async function getActivityFile(
  apiKey: string,
  id: string,
): Promise<Uint8Array> {
  requireApiKey(apiKey);
  const context = `getActivityFile for ID ${id}`;
  try {
    const response = await intervalsApi.get<Uint8Array>(
      `/activity/${id}/file`,
      { headers: authHeaders(apiKey), responseType: "bytes" },
    );
    return response.data;
  } catch (error) {
    handleApiError(error, context);
  }
}

/**
 * Lists the authenticated athlete's gear (shoes/bikes). `options.skipCache:
 * true` bypasses the response cache entirely, for a caller that needs a
 * guaranteed-fresh list, e.g. `update-activity` validating a `gearId`
 * against gear that may have just been added.
 */
export async function listGear(
  apiKey: string,
  options: { skipCache?: boolean } = {},
): Promise<IntervalsGear[]> {
  requireApiKey(apiKey);
  const context = "listGear";

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(athletePath("/gear"), {
      headers: authHeaders(apiKey),
      skipCache: options.skipCache,
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsGearResponseSchema, data, context);
}

/** Writable gear fields for {@link updateGear}. `retired` is a local
 * YYYY-MM-DD to retire, `""` to un-retire (docs/api-notes.md). */
export interface IntervalsGearUpdate {
  retired?: string;
}

/** A new distance reminder for {@link createGearReminder}; `distance` is in
 * metres. */
export interface IntervalsGearReminderCreate {
  name: string;
  distance: number;
}

/**
 * Runs one gear write and invalidates the gear list in a `finally`, whatever
 * the outcome, for the same reason as {@link updateActivity}: a failed write
 * may still have changed state. The list carries the gear names that
 * get-activity and get-running-summary show, so this keeps them current too.
 * Every gear write answers with the gear item.
 */
async function writeGear(
  apiKey: string,
  context: string,
  send: () => Promise<{ data: unknown }>,
): Promise<IntervalsGear> {
  requireApiKey(apiKey);
  let data: unknown;
  try {
    data = (await send()).data;
  } catch (error) {
    handleApiError(error, context);
  } finally {
    intervalsApi.invalidateWritten(athletePath("/gear"));
  }
  return parseOrThrow(IntervalsGearSchema, data, context);
}

/** Updates a gear item via `PUT /athlete/{id}/gear/{gearId}`, sending only the
 * keys in `patch`. Unretried, like every write. */
export async function updateGear(
  apiKey: string,
  gearId: string,
  patch: IntervalsGearUpdate,
): Promise<IntervalsGear> {
  return writeGear(apiKey, `updateGear for ID ${gearId}`, () =>
    intervalsApi.put<unknown>(athletePath(`/gear/${gearId}`), patch, {
      headers: authHeaders(apiKey),
    }),
  );
}

/** Adds a reminder via `POST /athlete/{id}/gear/{gearId}/reminder`. */
export async function createGearReminder(
  apiKey: string,
  gearId: string,
  reminder: IntervalsGearReminderCreate,
): Promise<IntervalsGear> {
  return writeGear(apiKey, `createGearReminder for gear ${gearId}`, () =>
    intervalsApi.post<unknown>(
      athletePath(`/gear/${gearId}/reminder`),
      reminder,
      { headers: authHeaders(apiKey) },
    ),
  );
}

/**
 * Resets a reminder's usage count via
 * `PUT /athlete/{id}/gear/{gearId}/reminder/{reminderId}?reset=true` with an
 * empty body, as the web app's Reset button sends it (docs/api-notes.md).
 */
export async function resetGearReminder(
  apiKey: string,
  gearId: string,
  reminderId: number,
): Promise<IntervalsGear> {
  return writeGear(
    apiKey,
    `resetGearReminder ${reminderId} for gear ${gearId}`,
    () =>
      intervalsApi.put<unknown>(
        athletePath(`/gear/${gearId}/reminder/${reminderId}`),
        {},
        { headers: authHeaders(apiKey), params: { reset: true } },
      ),
  );
}

/**
 * Fetches one day's wellness record via `GET /athlete/{id}/wellness/{date}`.
 * A day with no record still answers 200, with every field null
 * (docs/api-notes.md). `options.skipCache: true` bypasses the response
 * cache, for `update-wellness`'s reads around its write.
 */
export async function getWellnessDay(
  apiKey: string,
  date: string,
  options: { skipCache?: boolean } = {},
): Promise<IntervalsWellness> {
  requireApiKey(apiKey);
  const context = `getWellnessDay for ${date}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath(`/wellness/${date}`),
      { headers: authHeaders(apiKey), skipCache: options.skipCache },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsWellnessSchema, data, context);
}

/** Writable wellness fields for {@link updateWellness}. A numeric field set
 * to `-1` clears it, and `comments: ""` clears the comments, as the web app
 * does (docs/api-notes.md). */
export interface IntervalsWellnessUpdate {
  soreness?: number;
  fatigue?: number;
  stress?: number;
  mood?: number;
  motivation?: number;
  injury?: number;
  sleepQuality?: number;
  comments?: string;
}

/**
 * Updates one day's wellness via `PUT /athlete/{id}/wellness/{date}`, which
 * changes only the fields sent (OpenAPI `updateWellness`). Unretried, like
 * every write. Invalidates the athlete's wellness reads (the day, every
 * range, and the fitness reads built on them) in a `finally`, whatever the
 * outcome, for the same reason as {@link updateActivity}.
 */
export async function updateWellness(
  apiKey: string,
  date: string,
  patch: IntervalsWellnessUpdate,
): Promise<IntervalsWellness> {
  requireApiKey(apiKey);
  const context = `updateWellness for ${date}`;

  let data: unknown;
  try {
    const response = await intervalsApi.put<unknown>(
      athletePath(`/wellness/${date}`),
      patch,
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  } finally {
    intervalsApi.invalidateWritten(athletePath("/wellness"));
  }
  return parseOrThrow(IntervalsWellnessSchema, data, context);
}

/**
 * Fetches daily wellness records across `range`. `options.fields` sends
 * `fields=` (comma-joined) so the response carries only the requested keys
 * (verified 2026-09-25, docs/api-notes.md), useful for a caller that only
 * needs `ctl`/`atl`/`ctlLoad`/`atlLoad` from a long window.
 */
export async function getWellness(
  apiKey: string,
  range: DateRange,
  options: { fields?: string[] } = {},
): Promise<IntervalsWellness[]> {
  requireApiKey(apiKey);
  const context = `getWellness for ${range.oldest} to ${range.newest}`;
  const params: Record<string, string> = {
    oldest: range.oldest,
    newest: range.newest,
  };
  if (options.fields && options.fields.length > 0) {
    params.fields = options.fields.join(",");
  }

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(athletePath("/wellness"), {
      headers: authHeaders(apiKey),
      params,
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsWellnessResponseSchema, data, context);
}

/** Fetches per-sport zone/threshold settings (e.g. `type: "Run"`). */
export async function getSportSettings(
  apiKey: string,
  type: string,
): Promise<IntervalsSportSettings> {
  requireApiKey(apiKey);
  const context = `getSportSettings for ${type}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath(`/sport-settings/${type}`),
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsSportSettingsSchema, data, context);
}

/**
 * Fetches every sport settings group in one request (verified 2026-10-08:
 * one entry per group, each the same shape as `/sport-settings/{type}`).
 * `get-athlete-zones` matches its `sport` against each group's `types`.
 */
export async function listSportSettings(
  apiKey: string,
): Promise<IntervalsSportSettings[]> {
  requireApiKey(apiKey);
  const context = "listSportSettings";

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/sport-settings"),
      { headers: authHeaders(apiKey) },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsSportSettingsListSchema, data, context);
}

/**
 * Fetches the athlete's best heart rate curves for one sport settings
 * group: `type` picks the group, not one activity type. Works with athlete
 * id `0`, and `f1`/`f2`/`f3` are not needed, although the spec marks them
 * as required (verified 2026-10-08). A window with no activities is left
 * out of `list`.
 */
export async function getAthleteHrCurves(
  apiKey: string,
  options: { type: string; curves: string[] },
): Promise<IntervalsAthleteHrCurves> {
  requireApiKey(apiKey);
  const context = `getAthleteHrCurves for ${options.curves.join(",")}`;

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/hr-curves.json"),
      {
        headers: authHeaders(apiKey),
        params: { type: options.type, curves: options.curves.join(",") },
      },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsAthleteHrCurvesSchema, data, context);
}

/**
 * The athlete's `timezone` from `GET /athlete/{INTERVALS_ATHLETE_ID}`, so a
 * coach key reads the configured athlete's zone, not its own. Returns null
 * when it is unset or blank. The spec types it as a string; an IANA name is
 * assumed but not verified live, so the caller validates it
 * (`setAthleteTimeZone` in config.ts).
 *
 * Never cached: `intervalsCacheTtl` has no TTL for `/athlete/{id}`, and none
 * must be added, because the record carries `icu_api_key`. Errors survive
 * translation, as for every read here.
 */
export async function getAthleteTimeZone(
  apiKey: string,
): Promise<string | null> {
  const athlete = await getAthleteSelf(apiKey, "getAthleteTimeZone");
  return athlete.timezone?.trim() || null;
}

/**
 * True when the athlete's intervals.icu shows form as a percentage of
 * fitness (`icu_form_as_percent` on `GET /athlete/{id}`, #512); false when
 * it is off or unset. The same uncached read as {@link getAthleteTimeZone}.
 */
export async function getAthleteFormAsPercent(
  apiKey: string,
): Promise<boolean> {
  const athlete = await getAthleteSelf(apiKey, "getAthleteFormAsPercent");
  return athlete.icu_form_as_percent === true;
}

/** The two settings read off the athlete's own record; see the schema. */
async function getAthleteSelf(
  apiKey: string,
  context: string,
): Promise<z.infer<typeof IntervalsAthleteTimeZoneSchema>> {
  requireApiKey(apiKey);
  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(athletePath(""), {
      headers: authHeaders(apiKey),
    });
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsAthleteTimeZoneSchema, data, context);
}

/**
 * Fetches the athlete's own pace curves (best time per distance, across one
 * or more named windows in one request). Works with athlete id `0` (verified
 * 2026-09-25). `subMaxEfforts` above 0 adds that many ranks below the best,
 * each from another activity, in the same response (`submax_values`,
 * verified 2026-10-08); 0 or absent sends no parameter, so the URL and its
 * cache key stay the plain read.
 */
export async function getAthletePaceCurves(
  apiKey: string,
  options: {
    type: string;
    curves: string[];
    subMaxEfforts?: number;
    /** Grade-adjusted curves; a query param, so the cache keys it apart. */
    gap?: boolean;
  },
): Promise<IntervalsAthletePaceCurves> {
  requireApiKey(apiKey);
  const context = `getAthletePaceCurves for ${options.curves.join(",")}`;
  const params: Record<string, string | number> = {
    type: options.type,
    curves: options.curves.join(","),
  };
  if (options.subMaxEfforts && options.subMaxEfforts > 0) {
    params.subMaxEfforts = options.subMaxEfforts;
  }
  if (options.gap) params.gap = "true";

  let data: unknown;
  try {
    const response = await intervalsApi.get<unknown>(
      athletePath("/pace-curves.json"),
      { headers: authHeaders(apiKey), params },
    );
    data = response.data;
  } catch (error) {
    handleApiError(error, context);
  }
  return parseOrThrow(IntervalsAthletePaceCurvesSchema, data, context);
}
