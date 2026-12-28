import { z } from "zod";
import {
  type CadenceLabel,
  cadenceLabel,
  cadenceUnit,
  formatLapLine,
  intervalTimeNotes,
  type LapEntry,
  mapIntervalsToLaps,
} from "../intervalLaps";
import { getActivity as getActivityClient } from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { withSwimIntervalTimes } from "../swimIntervals";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { intervalsActivityIdInput } from "./_ids";
import { fitListToBudget } from "./_responseBudget";
import { ActivityLapsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-activity-laps";

const description = `
Returns one intervals.icu activity's laps: distance, time, pace and
grade-adjusted pace (runs), pace per 100 m (swims) or speed (other sports),
HR, cadence, power, elevation gain and gradient for each lap. Works for any
sport.

For a run, get-running-summary already includes this lap table with the rest
of the summary, and get-activity lists the same intervals with pace and HR.
To judge a workout's reps, use get-interval-analysis; for even 1 km splits,
get-split-analysis.

Notes:
- intervals.icu has no separate lap list: these are its intervals
  (icu_intervals), which usually match the device laps, sometimes with a
  short RECOVERY between them.
- The count can differ from the device lap count (device_lap_count) when laps
  were edited in intervals.icu; the text says so.
- Cadence is steps per minute for Run, TrailRun, VirtualRun, Walk and Hike,
  strokes per minute for swims, rpm otherwise (units.cadence_label).
- A swim lap's time and pace leave out rests and turns; when its streams
  cannot be read, they include them and the text says so. elapsed_time_s is
  always the full time.
- An activity with no intervals gives a valid payload with lap_count: 0.
- Very long lap lists (about 80+) keep the first laps that fit the response
  size limit; lap_count stays the full count and the text names the fromLap
  that lists the rest.
`;

const inputSchema = z.object({
  id: intervalsActivityIdInput("The intervals.icu activity id."),
  fromLap: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe(
      "First lap to list (lap_index, 1-based). A cut response names the value that lists the rest. Default 1.",
    ),
});

type GetActivityLapsInput = z.infer<typeof inputSchema>;

interface ActivityLapsResponse {
  activity_id: string;
  activity_name: string;
  sport_type: string;
  lap_count: number;
  lap_source: "intervals.icu intervals";
  device_lap_count: number | null;
  intervals_edited: boolean | null;
  units: {
    distance: "km";
    pace: "min/km";
    swim_pace: "min/100m";
    speed: "km/h";
    time: "s";
    hr: "bpm";
    elevation: "m";
    cadence: "spm" | "rpm";
    cadence_label: CadenceLabel;
    gradient: "%";
  };
  laps: LapEntry[];
}

/** Builds the tool's text response. Exported for direct testing. */
export function formatActivityLapsText(response: ActivityLapsResponse): string {
  const lines = [
    `${response.sport_type} laps for "${response.activity_name}" [${response.activity_id}]`,
  ];

  if (response.lap_count === 0) {
    lines.push("No intervals recorded for this activity.");
    return lines.join("\n");
  }

  const [timeNote, ...notes] = intervalTimeNotes(response.laps);
  lines.push(
    `${response.lap_count} laps from ${response.lap_source} (usually the device's own laps); ${timeNote}`,
  );

  const flags: string[] = [];
  if (response.intervals_edited)
    flags.push("intervals were edited in intervals.icu");
  if (
    response.device_lap_count != null &&
    response.device_lap_count !== response.lap_count
  ) {
    flags.push(
      `the device recorded ${response.device_lap_count} laps, not ${response.lap_count}`,
    );
  }
  flags.push(...notes);
  if (flags.length > 0) lines.push(`Note: ${flags.join("; ")}.`);

  for (const lap of response.laps)
    lines.push(formatLapLine(lap, response.units.cadence_label));

  const first = response.laps[0]?.lap_index ?? 1;
  const last = response.laps.at(-1)?.lap_index ?? 0;
  const range =
    first > 1
      ? `laps ${first} to ${last}`
      : `the first ${response.laps.length}`;
  if (last < response.lap_count)
    lines.push(
      `Showing ${range} of ${response.lap_count} laps, to stay under the response size limit. get-activity-laps with fromLap ${last + 1} lists the rest.`,
    );
  else if (first > 1)
    lines.push(`Showing ${range} of ${response.lap_count} laps.`);

  return lines.join("\n");
}

export const getActivityLapsTool = {
  name,
  title: "Activity laps",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: ActivityLapsOutputSchema,
  execute: async (
    { id, fromLap }: GetActivityLapsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      progress(`Fetching laps for activity ${id}`);
      const activity = await withSwimIntervalTimes(
        apiKey,
        await getActivityClient(apiKey, id),
      );

      const sportType = activity.type ?? "Workout";
      const intervals = activity.icu_intervals ?? [];
      const allLaps = mapIntervalsToLaps(activity, intervals);
      if (fromLap > 1 && fromLap > allLaps.length) {
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ fromLap ${fromLap} is past the last lap: activity ${id} has ${allLaps.length} laps.`,
            },
          ],
          isError: true,
        };
      }
      const laps = allLaps.slice(fromLap - 1);

      const response: ActivityLapsResponse = {
        activity_id: activity.id,
        activity_name: activity.name ?? sportType,
        sport_type: sportType,
        lap_count: allLaps.length,
        lap_source: "intervals.icu intervals",
        device_lap_count: activity.icu_lap_count ?? null,
        intervals_edited: activity.icu_intervals_edited ?? null,
        units: {
          distance: "km",
          pace: "min/km",
          swim_pace: "min/100m",
          speed: "km/h",
          time: "s",
          hr: "bpm",
          elevation: "m",
          cadence: cadenceUnit(sportType),
          cadence_label: cadenceLabel(sportType),
          gradient: "%",
        },
        laps,
      };

      warnOnSchemaDrift(name, ActivityLapsOutputSchema, response);

      // A 100 km ultra with 1 km auto-laps is ~50k characters (#234).
      const { text, structured } = fitListToBudget(laps.length, (n) => {
        const shown = { ...response, laps: laps.slice(0, n) };
        return { text: formatActivityLapsText(shown), structured: shown };
      });

      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `fetch laps for activity ${id}`,
              notFound: `Activity ${id} was not found.`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
