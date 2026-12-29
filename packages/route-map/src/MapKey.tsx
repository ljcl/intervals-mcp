import { Legend, LegendItem, RampLegend } from "@intervals-mcp/ui";
import { endsMeet } from "./a11yDescription";
import { WAYPOINT_COLORS, WAYPOINT_NAMES } from "./annotations";
import styles from "./MapKey.module.css";
import { SPLIT_COLOR } from "./mapFrame";
import { RAMP_GRADIENT_CSS } from "./metrics";
import { type RouteMapData, type WaypointKind } from "./types";
import { type RouteDrawing } from "./useRouteDrawing";

const WAYPOINT_KINDS = Object.keys(WAYPOINT_NAMES) as WaypointKind[];

/** What the colours and the marks on the map mean, with the toggles. */
export function MapKey({
  data,
  drawing,
  touch,
  ramp = false,
  others = false,
  vias = false,
}: {
  data: RouteMapData;
  drawing: RouteDrawing;
  touch: boolean;
  /** The line is coloured by the active metric. */
  ramp?: boolean;
  /** Thin lines show the options that are not chosen. */
  others?: boolean;
  /** The points that a stored route goes through. */
  vias?: boolean;
}) {
  const { active, visible, toggle, splitMarkers, waypointMarkers } = drawing;
  const loop = endsMeet(data.coordinates);
  return (
    <div className={styles.key}>
      {ramp && active && (
        <div className={styles.ramp}>
          <span className={styles.metric}>{active.label}</span>
          <RampLegend
            gradient={RAMP_GRADIENT_CSS}
            minLabel={active.format(active.min)}
            maxLabel={active.format(active.max)}
            label={active.label.toLowerCase()}
          />
        </div>
      )}
      <Legend size={touch ? "touch" : "default"}>
        <LegendItem
          static
          shape="dot"
          color="var(--color-text-success)"
          label={loop ? "Start and finish" : "Start"}
        />
        {!loop && (
          <LegendItem
            static
            shape="dot"
            color="var(--color-text-danger)"
            label="Finish"
          />
        )}
        {others && (
          <LegendItem
            static
            color="var(--color-text-secondary)"
            label="Other options"
          />
        )}
        {vias && (
          <LegendItem
            static
            shape="dot"
            color="var(--color-text-primary)"
            label="Via points"
          />
        )}
        {data.route?.vias.some((via) => via.kind === "turnaround") && (
          <LegendItem
            static
            shape="bar"
            color="var(--chart-overlay-4)"
            label="Turnaround"
          />
        )}
        {visible.waypoints &&
          WAYPOINT_KINDS.filter((kind) =>
            waypointMarkers.some((marker) => marker.kind === kind),
          ).map((kind) => (
            <LegendItem
              key={kind}
              static
              shape="diamond"
              color={WAYPOINT_COLORS[kind]}
              label={WAYPOINT_NAMES[kind]}
            />
          ))}
        {splitMarkers.length > 0 && (
          <LegendItem
            shape="ring"
            color={SPLIT_COLOR}
            label={splitMarkers[0]!.km === undefined ? "Laps" : "Km marks"}
            hidden={!visible.splits}
            onClick={() => toggle("splits")}
          />
        )}
        {waypointMarkers.length > 0 && (
          <LegendItem
            shape="diamond"
            // Its pins have a colour per kind, which the keys above name.
            color="var(--color-text-secondary)"
            label="Waypoints"
            hidden={!visible.waypoints}
            onClick={() => toggle("waypoints")}
          />
        )}
      </Legend>
    </div>
  );
}
