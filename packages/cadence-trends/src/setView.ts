import { VIEW_LABELS } from "./contextSummary";
import { listNames, overlayRunLabel } from "./normalize";
import {
  type OverlayRunStatus,
  type OverlayXMode,
  type RunSummary,
  type ViewId,
} from "./types";

/** Names that `set-view` had before two views became one, still accepted. */
const VIEW_ALIASES = {
  scatter: "pace",
  zones: "pace",
  overlay: "compare",
} as const satisfies Record<string, ViewId>;

export type ViewName = ViewId | keyof typeof VIEW_ALIASES;

const viewOf = (name: ViewName): ViewId =>
  name in VIEW_ALIASES
    ? VIEW_ALIASES[name as keyof typeof VIEW_ALIASES]
    : (name as ViewId);

/** `set-view` arguments after the registry has dropped the nulls. */
export interface SetViewArgs {
  view?: ViewName;
  runIds?: string[];
  xAxis?: OverlayXMode;
}

export interface SetViewOk {
  kind: "ok";
  view: ViewId;
  /** The new selection, duplicates removed, in the order given. */
  runIds?: string[];
  xAxis?: OverlayXMode;
}

export type SetViewResult = SetViewOk | { kind: "error"; text: string };

/**
 * Settle a `set-view` call against the chart's runs, before anything on
 * screen changes. The comparison is where a selection or an axis shows, so
 * either one without a view moves there; an empty `runIds` only clears the
 * selection.
 */
export function resolveSetView(
  args: SetViewArgs,
  runs: ReadonlyArray<Pick<RunSummary, "id" | "averageCadence">>,
  currentView: ViewId,
): SetViewResult {
  if (
    args.view === undefined &&
    args.runIds === undefined &&
    args.xAxis === undefined
  ) {
    return { kind: "error", text: "Pass view, runIds or xAxis." };
  }

  if (runs.length === 0) {
    return {
      kind: "error",
      text: "The chart has no runs with cadence in its window, so it has no view to show. Nothing was changed.",
    };
  }

  let runIds: string[] | undefined;
  if (args.runIds) {
    const byKey = new Map(runs.map((run) => [idKey(run.id), run]));
    const chosen = new Map<string, string>();
    const unknown = new Map<string, string>();
    const noCadence = new Map<string, string>();
    for (const id of args.runIds) {
      const key = idKey(id);
      const run = byKey.get(key);
      // The comparison plots a cadence stream, so a run without cadence cannot
      // be in it even though the chart has it.
      if (!run) setOnce(unknown, key, id);
      else if (run.averageCadence > 0) setOnce(chosen, key, run.id);
      else setOnce(noCadence, key, run.id);
    }
    if (unknown.size > 0 || noCadence.size > 0) {
      return {
        kind: "error",
        text: badIdsText([...unknown.values()], [...noCadence.values()]),
      };
    }
    runIds = [...chosen.values()];
  }

  const view = args.view
    ? viewOf(args.view)
    : runIds?.length || args.xAxis !== undefined
      ? "compare"
      : currentView;
  return { kind: "ok", view, runIds, xAxis: args.xAxis };
}

/**
 * An id's identity whichever way it is spelled: the server accepts an
 * activity id with or without its `i` prefix (`intervalsActivityIdInput`), so
 * "189807578" and "i189807578" name the same run here too.
 */
function idKey(id: string): string {
  return /^i?(\d+)$/.exec(id)?.[1] ?? id;
}

/** Keeps the first spelling of each id, so a list names every run once. */
function setOnce(map: Map<string, string>, key: string, value: string) {
  if (!map.has(key)) map.set(key, value);
}

/** Why a selection was refused, telling ids the chart lacks from runs it
 * cannot compare, and where the right ids come from. */
function badIdsText(unknown: string[], noCadence: string[]): string {
  const parts: string[] = [];
  if (unknown.length > 0) {
    parts.push(
      `Not runs in this chart: ${unknown.join(", ")}. Run ids come from list-activities (for example "i189807578") and must fall within the chart's window.`,
    );
  }
  if (noCadence.length > 0) {
    parts.push(
      `No recorded cadence, so nothing to compare: ${noCadence.join(", ")}.`,
    );
  }
  parts.push("Nothing was changed.");
  return parts.join(" ");
}

/** What each status a run is not drawn in says about it, in reply order. */
const NOT_DRAWN: ReadonlyArray<
  [Exclude<OverlayRunStatus, "drawn">, (one: boolean) => string]
> = [
  ["loading", (one) => `${one ? "is" : "are"} still loading`],
  ["noStreams", (one) => `${one ? "has" : "have"} no recorded streams`],
  ["failed", () => "failed to load"],
  ["hidden", (one) => `${one ? "is" : "are"} hidden in the legend`],
];

/**
 * One line telling the model what the view now shows. What the call left
 * alone is read from `current`, so the line describes the comparison as it will
 * be, not only the part that changed. Runs are named the way the
 * legend names them: dated only where a name is shared.
 *
 * The comparison is claimed as showing only the runs `runStatus` says are drawn,
 * the same rule `set-scope` follows: a run still loading, with no streams,
 * that failed or that the legend hides is named as such instead. The reply
 * goes out before a newly selected run's fetch starts, so it says "still
 * loading" for it; the context summary follows as it arrives.
 */
export function describeSetView(
  result: SetViewOk,
  runs: ReadonlyArray<Pick<RunSummary, "id" | "name" | "date">>,
  current: {
    selectedRunIds: Iterable<string>;
    xAxis: OverlayXMode;
    /** Each selected run's place in the comparison once the call applies. */
    runStatus: (id: string) => OverlayRunStatus;
  },
): string {
  const byId = new Map(runs.map((run) => [run.id, run]));
  const selected = [...(result.runIds ?? current.selectedRunIds)].flatMap(
    (id) => {
      const run = byId.get(id);
      return run ? [run] : [];
    },
  );
  const names = listNames(
    selected.map((run) => overlayRunLabel(run, selected)),
  );

  if (result.view === "compare") {
    const axis = result.xAxis ?? current.xAxis;
    if (selected.length === 0) {
      return `Showing the comparison by ${axis}, with no runs selected.`;
    }
    const label = (run: (typeof selected)[number]) =>
      overlayRunLabel(run, selected);
    const withStatus = (status: OverlayRunStatus) =>
      selected.filter((run) => current.runStatus(run.id) === status);
    const drawn = withStatus("drawn");
    const parts = [
      drawn.length > 0
        ? `Showing the comparison of ${listNames(drawn.map(label))} by ${axis}.`
        : `Showing the comparison by ${axis}, with no run drawn.`,
    ];
    for (const [status, says] of NOT_DRAWN) {
      const these = withStatus(status);
      if (these.length > 0) {
        parts.push(
          `${listNames(these.map(label))} ${says(these.length === 1)}.`,
        );
      }
    }
    return parts.join(" ");
  }

  const parts = [`Showing ${VIEW_LABELS[result.view]}.`];
  if (result.runIds) {
    parts.push(
      selected.length > 0
        ? `Selected ${names} for the comparison.`
        : "Cleared the comparison selection.",
    );
  }
  if (result.xAxis) {
    parts.push(`The comparison x-axis is now ${result.xAxis}.`);
  }
  return parts.join(" ");
}
