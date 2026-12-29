/**
 * The run heatmap without a basemap: the offline fall back when the tiles do
 * not load. One SVG path per step of the scale, so a whole year is a handful
 * of elements.
 */
import {
  HEAT_COLORS,
  HEAT_CORRIDOR_COLORS,
  type HeatBounds,
  heatStep,
} from "@intervals-mcp/data";
import { useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import { type CSSProperties, type PointerEvent, useMemo } from "react";
import { type HeatmapViewProps } from "./HeatmapBasemap";
import { heatFrame, pathData } from "./heatmapLayers";
import { boxPoint, boxScale, DIMS } from "./mapFrame";
import mapStyles from "./RouteMap.module.css";
import styles from "./RunHeatmap.module.css";

/** Pixels a pointer may be off a line. */
const REACH_PX = 14;

export function HeatmapGrid({
  accessibleLabel,
  lines,
  corridors,
  picked,
  tip,
  onPoint,
  mode,
  bounds,
}: HeatmapViewProps & {
  /** The area shown. */
  bounds: HeatBounds;
}) {
  const theme = useDocumentTheme();
  const { width, height } = DIMS[mode];
  const frame = useMemo(
    () => heatFrame(bounds, width / height),
    [bounds, width, height],
  );
  const paths = useMemo(() => {
    const bySteps = HEAT_COLORS.light.map((): Array<[number, number]>[] => []);
    for (const line of lines) bySteps[heatStep(line.runs)]!.push(line.path);
    return bySteps.map((step) => pathData(step, frame));
  }, [lines, frame]);
  const corridorPath = useMemo(
    () => pathData(corridors, frame),
    [corridors, frame],
  );
  const { viewBox } = frame;

  const point = (e: PointerEvent<SVGSVGElement>, tap: boolean) => {
    const box = e.currentTarget.getBoundingClientRect();
    const { x, y } = boxPoint(e.clientX, e.clientY, box, viewBox);
    onPoint({
      point: frame.unproject(x, y),
      reach_m: REACH_PX / boxScale(box, viewBox),
      tap,
    });
  };

  const [tipX, tipY] = picked ? frame.project(picked.point) : [0, 0];
  const left = (tipX - viewBox.x) / viewBox.w;
  const top = (tipY - viewBox.y) / viewBox.h;

  return (
    <div className={styles.grid}>
      <svg
        className={mapStyles.grid}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
        role="img"
        aria-label={accessibleLabel}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") point(e, false);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") onPoint(null);
        }}
        onPointerUp={(e) => point(e, true)}
      >
        {corridorPath && (
          <>
            <path
              d={corridorPath}
              vectorEffect="non-scaling-stroke"
              stroke={HEAT_CORRIDOR_COLORS[theme]}
              strokeWidth={10}
            />
            <path
              d={corridorPath}
              vectorEffect="non-scaling-stroke"
              stroke="var(--color-background-primary)"
              strokeWidth={6}
            />
          </>
        )}
        {paths.map(
          (d, step) =>
            d && (
              <path
                key={HEAT_COLORS.light[step]}
                d={d}
                vectorEffect="non-scaling-stroke"
                stroke={HEAT_COLORS[theme][step]}
                strokeWidth={1.5 + step * 0.35}
              />
            ),
        )}
        {picked && (
          <path
            d={pathData([picked.path], frame)}
            vectorEffect="non-scaling-stroke"
            stroke="var(--color-text-primary)"
            strokeWidth={3}
          />
        )}
      </svg>
      {tip && picked && left >= 0 && left <= 1 && top >= 0 && top <= 1 && (
        <div
          className={styles.tipAt}
          data-framed=""
          data-flip={left > 0.5 || undefined}
          style={
            {
              "--aspect": width / height,
              "--x": left - 0.5,
              "--y": top - 0.5,
            } as CSSProperties
          }
        >
          {tip}
        </div>
      )}
    </div>
  );
}
