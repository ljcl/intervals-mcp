/**
 * Reads the course of a race for `get-race-prediction` (#617): a stored
 * route's latest version, or the recorded distance and altitude of a past
 * run. The numbers are `raceCourse.ts`'s.
 */
import { resolveElevation } from "./elevationSource";
import { activityDisplayName } from "./formatters";
import { hasRealSample } from "./hillAnalysis";
import { getActivity } from "./intervalsClient";
import {
  IntervalsStreamsUnavailableError,
  loadIntervalsStreams,
} from "./intervalsStreams";
import {
  buildRaceCourse,
  type RaceCourse,
  routeElevationSource,
} from "./raceCourse";
import {
  layoutSegments,
  loadRouteVersion,
  RouteBuildError,
} from "./routeBuilder";
import { isRouteId, versionSegments } from "./routeStore";

export interface LoadedRaceCourse {
  type: "activity" | "route";
  id: string;
  version: number | null;
  name: string;
  elevationSource: string | null;
  /** Why the elevation source is not the corrected one; null for a route. */
  elevationNote: string | null;
  course: RaceCourse;
}

export async function loadRaceCourse(
  apiKey: string,
  id: string,
): Promise<LoadedRaceCourse> {
  if (isRouteId(id)) {
    const { route, version } = await loadRouteVersion(id);
    const segments = versionSegments(route, version);
    const { spans } = layoutSegments(segments);
    return {
      type: "route",
      id: route.route_id,
      version: version.version,
      name: route.name,
      elevationSource: routeElevationSource(segments),
      elevationNote: null,
      course: buildRaceCourse(
        segments.map(({ track }, i) => ({
          distance: track.distance,
          altitude: track.altitude,
          joinM: spans[i]!.start_m - (spans[i - 1]?.end_m ?? 0),
        })),
      ),
    };
  }

  const activity = await getActivity(apiKey, id);
  const noTrack = (what: string) =>
    new RouteBuildError(
      `Activity ${id} has no ${what}, so it cannot be the course.`,
    );
  try {
    const streams = await loadIntervalsStreams(apiKey, id, [
      "distance",
      "altitude",
      "fixed_altitude",
    ]);
    if (!hasRealSample(streams.distance)) throw noTrack("distance stream");
    const elevation = resolveElevation(activity, streams);
    return {
      type: "activity",
      id,
      version: null,
      name: activityDisplayName(activity),
      elevationSource: elevation.source,
      elevationNote: elevation.note,
      course: buildRaceCourse([
        { distance: streams.distance!, altitude: elevation.altitude },
      ]),
    };
  } catch (error) {
    if (error instanceof IntervalsStreamsUnavailableError)
      throw noTrack("recorded streams");
    if (error instanceof RangeError) throw noTrack("recorded distance");
    throw error;
  }
}
