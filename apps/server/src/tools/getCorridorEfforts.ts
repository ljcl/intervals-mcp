import { z } from "zod";
import { getTimeZone } from "../config";
import {
  corridorHistory,
  type DirectionEfforts,
  type Effort,
  MIN_RANKED_M,
  MIN_TREND_EFFORTS,
  mixesGapModels,
} from "../corridorEfforts";
import { coveringRuns, followsMost } from "../corridors";
import { formatDuration, formatSigned } from "../formatters";
import { getActivity } from "../intervalsClient";
import { type RouteTrack } from "../mapAnchors";
import { placeNear } from "../osmIndex";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { findCorridor, versionTrack } from "../routeBuilder";
import { trackLength } from "../routeGeometry";
import { lineFollowers } from "../routeScore";
import {
  CorridorNotFoundError,
  isRouteId,
  latestVersion,
  listCorridors,
  readRoute,
  type StoredRoute,
} from "../routeStore";
import {
  HISTORY_DAYS,
  historyNote,
  historyScope,
  type LoadedRuns,
  loadRunStarts,
  loadTimedRun,
  MAX_HISTORY_RUNS,
  type RunStart,
} from "../startClusters";
import { todayLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { coveredCorridors } from "./_corridors";
import { intervalsActivityIdInput } from "./_ids";
import {
  fitListToBudget,
  RESPONSE_BUDGET_CHARS,
  responseSize,
} from "./_responseBudget";
import { routeErrorResult } from "./_storedRoutes";
import { CorridorEffortsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-corridor-efforts";

const description = `
Times every run over a saved corridor, like a private segment: "was that my
fastest on the river path?", "am I getting quicker on the bay run?", "how
did Sunday's run compare on my usual stretches?". Each effort has its date,
elapsed and moving time, pace, GAP, heart rate, efficiency, temperature,
rank and the change from the effort before it; each direction has its best,
its latest and a trend.

Give corridor for its whole history, or id for the corridors that one run
covered, each with that run's rank among all the efforts.

For the same whole route run again, use compare-activities with sameRoute.
For the fastest 1 km or 5 km anywhere, use get-best-efforts. list-corridors
lists the corridors; manage-corridors saves one.

Notes:
- An effort covers the corridor from end to end and stays within 30 m of its
  line. A run that laps it, or goes there and back, has several. partial_runs
  counts the runs that follow most of it but miss an end or leave the line
  on the way: not timed.
- Ranked by elapsed time, stops included, and each direction on its own: the
  two are never compared. The trend compares moving time, from ${MIN_TREND_EFFORTS} ranked
  efforts up.
- Efforts within the time it takes to run 15 m are level, not faster or
  slower: GPS cannot separate them. Say so rather than naming a winner.
- No rank on a corridor under ${MIN_RANKED_M} m, or for a pass that starts or stops
  more than 10 m inside it.
- history says how far back it looked: every outdoor GPS run when the server
  keeps a track history, else at most ${MAX_HISTORY_RUNS} of the last ${HISTORY_DAYS} days. Only then
  is "best" the best ever.
- The times mix easy and hard runs, so read a change with its heart rate.
`;

const inputSchema = z
  .object({
    corridor: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe("A saved corridor's name or its route_id (starts with c)"),
    id: intervalsActivityIdInput(
      "A run: times it on every saved corridor it covered",
    ).optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.corridor === undefined) === (data.id === undefined))
      ctx.addIssue({
        code: "custom",
        path: ["corridor"],
        message:
          "Send exactly one of corridor (a name or route_id) and id (an activity).",
      });
  });

type CorridorEffortsInput = z.infer<typeof inputSchema>;
type Structured = z.infer<typeof CorridorEffortsOutputSchema>;

/** Efforts of a corridor's history listed per direction; total counts them all. */
const MAX_EFFORTS = 20;
/** Corridors left out that the warning names. */
const MAX_NAMED = 10;

const DIRECTION_TEXT = { stored: "As saved", reverse: "The other way" };

async function corridorFor(text: string): Promise<StoredRoute> {
  if (!text.startsWith("c") || !isRouteId(text)) return findCorridor(text);
  const route = await readRoute(text);
  if (route?.kind !== "corridor") throw new CorridorNotFoundError(text);
  return route;
}

/** The run asked about, and the history with it in: one older than the history reaches is read on its own. */
async function withRun(
  apiKey: string,
  id: string,
  runs: RunStart[],
): Promise<{ id: string; run: RunStart | null; runs: RunStart[] }> {
  const known = runs.find((r) => r.id === id);
  if (known) return { id, run: known, runs };
  const activity = await getActivity(apiKey, id);
  const listed = runs.find((r) => r.id === activity.id);
  if (listed) return { id: activity.id, run: listed, runs };
  const run = await loadTimedRun(apiKey, activity);
  if (!run) return { id: activity.id, run, runs };
  const at = runs.findIndex((r) => r.date < run.date);
  return {
    id: activity.id,
    run,
    runs: runs.toSpliced(at < 0 ? runs.length : at, 0, run),
  };
}

function directionPlaces(line: RouteTrack, d: DirectionEfforts) {
  const start = placeNear(line.coordinates[0]!);
  const end = placeNear(line.coordinates.at(-1)!);
  return d.direction === "stored"
    ? { from_place: start, to_place: end }
    : { from_place: end, to_place: start };
}

/** How far back the answer looked, always said: "best" means nothing without it. */
function reachText(loaded: LoadedRuns): string {
  const { scope, from } = historyScope(loaded);
  const n = loaded.runs.length;
  const runs = `${n} outdoor GPS run${n === 1 ? "" : "s"}`;
  if (n === 0) return "History: no outdoor GPS run to look at.";
  // Read, but with a newer run still missing: whole back to nowhere yet.
  if (from === null) return `History: ${runs}, not complete yet.`;
  return scope === "all"
    ? `History: ${runs}, complete back to ${from}.`
    : `History: only the ${runs} back to ${from} (at most ${MAX_HISTORY_RUNS} in ${HISTORY_DAYS} days), so older efforts are not counted.`;
}

function effortLine(e: Effort, ranked: number): string {
  const parts = [
    e.moving_s < e.elapsed_s
      ? `${formatDuration(e.elapsed_s)} (${formatDuration(e.moving_s)} moving)`
      : formatDuration(e.elapsed_s),
    e.pace_min_per_km && `${e.pace_min_per_km} /km`,
    e.gap_min_per_km &&
      `GAP ${e.gap_min_per_km} /km${e.gap_model === "minetti" ? " (Minetti)" : ""}`,
    e.average_hr !== null && `HR ${e.average_hr}`,
    e.efficiency !== null &&
      `efficiency ${e.efficiency}${e.efficiency_basis === "pace" ? " (pace)" : ""}`,
    e.temperature_c !== null && `${e.temperature_c} °C`,
    e.unranked
      ? `not ranked: ${e.unranked}`
      : `rank ${e.rank} of ${ranked}${e.level_with ? `, level with ${e.level_with} other${e.level_with === 1 ? "" : "s"}` : ""}`,
    e.previous &&
      `${formatSigned(e.previous.change_s)} s on ${e.previous.date} (${e.previous.verdict})`,
  ].filter(Boolean);
  return `${e.date} ${e.name} [${e.activity_id}] km ${e.from_km.toFixed(2)}-${e.to_km.toFixed(2)}: ${parts.join(", ")}`;
}

type CorridorOut = Structured["corridors"][number];

function corridorLines(c: CorridorOut, ofRun: boolean): string[] {
  const lines = [`${c.name} (${c.route_id}), ${c.length_m} m:`];
  if (!c.ranks)
    lines.push(
      `  Under ${MIN_RANKED_M} m, so GPS error is too large a share of the time to rank efforts.`,
    );
  if (c.directions.length === 0)
    lines.push(
      "  No run in the history follows it all the way from end to end.",
    );
  if (c.partial_runs)
    lines.push(
      `  ${c.partial_runs} ${c.directions.length > 0 ? "more " : ""}run${c.partial_runs === 1 ? "" : "s"} ${followsMost(c.partial_runs)} of this line but ${c.partial_runs === 1 ? "misses an end or leaves the line on the way, so it is" : "miss an end or leave the line on the way, so they are"} not timed.`,
    );
  for (const d of c.directions) {
    const places =
      d.from_place && d.to_place ? ` (${d.from_place} to ${d.to_place})` : "";
    lines.push(
      `  ${DIRECTION_TEXT[d.direction]}${places}: ${d.total} effort${d.total === 1 ? "" : "s"}, ${d.ranked} ranked`,
    );
    if (d.best) lines.push(`    Best: ${effortLine(d.best, d.ranked)}`);
    if (d.latest && !ofRun)
      lines.push(`    Latest: ${effortLine(d.latest, d.ranked)}`);
    if (d.trend)
      lines.push(
        `    Trend, stops left out: median ${formatDuration(d.trend.recent_median_moving_s)} over the newest ${d.trend.recent_efforts}, ${formatDuration(d.trend.earlier_median_moving_s)} over the ${d.trend.earlier_efforts} before: ${d.trend.verdict} (with stops ${formatDuration(d.trend.recent_median_s)} and ${formatDuration(d.trend.earlier_median_s)})`,
      );
    lines.push(ofRun ? "    This run:" : "    Efforts, newest first:");
    for (const e of d.efforts) lines.push(`      ${effortLine(e, d.ranked)}`);
    const cut = (d.this_run ?? d.total) - d.efforts.length;
    if (cut > 0)
      lines.push(
        ofRun
          ? `      ${cut} earlier in this run not listed`
          : `      ${cut} older not listed`,
      );
  }
  return lines;
}

export const getCorridorEffortsTool = {
  name,
  title: "Corridor efforts",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: CorridorEffortsOutputSchema,
  execute: async (
    args: CorridorEffortsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      // A wrong name is refused before the history is read.
      const asked =
        args.corridor === undefined
          ? await listCorridors()
          : [await corridorFor(args.corridor)];
      const loaded = await loadRunStarts(
        apiKey,
        todayLocal(getTimeZone()),
        progress,
        "all",
      );
      const warnings: string[] = [];
      let { runs } = loaded;
      let run: RunStart | null = null;
      let activityId: string | null = null;
      if (args.id !== undefined) {
        const found = await withRun(apiKey, args.id, runs);
        activityId = found.id;
        run = found.run;
        if (!run)
          warnings.push(
            `${activityId} is not an outdoor run with a GPS track, so it has no corridor to time.`,
          );
        else if (!runs.includes(run))
          warnings.push(
            `${activityId} (${run.date}) is not in the history that was searched, so its ranks are only against those runs.`,
          );
        ({ runs } = found);
      }

      const timed =
        args.id === undefined
          ? asked
          : run
            ? coveredCorridors(asked, run.track)
            : [];
      const covered: CorridorOut[] = [];
      for (const route of timed) {
        const line = versionTrack(route, latestVersion(route));
        progress(`Timing runs on ${route.name}`);
        let directions = await corridorHistory(runs, line);
        let partial_runs: number | null = null;
        if (args.id === undefined) {
          const timedIds = new Set(
            directions.flatMap((d) => d.efforts.map((e) => e.activity_id)),
          );
          partial_runs = coveringRuns(
            line,
            lineFollowers(runs.map((r) => r.track)),
          ).filter((i) => !timedIds.has(runs[i]!.id)).length;
        }
        if (run) {
          const { id } = run;
          directions = directions
            .map((d) => ({
              ...d,
              efforts: d.efforts.filter((e) => e.activity_id === id),
            }))
            .filter((d) => d.efforts.length > 0);
        }
        if (mixesGapModels(directions.flatMap((d) => d.efforts)))
          warnings.push(
            `On ${route.name}, GAP comes from two models (gap_model): intervals.icu's own, and Minetti where that is missing or follows another elevation than the run was read on. Compare time, pace and heart rate across them, not GAP or efficiency.`,
          );
        covered.push({
          route_id: route.route_id,
          name: route.name,
          length_m: Math.round(trackLength(line)),
          ranks: trackLength(line) >= MIN_RANKED_M,
          partial_runs,
          directions: directions.map((d) => ({
            ...d,
            this_run: run ? d.efforts.length : null,
            ...directionPlaces(line, d),
          })),
        });
      }

      if (loaded.skipped > 0)
        warnings.push(
          `${loaded.skipped} recent run${loaded.skipped === 1 ? "" : "s"} had no GPS track and ${loaded.skipped === 1 ? "was" : "were"} left out.`,
        );
      const note = historyNote(loaded.history);
      if (note) warnings.push(note);

      const build = (n: number, listed: number) => {
        const corridors = covered.slice(0, listed).map((c) => ({
          ...c,
          directions: c.directions.map((d) => ({
            ...d,
            efforts: d.efforts.slice(0, n),
          })),
        }));
        const out = covered.slice(listed).map((c) => c.name);
        const named = out.slice(0, MAX_NAMED).join(", ");
        const notes =
          out.length === 0
            ? warnings
            : [
                ...warnings,
                `${out.length} more corridor${out.length === 1 ? "" : "s"} that this run covered did not fit: ${named}${out.length > MAX_NAMED ? " and others" : ""}. Ask for one with corridor.`,
              ];
        const structured: Structured = {
          activity_id: activityId,
          count: corridors.length,
          corridors,
          history: historyScope(loaded),
          warnings: notes,
        };
        const lines = corridors.flatMap((c) =>
          corridorLines(c, activityId !== null),
        );
        if (run && corridors.length === 0)
          lines.push(
            asked.length === 0
              ? "No saved corridors; manage-corridors add saves one."
              : `${activityId} followed none of the ${asked.length} saved corridors all the way from end to end.`,
          );
        lines.push(reachText(loaded));
        for (const w of notes) lines.push(`Warning: ${w}`);
        return { text: lines.join("\n"), structured };
      };
      // One run's laps are all listed when they fit; a history is cut at MAX_EFFORTS.
      const most = run
        ? Math.max(
            1,
            ...covered.flatMap((c) =>
              c.directions.map((d) => d.efforts.length),
            ),
          )
        : MAX_EFFORTS;
      let fitted = fitListToBudget(most, (n) => build(n, covered.length));
      if (responseSize(fitted.text, fitted.structured) > RESPONSE_BUDGET_CHARS)
        fitted = fitListToBudget(covered.length, (n) => build(1, n));
      const { text, structured } = fitted;
      warnOnSchemaDrift(name, CorridorEffortsOutputSchema, structured);
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return routeErrorResult(
        error,
        "time runs on a corridor",
        `Activity ${args.id} was not found.`,
      );
    }
  },
};
