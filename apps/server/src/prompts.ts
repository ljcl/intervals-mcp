/**
 * MCP prompts: slash-invokable guided workflows built from this server's
 * own tools. Each one names the tool chain for a common runner question, so
 * the model does not plan it from scratch.
 *
 * Prompts are data; the ListPrompts/GetPrompt/Complete handlers in server.ts
 * serve from this table. Prompts are not in `tool-surface.lock.json`, so
 * changing one re-prompts nobody. New argument names follow the naming
 * scheme in docs/architecture.md (camelCase, `id` for one activity).
 */

import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { matchEnum } from "./argAliases";
import { getTimeZone } from "./config";
import { MAX_TAPER_DAYS, taperTargetDateError } from "./fitnessTrend";
import { RACE_DISTANCES } from "./racePrediction";
import {
  addDays,
  daysBetween,
  isValidCalendarDate,
  startOfMonth,
  todayLocal,
} from "./utils/localDate";

export interface PromptArgumentDefinition {
  name: string;
  description: string;
  required: boolean;
}

interface PromptContext {
  /** Today in the configured time zone (YYYY-MM-DD). */
  today: string;
}

interface PromptDefinition {
  name: string;
  /** Display name for hosts that show one in the prompt picker. */
  title: string;
  description: string;
  arguments: PromptArgumentDefinition[];
  /** Static `completion/complete` suggestions, keyed by argument name. */
  completions?: Record<string, readonly string[]>;
  /**
   * Builds the user-message text from the (string) arguments. Throws
   * {@link invalidParams} on an argument it cannot use.
   */
  build: (args: Record<string, string>, ctx: PromptContext) => string;
}

/** Invalid Params (-32602): the caller's argument was wrong, not the server. */
function invalidParams(message: string): ProtocolError {
  return new ProtocolError(ProtocolErrorCode.InvalidParams, message);
}

/** The step that finds the activity: the given id, else the newest run. */
function targetStep(id: string | undefined): string {
  return id ? `Use activity ${id}.` : 'Use id "latest" (my most recent run).';
}

const MAX_REVIEW_WEEKS = 52;

function reviewWeeks(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 4;
  const weeks = Number(raw);
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > MAX_REVIEW_WEEKS) {
    throw invalidParams(
      `weeks must be a whole number from 1 to ${MAX_REVIEW_WEEKS}; got "${raw}".`,
    );
  }
  return weeks;
}

/** The furthest day ahead that get-run-conditions can have a forecast for. */
const MAX_BRIEFING_DAYS = 13;

function briefingDate(raw: string | undefined, today: string): string {
  if (!raw) return today;
  if (
    !isValidCalendarDate(raw) ||
    raw < today ||
    daysBetween(today, raw) > MAX_BRIEFING_DAYS
  ) {
    throw invalidParams(
      `date must be YYYY-MM-DD, from today to ${MAX_BRIEFING_DAYS} days ahead; got "${raw}".`,
    );
  }
  return raw;
}

const RACE_DISTANCE_NAMES = Object.keys(RACE_DISTANCES);

function raceDistance(raw: string | undefined): string | null {
  if (raw === undefined || raw === "") return null;
  const matched = matchEnum(raw, RACE_DISTANCE_NAMES);
  if (typeof matched === "string" && RACE_DISTANCE_NAMES.includes(matched))
    return matched;
  throw invalidParams(
    `distance "${raw}" is not one of: ${RACE_DISTANCE_NAMES.join(", ")}.`,
  );
}

/** get-running-recap's arguments for "month", "year", YYYY-MM or YYYY. */
function recapArgs(raw: string | undefined, today: string): string {
  if (!raw || raw === "year" || raw === today.slice(0, 4)) return "period=year";
  if (raw === "month" || raw === today.slice(0, 7)) return "period=month";
  const isYear = /^\d{4}$/.test(raw);
  const oldest = isYear ? `${raw}-01-01` : `${raw}-01`;
  if (!isValidCalendarDate(oldest) || oldest > today) {
    throw invalidParams(
      `period must be month, year, a past month (YYYY-MM) or a past year (YYYY); got "${raw}".`,
    );
  }
  const newest = isYear
    ? `${raw}-12-31`
    : addDays(startOfMonth(addDays(oldest, 31)), -1);
  return `oldest=${oldest} and newest=${newest}`;
}

/** get-fitness-trend's own targetTsb bounds and default. */
function targetTsb(raw: string | undefined): number {
  if (raw === undefined || raw === "") return 10;
  const tsb = Number(raw);
  if (!Number.isFinite(tsb) || tsb < -40 || tsb > 40) {
    throw invalidParams(
      `targetTsb must be a number from -40 to 40; got "${raw}".`,
    );
  }
  return tsb;
}

const PROMPTS: PromptDefinition[] = [
  {
    name: "weekly-review",
    title: "Weekly training review",
    description:
      "Review recent training: load trend, planned against done, key workouts and cadence patterns, ending with focus points that fit next week's sessions.",
    arguments: [
      {
        name: "weeks",
        description: `How many weeks to review, 1 to ${MAX_REVIEW_WEEKS} (default: 4)`,
        required: false,
      },
    ],
    completions: { weeks: ["4", "6", "8", "12", "26", "52"] },
    build: (args, { today }) => {
      const weeks = reviewWeeks(args.weeks);
      const days = weeks * 7;
      const oldest = addDays(today, -(days - 1));
      // get-planned-workouts reads at most 42 days, the next 7 included.
      const planFrom = addDays(today, -(Math.min(weeks, 4) * 7 - 1));
      return [
        `Give me a training review of my last ${weeks} weeks (${oldest} to ${today}).`,
        "",
        "Work through it in this order:",
        `1. Call get-training-load with days=${days} for volume, trend, any volume-spike warnings (a sharp rise on the recent average, not an injury measure), the easy/moderate/hard split, and each week's long run (id included).`,
        `2. Call list-activities with oldest=${oldest}, newest=${today} and limit=200 to identify the hardest efforts (entries name interval reps). The long runs are already in step 1.`,
        "3. For the 1-2 standout runs (the longest long run, the hardest effort), call get-running-summary (and compare-activities if two are directly comparable).",
        `4. Call list-gear with usageDays=${days} for which shoes did the work. If its notes give something to check, or runs have no gear, ask me; do not call it an error.`,
        `5. Call get-planned-workouts with oldest=${planFrom} and newest=${addDays(today, 7)}: what was planned and what was done${weeks > 4 ? " in the last 4 weeks" : ""}, and the sessions of the next 7 days. Call a session with no paired run "not done", never missed or failed: it can have been moved. The calendar can stop before the plan does, so name its last planned day and do not call later days rest.`,
        `6. Render view-cadence-trends with days=${days} so I can explore cadence patterns interactively.`,
        "",
        "Finish with: what went well, what to watch, and 2-3 concrete focus points for next week that fit the sessions on the calendar. If you would change a session, say so as a suggestion: I change it in the app that writes the plan. Keep it grounded in the numbers you fetched.",
      ].join("\n");
    },
  },
  {
    name: "workout-briefing",
    title: "Workout briefing",
    description:
      "Brief me before a run: the planned session and its targets, how recovered I am, one caution and one cue.",
    arguments: [
      {
        name: "date",
        description: `Day to brief, YYYY-MM-DD, from today to ${MAX_BRIEFING_DAYS} days ahead (default: today)`,
        required: false,
      },
    ],
    build: (args, { today }) => {
      const date = briefingDate(args.date, today);
      const isToday = date === today;
      return [
        isToday
          ? `Brief me before I head out. Today is ${today}.`
          : `Brief me for my run on ${date}. Today is ${today}.`,
        "",
        "Steps:",
        ...(isToday
          ? [
              "1. Call get-daily-brief: today's session with its steps, recovery, form, the last 3 days and the best time to run. It has these numbers, so call no other tool for them.",
            ]
          : [
              `1. Call get-planned-workouts with oldest=${date} and newest=${date} for the session and its steps, get-daily-brief for my recovery and form as they are today, and get-run-conditions with date=${date} for the weather.`,
            ]),
        `2. Only when the session has reps: call list-activities with type="runs", oldest=${addDays(today, -56)} and limit=100 to find the last session with the same reps, and get-interval-analysis on it for the paces I ran. If there is none, say nothing about it.`,
        "",
        "Rules:",
        "- With no session planned that day, say so. Do not invent one, and ask whether it is a race day, because races on the calendar are not read.",
        "- When a target is only in the step text or the description, quote it. Do not work out a pace.",
        "- If last night has not synced, say so. Do not give an older day's values as last night's.",
        "- With no forecast, leave the weather out. Do not guess it.",
        "- Suggest a change to the session if the facts call for one, but never edit the plan: I change it in the app that writes it. Suggest a route only if I ask.",
        "",
        "Finish in at most five short sentences: the session, its targets, how I come into it, one caution, and one cue to run by.",
      ].join("\n");
    },
  },
  {
    name: "after-run-check-in",
    title: "After-run check-in",
    description:
      "Log how a run felt: effort (RPE), feel, soreness or a niggle, read back in one sentence and written on one yes.",
    arguments: [
      {
        name: "said",
        description:
          'How it felt, in your own words ("7 out of 10, felt strong, legs a bit sore")',
        required: false,
      },
    ],
    build: (args, { today }) =>
      [
        args.said
          ? `Log how my run felt. I said: "${args.said}". Today is ${today}.`
          : `Log how my run felt. Today is ${today}. Ask me how hard it was from 1 to 10, how I felt, and whether anything is sore, in one question.`,
        "",
        "Steps:",
        `1. Find the run. If I named one ("yesterday's long run"), find it with list-activities (type="runs", with oldest and newest, or nameContains). Otherwise take the newest run (type="runs", limit=1), and only if it is from today. If it is not, today's run has not synced: say so, write no effort or feel, and log only the wellness scores.`,
        `2. The day to log is the run's date, or ${today} when today's run has not synced. Call get-wellness with date set to that day for the scores and comments it has now. With a run, also call get-activity with its id for its RPE and feel now.`,
        "3. Turn my words into values: rpe 1 to 10 (10 is the hardest), feel 1 to 5 (1 is the strongest, 5 the weakest), and the wellness scores 1 to 4 (1 is the best state). Leave out what I did not mention. Ask at most one question, and only when a word fits two values.",
        "4. Read the whole change back in one sentence: the run's name and day, every value, and any value or score that it replaces. Then wait for one yes.",
        '5. On that yes, make both writes: update-activity with rpe and feel, and update-wellness with date set to the same day, the scores, and a niggle as comments with commentsMode: "append". Skip a write that has nothing in it.',
        "",
        "Finish with one sentence that says what was logged. If one write failed or could not be confirmed, say which one landed, and read the data again before you send anything twice. If I mention pain, tell me to get it checked and name no diagnosis.",
      ].join("\n"),
  },
  {
    name: "annotate-last-run",
    title: "Annotate my last run",
    description:
      "Analyse the most recent run and append a short coaching note to its activity description (confirms before writing).",
    arguments: [
      {
        name: "id",
        description: "Activity to annotate (default: find the most recent run)",
        required: false,
      },
    ],
    build: (args) =>
      [
        "Annotate my latest run with a short coaching note.",
        "",
        // `activity_id` was this argument's name before the naming scheme.
        targetStep(args.id || args.activity_id),
        "",
        "Steps:",
        "1. Call get-running-summary for the activity (pace, HR zones, cadence, laps, and the planned workout when there is one).",
        "2. Draft a 2-3 sentence coaching note: what the session shows against its plan, one thing to keep, one thing to adjust. With no planned workout, do not guess what the run was meant to be.",
        "3. Show me the draft and ask before writing anything.",
        '4. On my confirmation, call update-activity with descriptionMode: "append" to add it below the existing description, not overwrite it, using the activity id from get-running-summary (update-activity does not accept "latest").',
      ].join("\n"),
  },
  {
    name: "race-readiness",
    title: "Race readiness",
    description:
      "Check readiness for an upcoming race: form on race day and the taper that gets there, predicted time, recent recovery and load.",
    arguments: [
      {
        name: "raceDate",
        description: `Race date, YYYY-MM-DD, after today and at most ${MAX_TAPER_DAYS} days ahead`,
        required: true,
      },
      {
        name: "distance",
        description: `Race distance: ${RACE_DISTANCE_NAMES.join(", ")}`,
        required: false,
      },
      {
        name: "targetTsb",
        description:
          "Form (TSB) to arrive at on race day (default 10; 5 to 15 is the usual race window)",
        required: false,
      },
    ],
    completions: {
      distance: RACE_DISTANCE_NAMES,
      targetTsb: ["5", "10", "15"],
    },
    build: (args, { today }) => {
      const raceDate = args.raceDate ?? "";
      const dateError = taperTargetDateError(raceDate, today);
      if (dateError)
        throw invalidParams(dateError.replace("targetDate", "raceDate"));
      const distance = raceDistance(args.distance);
      const tsb = targetTsb(args.targetTsb);
      const daysOut = daysBetween(today, raceDate);
      const race = distance ? `${raceDate} (${distance})` : raceDate;
      return [
        `Am I ready for my race on ${race}, ${daysOut} days away? Today is ${today}.`,
        "",
        "Work through it in this order:",
        `1. Call get-fitness-trend with targetDate=${raceDate}, targetTsb=${tsb}, calendarPlan=true and projectDays=${Math.min(daysOut, 60)}: current form, the taper plan that lands on it, whether rest alone can reach it, and where form lands if the planned workouts on the intervals.icu calendar are followed. If a warning says that those workouts stop before race day, the later days are assumed rest. If you can read the rest of my plan, call it again with plannedLoads for those days, race day included, and say which loads are your estimate. If not, give form on the last planned day, name that day, and do not present later form as where the plan leads.`,
        distance
          ? `2. Call get-race-prediction with raceDistance="${distance}" for the predicted time and km splits. If I named the course and it is a stored route or a past run of mine, pass its id as course: the splits then follow the hills, and the result gives their cost in seconds. The prediction itself does not know the course.`
          : "2. Call get-race-prediction with no raceDistance, for predicted times across distances.",
        `3. Call get-wellness with oldest=${addDays(today, -6)}, newest=${today} for sleep, HRV, resting HR and soreness over the last 7 days.`,
        "4. Call get-training-load with days=28 for recent volume and any volume-spike warnings (a sharp rise on the recent average, not an injury measure).",
        "",
        "Finish with a verdict (ready, nearly, or not yet) and the numbers behind it, then the 2-3 things to do between now and race day. The taper plan gives load, not sessions; label any session suggestions as yours.",
      ].join("\n");
    },
  },
  {
    name: "run-debrief",
    title: "Run debrief",
    description:
      "Debrief one run: the summary, the one analysis that fits the session, and how recovered you were going into it.",
    arguments: [
      {
        name: "id",
        description: "Activity to debrief (default: find the most recent run)",
        required: false,
      },
    ],
    build: (args) =>
      [
        "Debrief my run.",
        "",
        targetStep(args.id),
        "",
        "Steps:",
        "1. Call get-running-summary for the activity: pace, HR zones, cadence, laps, running dynamics and the planned workout.",
        "2. Pick the one analysis that fits the run, and call only that one:",
        "   - structured reps in the plan, laps or description: get-interval-analysis with findSimilar: true, for each planned step against its lap and for earlier sessions of the same reps",
        "   - a steady run on a mostly flat course: get-split-analysis",
        "   - a lot of climbing for the distance: get-hill-analysis",
        "   - a long easy run: get-aerobic-analysis, for decoupling",
        "3. Call get-wellness with date set to the run's date, for how I came into it (sleep, HRV, resting HR, soreness). For a long run or a late fade, set oldest to the day before and newest to the run's date instead, and give the food and fluid logged on each day. A low total can be an incomplete log: say so, and do not judge what I ate.",
        "",
        "Finish with: what the run shows, how it compares with the planned workout (for an easy run: did the pace and HR zones stay as easy as planned?), and one thing to carry into the next run. If no planned workout is linked, or it could not be read, say which and do not guess the intent. Keep it grounded in the numbers you fetched.",
        "",
        "If I or the name of the run say that it was a race, offer to mark it as one in intervals.icu with update-activity (race: true); a run that is marked already stays as it is. Do not mark it before I say yes.",
      ].join("\n"),
  },
  {
    name: "recap",
    title: "Running recap",
    description:
      "Recap a month or a year of running: totals against the period before, the biggest month, streaks, standout runs, races and best times.",
    arguments: [
      {
        name: "period",
        description:
          "month or year (so far), a past month (YYYY-MM) or a past year (YYYY). Default: year",
        required: false,
      },
    ],
    completions: { period: ["month", "year"] },
    build: (args, { today }) =>
      [
        `Recap my running. Today is ${today}.`,
        "",
        "Steps:",
        `1. Call get-running-recap with ${recapArgs(args.period, today)}: totals, the change on the period before, month rows, streaks, standout runs, races and best times.`,
        "2. Pick at most 2 runs that stand out (a race, the longest run, an all-time best) and call get-running-summary for each.",
        "",
        "Finish with: the period in two or three sentences, what changed on the period before, the highlights with their dates, and one thing to build on. If the period is not finished, say so, and compare only the same number of days. If load_missing is above 0, say that the load is too low. Keep it grounded in the numbers you fetched.",
      ].join("\n"),
  },
  {
    name: "injury-check",
    title: "Injury risk check",
    description:
      "Check for signs of overdoing it: load spikes, recovery trend, form flags and shoe mileage, ending with what to change this week.",
    arguments: [],
    build: (_args, { today }) =>
      [
        "Am I overdoing it? Check my injury risk from the data.",
        "",
        "Work through it in this order:",
        "1. Call get-training-load with days=56 for the weekly load trend and its volume-spike warnings (a sharp rise on the recent average, not an injury measure).",
        `2. Call get-wellness with oldest=${addDays(today, -27)}, newest=${today} for the HRV and resting-HR trend, soreness, fatigue and sleep.`,
        "3. Call get-fitness-trend with days=42 for form (TSB) and its flags.",
        "4. Call list-gear with usageDays=56 for shoe use. Flag a pair whose own reminder is near or past due (percent_used, km_left). For a pair with no reminder, give its km and km a week; do not call it worn out from distance alone.",
        "5. If I name a sore spot, or a recent comment does, call search-wellness-comments with that word as query and episodes=true, for the training before each earlier episode. Say how many episodes and logged days it rests on, and claim no cause.",
        "",
        "Finish with a risk read (low, moderate or high) and the specific numbers behind it, then what to change this week. This is training-load guidance, not a diagnosis: if I mention pain, tell me to get it checked.",
      ].join("\n"),
  },
];

/** ListPrompts payload: name, title, description and arguments of each. */
export function listPrompts() {
  return PROMPTS.map(({ name, title, description, arguments: args }) => ({
    name,
    title,
    description,
    arguments: args,
  }));
}

/**
 * GetPrompt payload. An unknown name, a missing required argument, or an
 * argument the prompt cannot use throws Invalid Params (-32602), the code
 * `resources/read` uses for an unknown uri. A plain `Error` reaches the
 * client as a generic Internal Error (-32603), which reads as a server
 * fault. `prompts` and `today` are injectable for tests.
 */
export function getPrompt(
  name: string,
  args: Record<string, string> = {},
  prompts: readonly PromptDefinition[] = PROMPTS,
  today: string = todayLocal(getTimeZone()),
): {
  description: string;
  messages: Array<{ role: "user"; content: { type: "text"; text: string } }>;
} {
  const prompt = prompts.find((p) => p.name === name);
  if (!prompt) throw invalidParams(`Unknown prompt: ${name}`);
  for (const arg of prompt.arguments) {
    if (arg.required && !args[arg.name]) {
      throw invalidParams(
        `Missing required argument "${arg.name}" for prompt ${name}`,
      );
    }
  }
  return {
    description: prompt.description,
    messages: [
      {
        role: "user",
        content: { type: "text", text: prompt.build(args, { today }) },
      },
    ],
  };
}

/**
 * `completion/complete` values for one prompt argument: its static
 * suggestions that start with what was typed, case-insensitively. Empty for
 * an argument with none. Activity ids get no suggestions: a completion is a
 * bare value with no label, so a list of digit ids helps nobody, and each
 * keystroke would cost an intervals.icu request.
 */
export function completePromptArgument(
  promptName: string,
  argumentName: string,
  value: string,
): string[] {
  const options =
    PROMPTS.find((p) => p.name === promptName)?.completions?.[argumentName] ??
    [];
  const typed = value.toLowerCase();
  return options.filter((option) => option.toLowerCase().startsWith(typed));
}
