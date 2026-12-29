import { type PointerEvent } from "react";
import { type BasemapRouteOverlay } from "./basemapOverlays";
import { type Point, type ProjectedRoute } from "./normalize";
import styles from "./RouteMap.module.css";

/**
 * A stored route's via points on the grid: a circle, and a turnaround as a
 * square. While the route is being edited they drag to move and a tap selects.
 */
export function GridVias({
  route: { vias, selectedViaId, moved, edit },
  frame,
  dragPoint,
  radius: r,
  k,
  onGrab,
}: {
  route: BasemapRouteOverlay;
  frame: ProjectedRoute["frame"];
  dragPoint: { id: string; point: Point } | null;
  radius: number;
  /** ViewBox units per unit at base zoom. */
  k: number;
  onGrab: (id: string, e: PointerEvent<SVGGElement>) => void;
}) {
  return vias.map((via) => {
    const p =
      dragPoint?.id === via.id
        ? dragPoint.point
        : frame.project(moved?.id === via.id ? moved.point : via.point);
    const selected = via.id === selectedViaId;
    const name = via.kind === "turnaround" ? "Turnaround" : via.label;
    const ring = {
      stroke: selected
        ? "var(--color-text-info)"
        : "var(--color-background-primary)",
      strokeWidth: (selected ? 4 : 2) * k,
    };
    return (
      <g
        key={via.id}
        className={styles.via}
        data-via={via.id}
        data-editable={edit !== null || undefined}
        data-selected={selected || undefined}
        onPointerDown={edit ? (e) => onGrab(via.id, e) : undefined}
      >
        <title>{`${name} (${via.id}) · ${via.km.toFixed(1)} km`}</title>
        {edit && (
          // A larger, unseen target for a finger.
          <circle cx={p.x} cy={p.y} r={r * 2.4} fill="transparent" />
        )}
        {via.kind === "turnaround" ? (
          <rect
            x={p.x - r}
            y={p.y - r}
            width={2 * r}
            height={2 * r}
            rx={1.5 * k}
            fill="var(--chart-overlay-4)"
            {...ring}
          />
        ) : (
          <circle
            cx={p.x}
            cy={p.y}
            r={r}
            fill="var(--color-text-primary)"
            {...ring}
          />
        )}
      </g>
    );
  });
}
