import { z } from "zod";
import {
  mostCommonTemperatureSource,
  SOURCE_TEXT,
  temperatureReading,
} from "../activityWeather";
import { getTimeZone } from "../config";
import {
  activityDisplayName,
  formatDuration,
  formatSigned,
  round,
} from "../formatters";
import {
  getActivity,
  getAthletePaceCurves,
  type IntervalsActivity,
  listActivities,
} from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { formatRaceTime, type Prediction } from "../racePrediction";
import {
  CANDIDATE_WINDOW_DAYS,
  canBeJudged,
  curveIdsBefore,
  MIN_RACES_TO_JUDGE,
  predictBefore,
  predictionRecord,
  raceCandidates,
  raceSeconds,
} from "../racePredictionHistory";
import { isRepSession } from "../repSession";
import { localDate } from "../runTotals";
import { addDays, todayLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { intervalsActivityIdInput } from "./_ids";
import { CheckRacePredictionsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "check-race-predictions";
/** Each race is one pace-curve request. */
const MAX_RACES = 10;
const DEFAULT_DAYS = 730;
const MAX_DAYS = 3650;
const MAX_CANDIDATES = 8;
/** Stops past this share of the race time are pointed out. */
const STOPPED_SHARE = 0.02;

const description = `
Compares past race results with what get-race-prediction would have said the
day before each race: "can I trust my race prediction?", "how close was the
prediction for my last marathon?" or "do I race faster or slower than
predicted?". For each race: the predicted time and its confidence, the real
time, the difference, and the climb and temperature, which can explain a slow
result. With ${MIN_RACES_TO_JUDGE} races or more, the average difference too.

For the next race's time and splits, use get-race-prediction; for best times
over standard distances, get-best-efforts.

Notes:
- It reads runs marked as a race in intervals.icu. Many are not marked: the
  result then lists runs that look like a race (candidates), not judged. Ask
  the athlete which were races, then call again with their ids in activityIds.
- A prediction uses only efforts from before race day, with today's rules. It
  is made now, so it can differ from what was shown at the time.
- It is for the distance the watch recorded, and the real time is start to
  finish, stops included. A warm-up in the same recording makes it wrong.
- The prediction knows no course and no weather. A run that was not a full
  effort says nothing about the prediction.
- Nothing here changes get-race-prediction.
`;

const inputSchema = z.object({
  activityIds: z
    .array(
      intervalsActivityIdInput("A past race.", {
        allowLatest: false,
      }),
    )
    .min(1)
    .max(MAX_RACES)
    .optional()
    .describe(
      `The races to check, marked as a race or not, at most ${MAX_RACES}. Default: the newest marked races of the last days.`,
    ),
  days: z
    .number()
    .int()
    .positive()
    .max(MAX_DAYS)
    .default(DEFAULT_DAYS)
    .describe(
      `How many days back to look for races (default: ${DEFAULT_DAYS}, max: ${MAX_DAYS}). Not used with activityIds.`,
    ),
});

type CheckRacePredictionsInput = z.input<typeof inputSchema>;

type Result = z.infer<typeof CheckRacePredictionsOutputSchema>;

const plural = (n: number, word: string, many = `${word}s`) =>
  `${n} ${n === 1 ? word : many}`;

/** The races to judge and the runs to ask about. */
async function findRaces(
  apiKey: string,
  activityIds: (string | number)[] | undefined,
  days: number,
  progress: ReportProgress,
) {
  if (activityIds) {
    const races: IntervalsActivity[] = [];
    for (const id of new Set(activityIds.map(String))) {
      races.push(await getActivity(apiKey, id));
    }
    races.sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
    return { races, candidates: [], searched: null, stubs: 0 };
  }
  const newest = todayLocal(getTimeZone());
  const searched = { oldest: addDays(newest, 1 - days), newest };
  const activities = await listActivities(apiKey, searched, progress);
  return {
    races: activities.filter((a) => a.race === true && canBeJudged(a)),
    candidates: raceCandidates(activities),
    searched,
    stubs: activities.filter((a) => a.source === "STRAVA").length,
  };
}

const runFields = (a: IntervalsActivity) => ({
  id: a.id,
  date: localDate(a),
  name: activityDisplayName(a),
  distance_km: round((a.distance ?? 0) / 1000, 2),
  time_seconds: Math.round(raceSeconds(a)),
});

const differencePct = (a: IntervalsActivity, prediction: Prediction) =>
  (raceSeconds(a) / prediction.predictedSeconds - 1) * 100;

export const checkRacePredictionsTool = {
  name,
  title: "Check race predictions",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: CheckRacePredictionsOutputSchema,
  execute: async (
    { activityIds, days = DEFAULT_DAYS }: CheckRacePredictionsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      const { races, candidates, searched, stubs } = await findRaces(
        apiKey,
        activityIds,
        days,
        progress,
      );
      const warnings: string[] = [];
      for (const a of races.filter((r) => !canBeJudged(r))) {
        warnings.push(
          `${activityDisplayName(a)} (${a.id}) is not checked: it is not a run of 1.5 km or more with a time that intervals.icu can give.`,
        );
      }
      const usable = races.filter(canBeJudged);
      const checked = usable.slice(0, MAX_RACES);
      if (usable.length > checked.length) {
        warnings.push(
          `The newest ${MAX_RACES} of ${usable.length} marked races are checked. For the others, give their ids in activityIds.`,
        );
      }
      if (stubs > 0) {
        warnings.push(
          `${plural(stubs, "activity", "activities")} synced from Strava ${stubs === 1 ? "is" : "are"} left out, because intervals.icu gives no data for them. A race can be missing.`,
        );
      }

      const readings = checked.map((a) => temperatureReading(a, 1));
      const source = mostCommonTemperatureSource(readings);
      const rows: Result["races"] = [];
      const differences: number[] = [];
      for (const [i, race] of checked.entries()) {
        progress(`Predicting race ${i + 1} of ${checked.length}…`, {
          important: true,
        });
        const ids = curveIdsBefore(localDate(race));
        const curves = await getAthletePaceCurves(apiKey, {
          type: "Run",
          curves: [ids.all, ids.recent],
        });
        const prediction = predictBefore(race, curves);
        if (prediction) differences.push(differencePct(race, prediction));
        const label = `${activityDisplayName(race)} on ${localDate(race)}`;
        const seconds = raceSeconds(race);
        const stopped = seconds - (race.moving_time ?? seconds);
        if (stopped > STOPPED_SHARE * seconds) {
          warnings.push(
            `${label}: the real time includes ${formatDuration(stopped)} of stops. Its moving time is ${formatDuration(race.moving_time ?? seconds)}.`,
          );
        }
        if (isRepSession(race)) {
          warnings.push(
            `${label}: its laps look like a session with repetitions. If the recording holds a warm-up or more than the race, the difference is wrong.`,
          );
        }
        rows.push({
          ...runFields(race),
          marked_as_race: race.race === true,
          moving_time_seconds: race.moving_time ?? null,
          predicted_seconds: prediction?.predictedSeconds ?? null,
          difference_seconds: prediction
            ? Math.round(seconds - prediction.predictedSeconds)
            : null,
          difference_pct: prediction
            ? round(differencePct(race, prediction), 1)
            : null,
          confidence: prediction?.confidence ?? null,
          confidence_notes: prediction?.confidenceNotes ?? [],
          based_on: prediction && {
            activity_id: prediction.primary.source.activityId,
            activity_name: prediction.primary.source.activityName,
            date: prediction.primary.source.date,
            distance_m: Math.round(prediction.primary.source.distanceMeters),
            time_seconds: Math.round(prediction.primary.source.elapsedSeconds),
          },
          elevation_gain_m:
            race.total_elevation_gain == null
              ? null
              : Math.round(race.total_elevation_gain),
          temperature_c: source && readings[i]!.temperatures[source],
        });
      }

      const record = predictionRecord(differences);
      const result: Result = {
        searched,
        races: rows,
        judged: differences.length,
        summary: record && {
          races: record.races,
          mean_difference_pct: round(record.meanPct, 1),
          mean_error_pct: round(record.meanAbsPct, 1),
          slower_than_predicted: record.slower,
          faster_than_predicted: record.faster,
        },
        candidate_count: candidates.length,
        candidates: candidates.slice(0, MAX_CANDIDATES).map(runFields),
        temperature_source: source,
        warnings,
        units: { distance: "km", time: "s", elevation: "m" },
      };
      warnOnSchemaDrift(name, CheckRacePredictionsOutputSchema, result);
      return {
        content: [{ type: "text" as const, text: render(result) }],
        structuredContent: result,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: "check past race predictions",
              notFound:
                "One of activityIds was not found. Check the ids with list-activities.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};

function render(result: Result): string {
  const { races, searched, summary, candidates } = result;
  const lines = [
    `Race predictions from the day before, against the results${searched ? ` (runs marked as a race, ${searched.oldest} to ${searched.newest})` : ""}`,
  ];
  if (races.length === 0) lines.push("  No race to check.");
  for (const r of races) {
    lines.push(
      "",
      `${r.date} ${r.name}: ${r.distance_km} km${r.marked_as_race ? "" : ", not marked as a race"} [${r.id}]`,
    );
    if (r.predicted_seconds === null) {
      lines.push(
        `  Ran ${formatRaceTime(r.time_seconds)}. No prediction: no run of 1.5 km or more from before that day.`,
      );
    } else {
      const seconds = r.difference_seconds!;
      const size =
        seconds === 0
          ? "as predicted"
          : `${formatRaceTime(Math.abs(seconds))} ${seconds > 0 ? "slower" : "faster"} than predicted, ${formatSigned(r.difference_pct!, 1)}%`;
      lines.push(
        `  Predicted ${formatRaceTime(r.predicted_seconds)}, ran ${formatRaceTime(r.time_seconds)}: ${size}`,
        `  Confidence ${r.confidence}, mostly from ${r.based_on!.activity_name} on ${r.based_on!.date} (${round(r.based_on!.distance_m / 1000, 2)} km in ${formatRaceTime(r.based_on!.time_seconds)})`,
      );
    }
    const conditions = [
      r.elevation_gain_m !== null && `${r.elevation_gain_m} m of climb`,
      r.temperature_c !== null && `${r.temperature_c} °C`,
    ].filter(Boolean);
    if (conditions.length > 0) {
      lines.push(`  The prediction does not know: ${conditions.join(", ")}`);
    }
  }
  if (races.length > 0) {
    lines.push("");
    if (result.temperature_source) {
      lines.push(`Temperature: ${SOURCE_TEXT[result.temperature_source]}.`);
    }
    lines.push(
      summary
        ? `Over ${summary.races} races the result was ${Math.abs(summary.mean_difference_pct)}% ${summary.mean_difference_pct >= 0 ? "slower" : "faster"} than predicted on average (${summary.slower_than_predicted} slower, ${summary.faster_than_predicted} faster). The average error, in either direction, was ${summary.mean_error_pct}%.`
        : `${plural(result.judged, "race")} with a prediction: too few to judge how good the predictions are (${MIN_RACES_TO_JUDGE} or more are needed).`,
    );
  }
  if (candidates.length > 0) {
    lines.push(
      "",
      `Not marked as a race, but may be one: a hard run that was the fastest for its distance within ${CANDIDATE_WINDOW_DAYS} days on each side, or of marathon length. Ask which were races, then call again with activityIds.`,
      ...candidates.map(
        (c) =>
          `  ${c.date} ${c.name}: ${c.distance_km} km in ${formatRaceTime(c.time_seconds)} [${c.id}]`,
      ),
    );
    if (result.candidate_count > candidates.length) {
      lines.push(
        `  (${result.candidate_count - candidates.length} older ones not listed)`,
      );
    }
  } else if (searched) {
    lines.push(
      "",
      "A race that is not marked in intervals.icu can be missing. Give its id in activityIds.",
    );
  }
  if (result.warnings.length > 0) {
    lines.push("", "Warnings", ...result.warnings.map((w) => `  - ${w}`));
  }
  return lines.join("\n");
}
