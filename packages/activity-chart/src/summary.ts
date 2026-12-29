import {
  activityTypeName,
  formatKm,
  formatShortDate,
  formatTime,
} from "@intervals-mcp/data";
import { type Stat } from "@intervals-mcp/ui";
import { type ActivityMeta } from "./types";

/** "Run · 10 Jul 2026"; the type alone from a feed with no summary. */
export function cardSubtitle({ activityType, summary }: ActivityMeta): string {
  return [
    activityTypeName(activityType),
    summary?.date && formatShortDate(summary.date, "full"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How far, how long, how fast. A number that is missing has no stat. */
export function summaryStats({
  summary,
  speed,
  isSwimming,
}: ActivityMeta): Stat[] {
  if (!summary) return [];
  const { distanceM, movingTimeS, averageSpeedMps, averageHr } = summary;
  const stats: Stat[] = [];
  const add = (label: string, text: string) => {
    const [value, unit] = text.split(" ");
    stats.push({ label, value: value!, unit });
  };
  if (distanceM)
    add(
      "Distance",
      isSwimming ? `${Math.round(distanceM)} m` : formatKm(distanceM),
    );
  if (movingTimeS) add("Moving time", formatTime(movingTimeS));
  // A session with no distance has a speed of 0, which says nothing.
  if (averageSpeedMps && speed.fromMps(averageSpeedMps) !== null)
    add(`Avg ${speed.label.toLowerCase()}`, speed.formatMps(averageSpeedMps));
  if (averageHr) add("Avg HR", `${Math.round(averageHr)} bpm`);
  return stats;
}
