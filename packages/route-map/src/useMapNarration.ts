import { type ModelContextApp, useModelContextSync } from "@intervals-mcp/ui";
import { useMemo } from "react";
import { buildRouteMapA11yDescription } from "./a11yDescription";
import { buildRouteMapContextSummary } from "./contextSummary";
import { compareText, routeWarnings, type SectionRun } from "./routeLayers";
import { type RouteMapData, type SuggestionPosition } from "./types";
import { type MapCamera } from "./useMapCamera";
import { type RouteDrawing } from "./useRouteDrawing";

/**
 * The map in words: for a screen reader (returned), and for the model, which
 * is told when the view changes. Both use the camera's own phrase, so they
 * cannot describe different views.
 */
export function useMapNarration({
  app,
  data,
  drawing,
  camera,
  sections = [],
  suggestion = null,
  note = null,
}: {
  app: ModelContextApp | undefined;
  data: RouteMapData;
  drawing: RouteDrawing;
  camera: MapCamera;
  sections?: SectionRun[];
  suggestion?: SuggestionPosition | null;
  note?: string | null;
}): string {
  const route = data.route ?? null;
  const metric = drawing.active?.label ?? null;
  const { splitMarkers, waypointMarkers, visible } = drawing;
  const { partialView } = camera;
  const distanceKm = data.distance / 1000;

  useModelContextSync(
    app,
    () =>
      buildRouteMapContextSummary({
        name: data.name,
        activityType: data.activityType,
        distanceKm,
        elevationGain: data.elevationGain,
        hasGeometry: data.coordinates.length > 0,
        colorMetric: metric,
        visible: partialView,
        route: route
          ? {
              routeId: route.route_id,
              version: route.version,
              latestVersion: route.latest_version,
              sectionCount: route.segments.length,
              compare: compareText(route),
            }
          : null,
        note,
        suggestion,
      }),
    [data, suggestion, note, metric, partialView],
  );

  return useMemo(
    () =>
      buildRouteMapA11yDescription({
        name: data.name,
        activityType: data.activityType,
        distanceKm,
        elevationGain: data.elevationGain,
        coordinates: data.coordinates,
        altitude: data.streams?.altitude,
        colorMetric: route || suggestion ? null : metric,
        // Counts reflect the layers actually drawn: a toggled-off layer
        // narrates as absent.
        splitCount: visible.splits ? splitMarkers.length : 0,
        splitKind: route
          ? "km"
          : data.annotations?.laps?.length
            ? "laps"
            : "splits",
        waypointCount: visible.waypoints ? waypointMarkers.length : 0,
        route: route
          ? {
              version: route.version,
              latestVersion: route.latest_version,
              sections,
              viaCount: route.vias.length,
              compare: compareText(route),
              warningCount: routeWarnings(data).length,
            }
          : undefined,
        suggestion,
      }),
    [
      data,
      distanceKm,
      route,
      sections,
      suggestion,
      metric,
      splitMarkers,
      waypointMarkers,
      visible.splits,
      visible.waypoints,
    ],
  );
}
