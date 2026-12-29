import { dominantBucket } from "@intervals-mcp/data";
import { formatShare } from "@intervals-mcp/ui";
import { zoneSetPhrase } from "./normalize";
import { type ZoneSet } from "./types";

/**
 * The accessible name of the zone list: what it holds, and where most of the
 * time went. The rows then read every range, time and share.
 */
export function buildZoneListLabel(set: ZoneSet, activityName: string): string {
  const top = dominantBucket(set);
  return `Time in ${zoneSetPhrase(set)} for ${activityName}. Most in Z${top.zone}, ${formatShare(top.pct)}.`;
}
