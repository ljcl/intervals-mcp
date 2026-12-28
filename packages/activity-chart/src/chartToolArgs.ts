import {
  type IdToolArgs,
  parseIdToolArgs,
  toolArgRecord,
} from "@intervals-mcp/ui";
import { CHART_VIEWS, type ChartView } from "./types";

export interface ChartToolArgs extends IdToolArgs {
  /** The view the model asked to open on. */
  view: ChartView;
}

/** The chart's arguments; an unknown `view` opens on the streams, as the
 * server's enum fix-up lets another letter case through. */
export function parseChartToolArgs(raw: unknown): ChartToolArgs | null {
  const args = parseIdToolArgs(raw);
  if (!args) return null;
  const asked = String(toolArgRecord(raw).view ?? "").toLowerCase();
  return {
    ...args,
    view: CHART_VIEWS.find((view) => view === asked) ?? "streams",
  };
}
