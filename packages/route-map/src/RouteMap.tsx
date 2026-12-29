import { type ModelContextApp, type ViewToolRegistry } from "@intervals-mcp/ui";
import { ActivityMap } from "./ActivityMap";
import { StoredRouteMap } from "./StoredRouteMap";
import { type RouteMapData } from "./types";
import { type RouteAmend } from "./useRouteAmend";

export interface RouteMapProps {
  data: RouteMapData;
  mode?: "mobile" | "desktop";
  app?: ModelContextApp;
  /** Where `set-viewport`'s implementation is installed. */
  viewToolRegistry?: ViewToolRegistry | null;
  /** Set false to force the offline grid view (stories and tests). */
  basemapEnabled?: boolean;
  /** A stored route's edit wiring (`useRouteAmend`). The controls show only
   * with it and when the shown version is the latest. */
  routeEdit?: RouteAmend | null;
  /** A line the model context starts with, e.g. the edit just applied. */
  contextNote?: string | null;
}

/** What `view-route-map` shows: an activity, or a stored route. */
export function RouteMap({
  data,
  mode = "desktop",
  app,
  viewToolRegistry = null,
  basemapEnabled = true,
  routeEdit = null,
  contextNote = null,
}: RouteMapProps) {
  const card = { mode, app, viewToolRegistry, basemapEnabled };
  return data.route ? (
    <StoredRouteMap
      {...card}
      data={data}
      route={data.route}
      routeEdit={routeEdit}
      contextNote={contextNote}
    />
  ) : (
    <ActivityMap {...card} data={data} />
  );
}
