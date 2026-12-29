import { useMemo, useState } from "react";
import { buildSplitMarkers, buildWaypointMarkers } from "./annotations";
import { DIMS, type LayerKey } from "./mapFrame";
import {
  buildColorRuns,
  buildMetricSeries,
  type ColorRun,
  type MetricKey,
} from "./metrics";
import { projectRoute } from "./normalize";
import { buildStretchMarkers, routeKmMarkers } from "./routeLayers";
import { type RouteMapData } from "./types";

export type RouteDrawing = ReturnType<typeof useRouteDrawing>;

/** What a card draws of one route: its metrics, its marks and their toggles. */
export function useRouteDrawing(
  data: RouteMapData,
  /** Colours in place of the metric's, e.g. a stored route's sections. */
  runs?: ColorRun[],
) {
  const series = useMemo(() => buildMetricSeries(data), [data]);
  const [metricKey, setMetricKey] = useState<MetricKey | null>(null);
  // The first series also when a refresh comes without the chosen stream.
  const active = series.find((s) => s.key === metricKey) ?? series[0] ?? null;
  const pointCount = data.coordinates.length;
  const colorRuns = useMemo(
    () => runs ?? (active ? buildColorRuns(active, pointCount) : []),
    [runs, active, pointCount],
  );

  const splitMarkers = useMemo(
    () => (data.route ? routeKmMarkers(data.route) : buildSplitMarkers(data)),
    [data],
  );
  const waypointMarkers = useMemo(() => buildWaypointMarkers(data), [data]);
  const stretches = useMemo(() => buildStretchMarkers(data), [data]);

  const [hidden, setHidden] = useState<Record<LayerKey, boolean>>({
    splits: false,
    waypoints: false,
  });
  return {
    series,
    active,
    setMetricKey,
    colorRuns,
    splitMarkers,
    waypointMarkers,
    stretches,
    visible: { splits: !hidden.splits, waypoints: !hidden.waypoints },
    toggle: (key: LayerKey) =>
      setHidden((before) => ({ ...before, [key]: !before[key] })),
  };
}

/** The route in the grid's frame, which `also` shares with it. */
export function useProjectedRoute(
  coordinates: RouteMapData["coordinates"],
  isMobile: boolean,
  also?: RouteMapData["coordinates"],
) {
  return useMemo(
    () =>
      projectRoute(coordinates, isMobile ? DIMS.mobile : DIMS.desktop, also),
    [coordinates, isMobile, also],
  );
}
