/** What the corridor tools share: which corridors a run covered, and what list-corridors and manage-corridors report for one. */
import { corridorPasses, coveringRuns, followsMost } from "../corridors";
import { haversineMeters, type LatLng, type RouteTrack } from "../mapAnchors";
import { routeOsmStats } from "../osmIndex";
import { versionTrack } from "../routeBuilder";
import { trackLength } from "../routeGeometry";
import {
  latestVersion,
  type StoredRoute,
  versionSegments,
} from "../routeStore";

/** The corridors a track runs from end to end. */
export function coveredCorridors(
  corridors: StoredRoute[],
  track: RouteTrack,
): StoredRoute[] {
  return corridors.filter(
    (c) => corridorPasses(track, versionTrack(c, latestVersion(c))).length > 0,
  );
}

export function corridorEntry(
  route: StoredRoute,
  followers: Parameters<typeof coveringRuns>[1] | null,
  near: LatLng | null,
) {
  const track = versionTrack(route, latestVersion(route));
  const stats = routeOsmStats(track);
  const segments = versionSegments(route, latestVersion(route));
  const only = segments.length === 1 ? segments[0]!.source : null;
  const from_run =
    only?.type === "activity"
      ? {
          activity_id: only.activity_id,
          from_km: only.from_km,
          to_km: only.to_km,
        }
      : null;
  return {
    route_id: route.route_id,
    name: route.name,
    length_m: Math.round(trackLength(track)),
    path_share: stats ? Math.round(stats.path_share * 100) / 100 : null,
    one_way: route.one_way ?? false,
    from_run,
    runs: followers ? coveringRuns(track, followers).length : null,
    distance_m: near
      ? Math.round(
          Math.min(...track.coordinates.map((p) => haversineMeters(p, near))),
        )
      : null,
    created_at: route.created_at,
  };
}

export type CorridorEntry = ReturnType<typeof corridorEntry>;

const km = (m: number) => (m / 1000).toFixed(1);

/** One text line for a saved corridor. */
export function corridorLine(c: CorridorEntry): string {
  const parts = [`${km(c.length_m)} km`];
  if (c.path_share !== null)
    parts.push(`${Math.round(c.path_share * 100)}% paths`);
  if (c.runs !== null)
    parts.push(
      `${c.runs} run${c.runs === 1 ? "" : "s"} ${followsMost(c.runs)} of it`,
    );
  if (c.distance_m !== null) parts.push(`${km(c.distance_m)} km away`);
  if (c.one_way) parts.push("one-way");
  if (c.from_run)
    parts.push(
      `from run ${c.from_run.activity_id} km ${c.from_run.from_km.toFixed(2)}-${c.from_run.to_km.toFixed(2)}`,
    );
  return `${c.name} (${c.route_id}): ${parts.join(", ")}`;
}
