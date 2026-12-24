import { type InputRequiredResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getTimeZone } from "../config";
import { activityDisplayName, formatDuration, round } from "../formatters";
import {
  createManualActivity,
  getActivity,
  type IntervalsActivity,
  type IntervalsManualActivity,
  listActivities,
} from "../intervalsClient";
import { dateInputSchema, dayLabel, nowLocal } from "../utils/localDate";
import {
  activitySeconds,
  diffManualActivity,
  entrySpans,
  findOverlaps,
  MAX_MOVING_TIME_SEC,
  overlapRange,
} from "../utils/manualActivity";
import { WRITE_DESTRUCTIVE } from "./_annotations";
import {
  confirmWrite,
  DECLINED_WARNING,
  quoteForConfirmation,
  type WriteConfirmContext,
} from "./_confirm";
import {
  isDefiniteWriteRejection,
  noteToolFailure,
  toolErrorText,
} from "./_errors";
import { resolveActivityGearName } from "./getActivity";
import { LogActivityOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "log-activity";

const description = `
Adds a completed run that intervals.icu does not have: "my watch died, add
yesterday's run, 8 km in 45 minutes, felt easy" or "log the run I forgot to
record". It writes data: show the athlete every value first and wait for a yes.
To change a run that is already there, use update-activity. It never writes
the training plan.

Notes:
- Ask the athlete for the start time, distance or time when they did not give
  it. Do not guess.
- intervals.icu can give the run the default shoe and add the distance to that
  shoe, and can compute a training load from the pace. Say so before the yes.
  The reply names the gear and the load it stored, or says there is no load.
- It lists the activities around that time fresh. A run that overlaps one, by
  elapsed time, or that ends after now, is refused and nothing is sent. So is
  one whose overlap is in doubt, when the host cannot ask the athlete.
- A host that supports elicitation asks the athlete to confirm the entry. A
  decline writes nothing; do not resend unless the athlete asks.
- A recording of the same run that syncs later can be a duplicate. This server
  cannot delete an activity.
- It sends one request, never retried. If that times out, or anything fails
  after it, the run may already exist. The response says so: check with
  list-activities, and again after a minute, before sending it again.
`;

/** Outside these a distance or time is far more likely a unit slip. */
const FASTEST_S_PER_KM = 90;
const SLOWEST_S_PER_KM = 1800;

const inputSchema = z.object({
  date: dateInputSchema.describe("The day the run started, YYYY-MM-DD, local."),
  startTime: z
    .string()
    .regex(
      /^([01]\d|2[0-3]):[0-5]\d$/,
      "must be a 24-hour time in HH:mm format",
    )
    .describe("Start time, HH:mm, 24-hour, local."),
  type: z
    .enum(["Run", "TrailRun", "VirtualRun"])
    .optional()
    .describe("Kind of run. Defaults to Run."),
  distanceKm: z.number().min(0.1).max(500).describe("Distance in km, e.g. 8."),
  movingTimeSec: z
    .number()
    .int()
    .min(10)
    .max(MAX_MOVING_TIME_SEC)
    .describe(
      "Moving time in seconds, without stops: 45 minutes is 2700. It is stored as the elapsed time too.",
    ),
  name: z
    .string()
    .refine((value) => value.trim().length > 0, {
      message: "name must not be empty or whitespace-only.",
    })
    .optional()
    .describe("Activity title. Defaults to the kind of run."),
  description: z
    .string()
    .refine((value) => value.trim().length > 0, {
      message: "description must not be empty or whitespace-only.",
    })
    .optional()
    .describe("A note to store as the activity's description."),
  rpe: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe("Session RPE, 1 (easiest) to 10 (hardest)."),
  feel: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe(
      "How the run felt, 1 to 5 on intervals.icu's scale: 1 is the strongest feeling, 5 the weakest.",
    ),
});

type LogActivityInput = z.infer<typeof inputSchema>;

const DEFAULT_NAMES = {
  Run: "Run",
  TrailRun: "Trail run",
  VirtualRun: "Virtual run",
} as const;

const DUPLICATE_WARNING =
  "If a recording of this run syncs later, it can be a duplicate: check for two entries and delete one in intervals.icu.";

function toEntry(input: LogActivityInput): IntervalsManualActivity {
  const type = input.type ?? "Run";
  return {
    start_date_local: `${input.date}T${input.startTime}:00`,
    type,
    name: input.name ?? DEFAULT_NAMES[type],
    distance: Math.round(input.distanceKm * 1000),
    moving_time: input.movingTimeSec,
    ...(input.description !== undefined && { description: input.description }),
    ...(input.rpe !== undefined && { icu_rpe: input.rpe }),
    ...(input.feel !== undefined && { feel: input.feel }),
  };
}

interface Reply {
  content: { type: "text"; text: string }[];
  isError?: true;
  inputRequired?: InputRequiredResult;
  structuredContent?: z.infer<typeof LogActivityOutputSchema>;
}

type Sent =
  | { reply: Reply }
  | { reply?: undefined; id: string; unknownWarnings: string[] };

/** The last call's list, confirmation and POST. */
let lastTurn: Promise<unknown> = Promise.resolve();

/** Runs `work` after every earlier call's, so two calls in flight together
 * cannot both see an empty list and both POST. It covers this process only. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = lastTurn.then(work);
  lastTurn = turn.catch(() => {});
  return turn;
}

/** `2031-03-02T07:00:00` as `2031-03-02 07:00`. */
const localLabel = (local: string) => local.slice(0, 16).replace("T", " ");
const kmText = (metres: number) => `${round(metres / 1000, 2)} km`;
const paceText = (entry: IntervalsManualActivity) =>
  `${formatDuration(Math.round(entry.moving_time / (entry.distance / 1000)))} /km`;

/** `"Morning Run" [i123] (Run, started 2031-03-02 07:00, 50:00 elapsed)`. */
function describeActivity(activity: IntervalsActivity): string {
  const seconds = activitySeconds(activity);
  const length =
    seconds > 0 ? `${formatDuration(seconds)} elapsed` : "no stored duration";
  return `"${activityDisplayName(activity)}" [${activity.id}] (${activity.type ?? "unknown type"}, started ${localLabel(activity.start_date_local)}, ${length})`;
}

function confirmMessage(
  entry: IntervalsManualActivity,
  warnings: string[],
): string {
  const label = localLabel(entry.start_date_local);
  return [
    "Add this run to intervals.icu?",
    [
      `Name: ${entry.name}`,
      `Type: ${entry.type}`,
      `Start: ${dayLabel(label.slice(0, 10))} ${label.slice(11)}`,
      `Distance: ${kmText(entry.distance)}`,
      `Moving time: ${formatDuration(entry.moving_time)} (${paceText(entry)})`,
      ...(entry.icu_rpe !== undefined ? [`RPE: ${entry.icu_rpe}`] : []),
      ...(entry.feel !== undefined
        ? [`Feel: ${entry.feel} (1 strongest to 5 weakest)`]
        : []),
      ...(entry.description !== undefined
        ? [`Description:\n${quoteForConfirmation(entry.description)}`]
        : []),
    ].join("\n"),
    "intervals.icu can give the run your default shoe and add the distance to that shoe. It can also compute a training load from the pace, which changes your fitness and fatigue from that day on.",
    [...warnings, DUPLICATE_WARNING].join("\n"),
  ].join("\n\n");
}

function toOutput(after: IntervalsActivity, gearName: string | null) {
  return {
    activity_id: after.id,
    name: after.name ?? null,
    type: after.type ?? null,
    start_date_local: after.start_date_local,
    distance_km:
      after.distance == null ? null : round(after.distance / 1000, 2),
    moving_time_s: after.moving_time ?? null,
    description: after.description ?? null,
    rpe: after.icu_rpe ?? null,
    feel: after.feel ?? null,
    training_load: after.icu_training_load ?? null,
    gear_id: after.gear?.id ?? null,
    gear_name: gearName,
    url: `https://intervals.icu/activities/${after.id}`,
  };
}

function gearText(gearId: string | null, gearName: string | null): string {
  if (gearId === null) return "Gear: none.";
  const label = gearName ? `"${gearName}" [${gearId}]` : `[${gearId}]`;
  return `Gear: ${label}, chosen by intervals.icu, so the distance counts toward it. If that is the wrong pair, change it with update-activity.`;
}

export const logActivityTool = {
  name,
  title: "Log activity",
  description,
  inputSchema,
  annotations: WRITE_DESTRUCTIVE,
  outputSchema: LogActivityOutputSchema,
  execute: async (
    input: LogActivityInput,
    apiKey: string,
    _progress?: unknown,
    context?: WriteConfirmContext,
  ): Promise<Reply> => {
    const refuse = (reason: string) => ({
      content: [
        { type: "text" as const, text: `❌ Nothing was logged. ${reason}` },
      ],
      isError: true as const,
    });

    const entry = toEntry(input);

    const secPerKm = entry.moving_time / (entry.distance / 1000);
    if (secPerKm < FASTEST_S_PER_KM || secPerKm > SLOWEST_S_PER_KM) {
      return refuse(
        `${kmText(entry.distance)} in ${formatDuration(entry.moving_time)} is ${paceText(entry)}, which is not a running pace. Check distanceKm (km) and movingTimeSec (seconds).`,
      );
    }

    const tz = getTimeZone();
    const readings = entrySpans(entry, tz);
    const [first] = readings;
    if (first === undefined) {
      return refuse(
        `${localLabel(entry.start_date_local)} does not exist in ${tz}: the clock skips it that day. Check the start time with the athlete.`,
      );
    }
    // A start the clock repeats is fine when either reading is in the past.
    const now = Date.now();
    const spans = readings.filter((span) => span.end <= now);
    const endLabel = nowLocal(tz, new Date(first.end));
    if (spans.length === 0) {
      return refuse(
        `The run would end at ${endLabel}, which is after now (${nowLocal(tz)}, ${tz}). This tool records completed runs only.`,
      );
    }

    // The new activity's id once the POST resolved. From then on a failure
    // means the run cannot be confirmed, not that it was not logged.
    let createdId: string | undefined;

    try {
      const sent = await inTurn(async (): Promise<Sent> => {
        const listed = await listActivities(
          apiKey,
          overlapRange(entry, spans, tz),
          undefined,
          { skipCache: true },
        );
        const { overlaps, unknown } = findOverlaps(spans, listed, tz);
        if (overlaps.length > 0) {
          return {
            reply: refuse(
              `${localLabel(entry.start_date_local)} to ${endLabel} overlaps ${overlaps.map(describeActivity).join(" and ")}. If that is the same run, change it with update-activity. If not, check the start time with the athlete.`,
            ),
          };
        }
        const unknownWarnings = unknown.map(
          (activity) =>
            `An overlap with ${describeActivity(activity)} could not be ruled out.`,
        );

        const confirmation = confirmWrite(context, {
          message: confirmMessage(entry, unknownWarnings),
          label: "Add the run",
          change: { tool: name, entry, unknown: unknown.map((a) => a.id) },
        });
        if (confirmation.status === "ask") {
          return {
            reply: { content: [], inputRequired: confirmation.result },
          };
        }
        if (confirmation.status === "declined") {
          const structured = {
            logged: false,
            activity: null,
            warnings: [DECLINED_WARNING],
          };
          warnOnSchemaDrift(name, LogActivityOutputSchema, structured);
          return {
            reply: {
              content: [
                {
                  type: "text" as const,
                  text: `The run was not logged: ${DECLINED_WARNING} Do not send it again unless the athlete asks.`,
                },
              ],
              structuredContent: structured,
            },
          };
        }
        if (confirmation.status === "unavailable" && unknown.length > 0) {
          return {
            reply: refuse(
              `${unknownWarnings.join(" ")} This client cannot ask the athlete to confirm that, and this server cannot delete an activity. If it is a different run, the athlete can add it in intervals.icu.`,
            ),
          };
        }

        try {
          const { id } = await createManualActivity(apiKey, entry);
          return { id, unknownWarnings };
        } catch (postError) {
          if (isDefiniteWriteRejection(postError)) throw postError;
          const detail =
            postError instanceof Error ? postError.message : String(postError);
          noteToolFailure(postError);
          return {
            reply: {
              content: [
                {
                  type: "text" as const,
                  text: `❌ The run may already have been logged (${detail}). Check with list-activities for ${input.date}. It can take a minute to show, so if it is not there, check again after a minute. Do not send it again blindly, because a second one can be a duplicate.`,
                },
              ],
              isError: true,
            },
          };
        }
      });
      if (sent.reply !== undefined) return sent.reply;
      const { unknownWarnings } = sent;
      createdId = sent.id;

      const after = await getActivity(apiKey, createdId, { skipCache: true });
      const activity = toOutput(
        after,
        await resolveActivityGearName(apiKey, after),
      );
      const warnings = [
        ...diffManualActivity(entry, after),
        ...unknownWarnings,
        ...(activity.training_load === null
          ? [
              "intervals.icu computed no training load for this run, so weekly load, fitness and fatigue count it as 0.",
            ]
          : []),
        DUPLICATE_WARNING,
      ];
      const structured = { logged: true, activity, warnings };
      warnOnSchemaDrift(name, LogActivityOutputSchema, structured);

      const facts = [
        after.distance == null ? "no distance" : kmText(after.distance),
        after.moving_time == null
          ? "no moving time"
          : formatDuration(after.moving_time),
        ...(activity.rpe !== null ? [`RPE ${activity.rpe}`] : []),
        ...(activity.feel !== null ? [`feel ${activity.feel}`] : []),
        activity.training_load === null
          ? "no training load"
          : `training load ${activity.training_load}`,
      ];
      return {
        content: [
          {
            type: "text" as const,
            text: `Logged "${activityDisplayName(after)}" [${after.id}], ${after.type ?? "unknown type"}, ${localLabel(after.start_date_local)}: ${facts.join(", ")}. ${gearText(activity.gear_id, activity.gear_name)} Warning: ${warnings.join(" ")}`,
          },
        ],
        structuredContent: structured,
      };
    } catch (error) {
      if (createdId !== undefined) {
        const detail = error instanceof Error ? error.message : String(error);
        noteToolFailure(error);
        return {
          content: [
            {
              type: "text" as const,
              text: `❌ The run was sent and intervals.icu answered with activity ${createdId}, but reading it back failed: ${detail}. Check it with get-activity; do not send the run again, because a second one can be a duplicate.`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `log the run on ${input.date}`,
              notFound:
                "intervals.icu did not find the athlete, so nothing was logged.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
