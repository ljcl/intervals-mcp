import {
  CardHeader,
  CardStack,
  EmptyState,
  type ModelContextApp,
  Pill,
  PillGroup,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { activityStats, activitySubtitle } from "./activityCard";
import { CardTop } from "./CardTop";
import { MapKey } from "./MapKey";
import { MapPanel } from "./MapPanel";
import { DIMS } from "./mapFrame";
import { type RouteMapData } from "./types";
import { useMapCamera } from "./useMapCamera";
import { useMapNarration } from "./useMapNarration";
import { useProjectedRoute, useRouteDrawing } from "./useRouteDrawing";

export interface MapCardProps {
  data: RouteMapData;
  mode: "mobile" | "desktop";
  app?: ModelContextApp;
  viewToolRegistry: ViewToolRegistry | null;
  basemapEnabled: boolean;
}

/** One activity: which run, how it went, and its line coloured by a metric. */
export function ActivityMap({
  data,
  mode,
  app,
  viewToolRegistry,
  basemapEnabled,
}: MapCardProps) {
  const isMobile = mode === "mobile";
  const projected = useProjectedRoute(data.coordinates, isMobile);
  const drawing = useRouteDrawing(data);
  const { series, active } = drawing;
  const camera = useMapCamera({
    name: data.name,
    distanceKm: data.distance / 1000,
    coordinates: data.coordinates,
    distance: data.streams?.distance,
    projected,
    dims: DIMS[mode],
    basemapEnabled,
    viewToolRegistry,
  });
  const description = useMapNarration({ app, data, drawing, camera });

  return (
    <CardStack>
      <CardHeader
        title={data.name}
        subtitle={activitySubtitle(data) || undefined}
      />
      <CardTop stats={activityStats(data)}>
        {projected && series.length > 1 && (
          <PillGroup label="Colour track by">
            {series.map((s) => (
              <Pill
                key={s.key}
                active={s.key === active?.key}
                onClick={() => drawing.setMetricKey(s.key)}
              >
                {isMobile ? s.shortLabel : s.label}
              </Pill>
            ))}
          </PillGroup>
        )}
      </CardTop>
      {projected ? (
        <>
          <MapPanel
            data={data}
            isMobile={isMobile}
            projected={projected}
            camera={camera}
            drawing={drawing}
            description={description}
            mapKey={data.id}
          />
          <MapKey data={data} drawing={drawing} touch={isMobile} ramp />
        </>
      ) : (
        <EmptyState>
          This activity has no GPS track, so there is no map to show.
        </EmptyState>
      )}
    </CardStack>
  );
}
