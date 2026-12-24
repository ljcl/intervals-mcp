/**
 * Everywhere the athlete ran in a range (`view-run-heatmap`): the lines on the
 * basemap or, without tiles, on a grid, with the scale, the saved corridors
 * and the most-run places. A tap on a line, or a place from the list, says how
 * many runs used it and which was the latest.
 */
import {
  formatShortDate,
  HEAT_CORRIDOR_COLORS,
  type HeatBounds,
  type RunHeatmapData,
  unpackHeatLine,
} from "@intervals-mcp/data";
import {
  CardHeader,
  EmptyState,
  Legend,
  LegendItem,
  type ModelContextApp,
  Pill,
  PillGroup,
  RampLegend,
  SummaryBar,
  Tooltip,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import { useMemo, useState } from "react";
import { HeatmapBasemap, type HeatmapViewProps } from "./HeatmapBasemap";
import { HeatmapGrid } from "./HeatmapGrid";
import {
  corridorsAt,
  type HeatPick,
  heatNarration,
  heatStats,
  heatSubtitle,
  pickLine,
  pickText,
  placeBounds,
  runsText,
  scaleGradient,
} from "./heatmapLayers";
import routeStyles from "./RouteMap.module.css";
import styles from "./RunHeatmap.module.css";

interface RunHeatmapProps {
  data: RunHeatmapData;
  mode?: "mobile" | "desktop";
  app?: ModelContextApp;
  viewToolRegistry?: ViewToolRegistry | null;
  /** Set false to force the offline grid (stories). */
  basemapEnabled?: boolean;
}

/** What the map was last asked to show: an area, or a place by its number. */
type Shown = "focus" | "all" | number;

const NO_CORRIDORS: Array<Array<[number, number]>> = [];
/** How far a place's rounded point may be from its line. */
const PLACE_REACH_M = 300;

export function RunHeatmap({
  data,
  mode = "desktop",
  app,
  viewToolRegistry = null,
  basemapEnabled = true,
}: RunHeatmapProps) {
  const theme = useDocumentTheme();
  const lines = useMemo(() => data.lines.map(unpackHeatLine), [data]);
  const corridorPaths = useMemo(
    () => data.corridors.map((c) => c.path),
    [data],
  );
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState<Shown>("focus");
  const [frame, setFrame] = useState<{
    bounds: HeatBounds;
    nonce: number;
  } | null>(null);
  const [pick, setPick] = useState<HeatPick | null>(null);
  const [announced, setAnnounced] = useState("");
  const [showCorridors, setShowCorridors] = useState(true);

  const show = (next: Shown, bounds: HeatBounds | null) => {
    if (!bounds) return;
    setShown(next);
    setFrame((f) => ({ bounds, nonce: (f?.nonce ?? 0) + 1 }));
  };

  const picked = useMemo(
    () => pick && { path: lines[pick.index]!.path, point: pick.point },
    [pick, lines],
  );
  const narration = heatNarration(data);
  const drawn = data.focus !== null && lines.length > 0;

  // The view's only km tool belongs to the route map; here it can only reset.
  useViewTool(viewToolRegistry, "set-viewport", (args) => {
    if (!drawn || args.reset !== true)
      return {
        text: drawn
          ? "The run heatmap has no start to count km from. Pass reset: true to show the whole map."
          : "There is no run on the map to show.",
        isError: true,
      };
    show("all", data.bounds);
    return { text: "Showing everywhere on the run heatmap." };
  });
  useModelContextSync(
    app,
    () =>
      `Run heatmap. ${narration}${announced ? ` The athlete picked a line: ${announced}` : ""}`,
    [narration, announced],
  );

  const header = (
    <CardHeader
      title="Run heatmap"
      subtitle={heatSubtitle(data)}
      compact={mode === "mobile"}
    />
  );
  const warnings = data.warnings.map((warning) => (
    <p key={warning} className={styles.warning}>
      {warning}
    </p>
  ));
  if (!drawn || !data.focus) {
    return (
      <div className={styles.heatmap}>
        {header}
        {warnings}
        <EmptyState>
          No run with an outdoor GPS track in these dates.
          {data.no_gps > 0 && ` ${runsText(data.no_gps)} had none.`}
        </EmptyState>
      </div>
    );
  }

  const onPoint: HeatmapViewProps["onPoint"] = (at) => {
    const next = at && pickLine(lines, at.point, at.reach_m);
    // The pointer crosses many pixels of one line: the first of them stays picked.
    if (!at?.tap && next?.index === pick?.index) return;
    setPick(next);
    if (at?.tap) setAnnounced(next ? pickText(data, lines, next) : "");
  };
  const showPlace = (index: number) => {
    const place = data.places[index]!;
    show(index, placeBounds(place));
    const next = pickLine(
      lines,
      [place.lat, place.lng],
      PLACE_REACH_M,
      (line) => line.runs === place.runs,
    );
    setPick(next);
    setAnnounced(next ? pickText(data, lines, next) : "");
  };

  const pickedLine = pick && lines[pick.index];
  const pickedLatest = pickedLine && data.latest[pickedLine.latest];
  const view: HeatmapViewProps = {
    accessibleLabel: narration,
    lines,
    corridors: showCorridors ? corridorPaths : NO_CORRIDORS,
    picked,
    tip: pickedLine && (
      <Tooltip>
        <div className={styles.tip}>
          <strong>{runsText(pickedLine.runs)}</strong>
          {pickedLatest && (
            <>
              <span>Latest {formatShortDate(pickedLatest.date, "full")}</span>
              <span className={styles.tipName}>{pickedLatest.name}</span>
            </>
          )}
          {corridorsAt(data.corridors, pick.point).map((name) => (
            <span key={name}>Corridor: {name}</span>
          ))}
        </div>
      </Tooltip>
    ),
    onPoint,
    mode,
  };
  const maxRuns = lines.reduce((max, line) => Math.max(max, line.runs), 1);
  const hasMore = JSON.stringify(data.focus) !== JSON.stringify(data.bounds);

  return (
    <div
      className={styles.heatmap}
      data-compact={mode === "mobile" || undefined}
    >
      {header}
      <SummaryBar stats={heatStats(data)} compact={mode === "mobile"} />
      {warnings}
      {basemapEnabled && !failed ? (
        <HeatmapBasemap
          {...view}
          bounds={data.focus}
          frame={frame}
          onFail={() => setFailed(true)}
        />
      ) : (
        <HeatmapGrid {...view} bounds={frame?.bounds ?? data.focus} />
      )}
      <p className={routeStyles.srOnly} aria-live="polite">
        {announced}
      </p>
      <div className={styles.controls}>
        {hasMore && (
          <PillGroup label="Area shown">
            <Pill
              active={shown === "focus"}
              onClick={() => show("focus", data.focus)}
            >
              Most-run area
            </Pill>
            <Pill
              active={shown === "all"}
              onClick={() => show("all", data.bounds)}
            >
              Everywhere
            </Pill>
          </PillGroup>
        )}
        <RampLegend
          gradient={scaleGradient(theme, data.min_runs, maxRuns)}
          minLabel={runsText(data.min_runs)}
          maxLabel={runsText(maxRuns)}
          label="runs on a line"
        />
        {data.corridors.length > 0 && (
          <Legend size={mode === "mobile" ? "touch" : "default"}>
            <LegendItem
              color={HEAT_CORRIDOR_COLORS[theme]}
              label="Saved corridors"
              hidden={!showCorridors}
              onClick={() => setShowCorridors((s) => !s)}
            />
          </Legend>
        )}
      </div>
      {data.places.length > 0 && (
        <section className={styles.places} aria-label="Most-run places">
          <h3 className={styles.placesTitle}>Most-run places</h3>
          <ol className={styles.placeList}>
            {data.places.map((place, i) => (
              <li key={`${place.lat},${place.lng}`}>
                <button
                  type="button"
                  className={styles.place}
                  data-active={shown === i || undefined}
                  onClick={() => showPlace(i)}
                >
                  <span className={styles.placeName}>
                    {place.name ?? `Near ${place.lat}, ${place.lng}`}
                  </span>
                  <span className={styles.placeRuns}>
                    {runsText(place.runs)}
                  </span>
                  <span className={styles.placeLatest}>
                    latest {formatShortDate(place.latest, "full")}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
