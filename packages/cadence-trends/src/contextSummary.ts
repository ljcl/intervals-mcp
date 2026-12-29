import { windowLabel } from "@intervals-mcp/data";
import { overlayRunLabel } from "./normalize";
import {
  type CadenceTrendData,
  type OverlayRunStatus,
  type OverlayXMode,
  type RunSummary,
  type ViewId,
} from "./types";

export const VIEW_LABELS: Record<ViewId, string> = {
  trend: "cadence over time",
  pace: "cadence by pace",
  compare: "run comparison",
};

/** How the summary heads the selected runs the comparison does not draw. */
const NOT_DRAWN_HEADINGS: ReadonlyArray<
  [Exclude<OverlayRunStatus, "drawn">, string]
> = [
  ["loading", "Still loading"],
  ["noStreams", "No recorded streams"],
  ["failed", "Failed to load"],
  ["hidden", "Hidden in the legend"],
];

export interface CadenceContextInput {
  /** The window the chart covers, in days. */
  days: number;
  activeView: ViewId;
  selectedRuns: RunSummary[];
  /** The two halves of the window (`halvesText`), which the card leads with. */
  halves?: string | null;
  /** The comparison's x-axis; reported only while it is showing. */
  overlayAxis?: OverlayXMode;
  /** Each selected run's place in the comparison, read only while that
   * shows; a run missing from it counts as loading, as the view does. */
  overlayStatus?: ReadonlyMap<string, OverlayRunStatus>;
  /** Run-type activities in the window with no recorded cadence, left out
   * of the chart entirely; mentioned so the model knows the average isn't
   * silently missing them. */
  excludedNoCadence?: number;
  /** Runs under 1 km, left out of the chart like the cadence-less ones. */
  excludedShort?: number;
  /** Runs with cadence but no recorded speed, excluded from pace-based
   * views only. */
  noPaceCount?: number;
  /** Whose pace zones the by-pace view uses; absent from an older feed. */
  paceZoneSource?: CadenceTrendData["paceZoneSource"];
}

const PACE_ZONE_TEXT = {
  athlete: "Pace zones: the athlete's Run sport settings.",
  default: "Pace zones: fixed (the Run sport settings have no threshold pace).",
  unavailable: "Pace zones: fixed (the Run sport settings could not be read).",
} as const;

export function buildCadenceContextSummary(
  input: CadenceContextInput,
): string | null {
  const {
    days,
    activeView,
    selectedRuns,
    halves,
    overlayAxis,
    overlayStatus,
    excludedNoCadence,
    excludedShort,
    noPaceCount,
    paceZoneSource,
  } = input;
  if (!days) return null;

  const parts = [
    `Cadence trends, last ${windowLabel(days)}.`,
    `View: ${VIEW_LABELS[activeView] ?? activeView}.`,
  ];
  if (halves) parts.push(halves);
  if (activeView === "compare" && overlayAxis) {
    parts.push(`X-axis: ${overlayAxis}.`);
  }
  const withCadence = (runs: RunSummary[]) =>
    runs
      .map(
        (r) =>
          `${overlayRunLabel(r, selectedRuns)} (${Math.round(r.averageCadence)} spm)`,
      )
      .join(", ");
  if (selectedRuns.length && activeView === "compare") {
    // Only a drawn run is compared on screen; the rest are named by why not.
    const statusOf = (r: RunSummary) => overlayStatus?.get(r.id) ?? "loading";
    const drawn = selectedRuns.filter((r) => statusOf(r) === "drawn");
    parts.push(
      drawn.length > 0
        ? `Comparing: ${withCadence(drawn)}.`
        : "No run is drawn.",
    );
    for (const [status, heading] of NOT_DRAWN_HEADINGS) {
      const these = selectedRuns.filter((r) => statusOf(r) === status);
      if (these.length > 0) {
        parts.push(
          `${heading}: ${these.map((r) => overlayRunLabel(r, selectedRuns)).join(", ")}.`,
        );
      }
    }
  } else if (selectedRuns.length) {
    parts.push(`Comparing: ${withCadence(selectedRuns)}.`);
  } else {
    parts.push("No runs selected for comparison.");
  }
  if (excludedNoCadence) {
    parts.push(
      `${excludedNoCadence} run${excludedNoCadence === 1 ? "" : "s"} with no recorded cadence excluded.`,
    );
  }
  if (excludedShort) {
    parts.push(
      `${excludedShort} run${excludedShort === 1 ? "" : "s"} under 1 km excluded.`,
    );
  }
  if (activeView === "pace" && paceZoneSource) {
    parts.push(PACE_ZONE_TEXT[paceZoneSource]);
  }
  if (noPaceCount) {
    parts.push(
      `${noPaceCount} run${noPaceCount === 1 ? "" : "s"} with no recorded pace excluded from pace-based views.`,
    );
  }
  return parts.join(" ");
}
