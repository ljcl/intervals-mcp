import {
  CardHeader,
  CardStack,
  EmptyState,
  Note,
  PillButton,
  Swatch,
} from "@intervals-mcp/ui";
import { useMemo } from "react";
import { type MapCardProps } from "./ActivityMap";
import { climbStat, stat } from "./activityCard";
import { CardTop } from "./CardTop";
import { MapKey } from "./MapKey";
import { MapPanel } from "./MapPanel";
import { DIMS } from "./mapFrame";
import { EditStatus, RouteEditPanel } from "./RouteEditPanel";
import { RouteSections } from "./RouteSections";
import {
  buildSectionRuns,
  compareText,
  routeWarnings,
  sectionColorRuns,
  versionText,
} from "./routeLayers";
import styles from "./StoredRouteMap.module.css";
import { type RouteMapRoute } from "./types";
import { useMapCamera } from "./useMapCamera";
import { useMapNarration } from "./useMapNarration";
import { type RouteAmend } from "./useRouteAmend";
import { useProjectedRoute, useRouteDrawing } from "./useRouteDrawing";
import { useRouteEditor, viaName } from "./useRouteEditor";

/**
 * One version of a stored route: its line by section, what the compared
 * version changed, and the editor, which opens on request.
 */
export function StoredRouteMap({
  data,
  route,
  mode,
  app,
  viewToolRegistry,
  basemapEnabled,
  routeEdit,
  contextNote,
}: MapCardProps & {
  route: RouteMapRoute;
  routeEdit: RouteAmend | null;
  contextNote: string | null;
}) {
  const isMobile = mode === "mobile";
  const { compare } = route;
  const projected = useProjectedRoute(
    data.coordinates,
    isMobile,
    compare?.coordinates,
  );
  const sections = useMemo(
    () => buildSectionRuns(route, data.coordinates.length),
    [route, data.coordinates.length],
  );
  const runs = useMemo(() => sectionColorRuns(sections), [sections]);
  const drawing = useRouteDrawing(data, runs);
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
  const description = useMapNarration({
    app,
    data,
    drawing,
    camera,
    sections,
    note: contextNote,
  });
  const editor = useRouteEditor(data, route, routeEdit);
  const overlay = useMemo(
    () => ({
      compare: compare?.coordinates ?? null,
      changed:
        compare?.change.changed && compare.endIndex > compare.startIndex
          ? { startIndex: compare.startIndex, endIndex: compare.endIndex }
          : null,
      vias: route.vias,
      selectedViaId: editor.selectedVia?.id ?? null,
      moved: editor.moved,
      edit: editor.gestures,
    }),
    [compare, route.vias, editor.selectedVia, editor.moved, editor.gestures],
  );

  const version = versionText(route);
  const comparison = compareText(route);
  return (
    <CardStack>
      <CardHeader
        // The server's name of a version ends in it: the subtitle says it.
        title={data.name.replace(/ \(v\d+\)$/, "")}
        subtitle={[version.title, version.change].filter(Boolean).join(" · ")}
      />
      {comparison && (
        <p className={styles.compare} data-testid="route-compare">
          <Swatch shape="dash" color="var(--color-text-tertiary)" />
          {comparison}
        </p>
      )}
      <CardTop
        stats={[
          stat("Distance", `${(data.distance / 1000).toFixed(1)} km`),
          ...climbStat(data.elevationGain),
        ]}
      />
      {projected ? (
        <>
          <MapPanel
            // The map draws the compared version and the changed part once per
            // mount, so a new version is a new map.
            mapKey={`${data.id}:${route.version}:${compare?.version ?? ""}`}
            data={data}
            isMobile={isMobile}
            projected={projected}
            camera={camera}
            drawing={drawing}
            description={description}
            sections={sections}
            route={overlay}
            prompt={
              editor.asking && (
                <section className={styles.ask} aria-label="Moved point">
                  <span className={styles.question} role="status">
                    Move {viaName(editor.asking.via)} here?
                  </span>
                  <PillButton onClick={editor.confirmMove}>
                    Move here
                  </PillButton>
                  <PillButton onClick={editor.cancelMove}>Cancel</PillButton>
                </section>
              )
            }
          />
          <MapKey
            data={data}
            drawing={drawing}
            touch={isMobile}
            vias={route.vias.length > 0}
          />
        </>
      ) : (
        <EmptyState>This route has no line to show on a map.</EmptyState>
      )}
      {editor.available &&
        (editor.open ? (
          <RouteEditPanel
            route={route}
            routeKm={data.distance / 1000}
            editor={editor}
          />
        ) : (
          <>
            {/* "Done" does not wait for the answer to a change. */}
            {editor.notice && <EditStatus notice={editor.notice} />}
            <div className={styles.action}>
              <PillButton onClick={editor.show}>Edit route</PillButton>
            </div>
          </>
        ))}
      <RouteSections sections={sections} camera={camera} />
      {routeWarnings(data).map(({ range, text }) => (
        <Note key={`${range}-${text}`} tone="care">
          {range && <strong>{range}: </strong>}
          {text}
        </Note>
      ))}
      {!route.editable && (
        <Note>
          Only the latest version (version {route.latest_version}) can be
          changed.
        </Note>
      )}
    </CardStack>
  );
}
