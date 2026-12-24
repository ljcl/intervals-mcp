/**
 * The server's MCP `instructions`, served in `server/discover` (#38). A host
 * gives them to the model at the start of every chat, so each chat starts
 * oriented without the athlete uploading anything.
 *
 * The skills in apps/server/skills/ are the long form (docs/Intervals_MCP_Server.md
 * is generated from them). This is the short form: which
 * tool to call first, how to route fitness questions, and the rules that give
 * wrong answers or unsafe writes when a model does not know them. Keep it
 * under 1,800 characters with the longest time zone name (32 characters);
 * `server.integration.test.ts` checks the cap and that every tool it names
 * exists.
 */
export function serverInstructions(timeZone: string): string {
  return [
    "Intervals Extra reads one athlete's intervals.icu data. Its writes are update-activity, update-wellness and update-gear.",
    "",
    'Get activity ids from list-activities (e.g. "i189807578"), or pass id "latest" for the newest run. Pass ids as quoted strings, never numbers, which lose digits.',
    "",
    "Today: get-daily-brief for whether to go hard, get-run-conditions for when to run (forecast), get-planned-workouts for the plan.",
    "",
    "One run: get-running-summary first, then get-split-analysis for pacing, get-hill-analysis for climbs, get-interval-analysis for a workout, get-aerobic-analysis for steady-run decoupling. Two runs: compare-activities. On a saved corridor: get-corridor-efforts. Other sports: get-activity.",
    "",
    "Fitness: get-fitness-trend for form and tapers; get-training-load for weekly volume and spikes; get-running-recap for a month or year; get-athlete-stats for other totals; get-wellness for HRV, resting HR and sleep; search-wellness-comments for its comments; get-best-efforts and get-race-prediction for race times; get-athlete-zones for zones.",
    "",
    "Where to run: suggest-run-route (as a map: view-route-suggestions). Build or change: stitch-route, amend-route. All runs mapped: view-run-heatmap.",
    "",
    "A view-* tool opens a chart and returns its numbers: no second call.",
    "",
    "get-fitness-trend and get-training-load default to whole-body load from every sport; runOnly: true is run load only. Never mix them, and say which each number is.",
    "",
    `Units: km (m where the field name says so), pace as m:ss per km, HR in bpm. Dates are YYYY-MM-DD. Today and default ranges use the time zone ${timeZone}.`,
    "",
    'Before a write, show the athlete the exact change and wait for a yes. To add a note, use descriptionMode or commentsMode "append". If a write may already have applied, re-read before retrying.',
  ].join("\n");
}
