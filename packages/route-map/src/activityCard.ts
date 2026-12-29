import {
  activityTypeName,
  formatKm,
  formatShortDate,
  formatTime,
  speedDisplay,
} from "@intervals-mcp/data";
import { type Stat } from "@intervals-mcp/ui";
import { type RouteMapData } from "./types";

/** "Run · 10 Jul 2026"; the type alone from a feed with no summary. */
export function activitySubtitle({
  activityType,
  summary,
}: RouteMapData): string {
  return [
    activityType && activityTypeName(activityType),
    summary?.date && formatShortDate(summary.date, "full"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A preformatted reading as a stat: the unit goes after the number. */
export function stat(label: string, text: string): Stat {
  const [value, unit] = text.split(" ");
  return { label, value: value!, unit };
}

/** The climb, when it is known. */
export function climbStat(metres: number | null): Stat[] {
  return metres === null ? [] : [stat("Climb", `${Math.round(metres)} m`)];
}

/** How far, how long, how fast, how hilly. A number that is missing has no stat. */
export function activityStats(data: RouteMapData): Stat[] {
  const { movingTimeS, averageSpeedMps } = data.summary ?? {};
  const speed = speedDisplay(data.activityType);
  const stats: Stat[] = [];
  if (data.distance > 0) stats.push(stat("Distance", formatKm(data.distance)));
  if (movingTimeS) stats.push(stat("Moving time", formatTime(movingTimeS)));
  // A session with no distance has a speed of 0, which says nothing.
  if (averageSpeedMps && speed.fromMps(averageSpeedMps) !== null)
    stats.push(
      stat(
        `Avg ${speed.label.toLowerCase()}`,
        speed.formatMps(averageSpeedMps),
      ),
    );
  return [...stats, ...climbStat(data.elevationGain)];
}
