/**
 * The heart rate drift of a block's long runs, for `get-training-load`'s
 * `longRunDrift` (#599): `streamAerobicAnalysis` on the gap basis for every
 * run, never intervals.icu's own value, so the rows compare with each other
 * and match `get-aerobic-analysis` with basis "gap".
 */
import { AerobicAnalysisError, MIN_MOVING_SECONDS } from "../aerobicAnalysis";
import { elevationSourcePhrase } from "../elevationSource";
import { round } from "../formatters";
import {
  getSportSettings,
  type IntervalsActivity,
  type IntervalsSportSettings,
} from "../intervalsClient";
import { IntervalsStreamsUnavailableError } from "../intervalsStreams";
import {
  type LongRunRow,
  longRunHalves,
  longRunsToRead,
} from "../longRunProgress";
import { type ReportProgress } from "../progress";
import {
  type StreamAerobicResult,
  streamAerobicAnalysis,
} from "./getAerobicAnalysis";

/** Most long runs one call reads streams for. */
export const MAX_DRIFT_RUNS = 12;

/** The note of a run over that limit. One warning explains it for all of them. */
export const DRIFT_NOT_READ = `not read: over ${MAX_DRIFT_RUNS} runs`;

export interface LongRunDrift {
  /** Decoupling, %, one decimal; null with `note` saying why. */
  pct: number | null;
  note: string | null;
}

export interface LongRunDrifts {
  byId: Map<string, LongRunDrift>;
  /**
   * Runs left unread for the limit, and compared runs whose grade comes from
   * more than one model or elevation source.
   */
  warnings: string[];
}

const none = (note: string): LongRunDrift => ({ pct: null, note });

function driftOf({ analysis, basis }: StreamAerobicResult): LongRunDrift {
  // Raw pace would count hills as drift in this row only.
  if (basis !== "gap")
    return none("no elevation data, so no grade-adjusted drift");
  if (analysis.movingSeconds < MIN_MOVING_SECONDS)
    return none(
      `under ${MIN_MOVING_SECONDS / 60} minutes of moving time without the warm-up and cool-down`,
    );
  return { pct: round(analysis.decouplingPct, 1), note: null };
}

/**
 * Reads at most {@link MAX_DRIFT_RUNS} runs' streams (`longRunsToRead`). A
 * run with no streams, or streams that cannot be analysed, has a null drift
 * and the reason. Any other failure propagates, as the stream loader's
 * contract requires. The reads start together: the client spaces them.
 */
export async function loadLongRunDrift(
  apiKey: string,
  rows: LongRunRow<IntervalsActivity>[],
  progress: ReportProgress,
): Promise<LongRunDrifts> {
  const byId = new Map<string, LongRunDrift>(
    rows.map((row) => [
      row.id,
      none(
        row.repSession
          ? "rep session: the pace changes by design"
          : DRIFT_NOT_READ,
      ),
    ]),
  );
  const toRead = longRunsToRead(rows, MAX_DRIFT_RUNS);
  if (toRead.length === 0) return { byId, warnings: [] };

  // Optional, as in get-aerobic-analysis: only the warm-up default needs it.
  const settings = new Map<string, Promise<IntervalsSportSettings | null>>();
  const settingsFor = (type: string) => {
    const known = settings.get(type);
    if (known) return known;
    const read = getSportSettings(apiKey, type).catch(() => null);
    settings.set(type, read);
    return read;
  };

  const results = new Map<string, StreamAerobicResult>();
  let done = 0;
  progress(`Reading streams of ${toRead.length} long runs…`, {
    important: true,
  });
  await Promise.all(
    toRead.map(async (row) => {
      try {
        const result = await streamAerobicAnalysis(
          apiKey,
          row.id,
          row.activity,
          await settingsFor(row.activity.type ?? "Run"),
          { basis: "gap" },
        );
        const drift = driftOf(result);
        byId.set(row.id, drift);
        if (drift.pct !== null) results.set(row.id, result);
      } catch (error) {
        if (error instanceof IntervalsStreamsUnavailableError)
          byId.set(row.id, none("the activity has no streams"));
        else if (error instanceof AerobicAnalysisError)
          byId.set(row.id, none(error.message));
        else throw error;
      }
      done += 1;
      progress(`Read streams of long run ${done} of ${toRead.length}`);
    }),
  );
  const candidates = rows.filter((row) => !row.repSession).length;
  const halves = longRunHalves(rows);
  const warnings = [
    mixedBasisWarning(
      halves
        ? [...halves.earlier, ...halves.later].flatMap(
            (row) => results.get(row.id) ?? [],
          )
        : [],
    ),
  ];
  if (candidates > toRead.length)
    warnings.push(
      `Drift is computed for ${toRead.length} of ${candidates} long runs, the most one call reads: those to compare first, spread over the block.`,
    );
  return { byId, warnings: warnings.filter((w) => w !== null) };
}

function mixedBasisWarning(results: StreamAerobicResult[]): string | null {
  const models = new Set(results.flatMap((r) => r.gapModel ?? []));
  const sources = new Set(results.flatMap((r) => r.elevationSource ?? []));
  const mixed = [
    models.size > 1 ? "two grade-adjusted pace models" : null,
    sources.size > 1
      ? [...sources].sort().reverse().map(elevationSourcePhrase).join(" and ")
      : null,
  ].filter((part) => part !== null);
  return mixed.length > 0
    ? `The earlier and later long runs' drift is not fully like for like: those runs use ${mixed.join(", and ")}, which can move it by some points.`
    : null;
}
