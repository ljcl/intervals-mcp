import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { tappedLine } from "./basemapData";
import { type BasemapEdit } from "./basemapOverlays";
import { boxPoint, boxScale } from "./mapFrame";
import {
  nearestPointIndex,
  type Point,
  type ProjectedRoute,
} from "./normalize";
import {
  isZoomed,
  KEYBOARD_PAN_FRACTION,
  KEYBOARD_ZOOM_FACTOR,
  panByFraction,
  panViewBox,
  zoomAboutCenter,
  zoomViewBox,
} from "./panZoom";
import { type Alternative } from "./types";
import { type GridCamera } from "./useMapCamera";
import { type OnScrub } from "./useScrub";

/** Wheel-step zoom factor. */
const WHEEL_ZOOM_FACTOR = 1.2;

/** A pointer that travels less than this (viewBox units, at base zoom) is a
 * tap: it selects a via point, or keeps a point of the route. */
const DRAG_THRESHOLD = 4;
/** How far from a line a tap still picks it, in the same units. */
const REACH = 14;

interface GridGestureOptions {
  svgEl: SVGSVGElement | null;
  projected: ProjectedRoute;
  camera: GridCamera;
  alternatives: Alternative[];
  onPickAlternative?: (id: string) => void;
  /** Null when the shown version cannot be changed, or a change runs. */
  edit: BasemapEdit | null;
  onScrub: OnScrub;
}

/** Keeps a drag on the map when the pointer leaves it. */
function capture(svg: SVGSVGElement, pointerId: number) {
  try {
    svg.setPointerCapture(pointerId);
  } catch {
    // No active pointer to capture (synthetic events); the drag still works
    // while the pointer stays over the map.
  }
}

/**
 * Pointer, wheel and key input on the SVG grid: pan, pinch, zoom, scrub, and
 * the edit gestures of a stored route.
 */
export function useGridGestures({
  svgEl,
  projected,
  camera: { base, view, setView, applyView },
  alternatives,
  onPickAlternative,
  edit,
  onScrub,
}: GridGestureOptions) {
  // Handlers registered outside React (wheel) and gesture branches read the
  // live view through a ref to avoid re-binding per frame.
  const viewRef = useRef(view);
  viewRef.current = view;
  const k = view.w / base.w;

  /** Active pointers by id, in client coordinates (pan/pinch tracking). */
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  useEffect(() => {
    const svg = svgEl;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      const zoomingOut = e.deltaY > 0;
      // Fully zoomed out: let the page scroll instead of trapping the wheel.
      if (zoomingOut && !isZoomed(viewRef.current, base)) return;
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const factor = zoomingOut ? 1 / WHEEL_ZOOM_FACTOR : WHEEL_ZOOM_FACTOR;
      setView((v) => {
        const { x, y } = boxPoint(e.clientX, e.clientY, rect, v);
        return zoomViewBox(v, base, factor, x, y);
      });
    };
    // React's onWheel can't preventDefault (passive); bind directly.
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [base, svgEl, setView]);

  const zoomByCenter = (factor: number) =>
    applyView(zoomAboutCenter(viewRef.current, base, factor));

  // Arrow keys pan (only meaningful when zoomed), +/- zoom about the centre,
  // 0 resets — reusing the same clamping/counter-scaling as the pointer paths.
  // Every key move goes through `applyView`, so a pan is announced as a zoom is.
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const panIfZoomed = (fx: number, fy: number) => {
      // At base zoom there is nothing to pan; let the arrow scroll the page.
      if (!isZoomed(viewRef.current, base)) return;
      e.preventDefault();
      applyView(panByFraction(viewRef.current, base, fx, fy));
    };
    switch (e.key) {
      case "ArrowUp":
        panIfZoomed(0, -KEYBOARD_PAN_FRACTION);
        break;
      case "ArrowDown":
        panIfZoomed(0, KEYBOARD_PAN_FRACTION);
        break;
      case "ArrowLeft":
        panIfZoomed(-KEYBOARD_PAN_FRACTION, 0);
        break;
      case "ArrowRight":
        panIfZoomed(KEYBOARD_PAN_FRACTION, 0);
        break;
      case "+":
      case "=":
        e.preventDefault();
        zoomByCenter(KEYBOARD_ZOOM_FACTOR);
        break;
      case "-":
      case "_":
        e.preventDefault();
        zoomByCenter(1 / KEYBOARD_ZOOM_FACTOR);
        break;
      case "0":
        e.preventDefault();
        applyView(base);
        break;
      default:
        break;
    }
  };

  const viaDrag = useRef<{
    id: string;
    pointerId: number;
    start: Point;
    moved: boolean;
  } | null>(null);
  const [dragPoint, setDragPoint] = useState<{
    id: string;
    point: Point;
  } | null>(null);
  /** The click that ends a drag, or a tap on a via point, is not a tap on the
   * map. */
  const suppressClick = useRef(false);
  /** Where the last pointer went down. */
  const pressed = useRef<{ x: number; y: number } | null>(null);

  const svgPointAt = (clientX: number, clientY: number, rect: DOMRect) =>
    boxPoint(clientX, clientY, rect, viewRef.current);

  const startViaDrag = (id: string, e: PointerEvent<SVGGElement>) => {
    if (!edit || !svgEl) return;
    // The map must not pan or scrub under the point.
    e.stopPropagation();
    suppressClick.current = false;
    const rect = svgEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    capture(svgEl, e.pointerId);
    viaDrag.current = {
      id,
      pointerId: e.pointerId,
      start: svgPointAt(e.clientX, e.clientY, rect),
      moved: false,
    };
  };

  /** Ends a via drag: a move asks for the point there, a tap selects it. */
  const finishViaDrag = (e: PointerEvent<SVGSVGElement>): boolean => {
    const drag = viaDrag.current;
    if (!drag || drag.pointerId !== e.pointerId) return false;
    viaDrag.current = null;
    suppressClick.current = true;
    const rect = e.currentTarget.getBoundingClientRect();
    if (edit && drag.moved && rect.width > 0 && rect.height > 0) {
      const point = svgPointAt(e.clientX, e.clientY, rect);
      const [lat, lng] = projected.frame.unproject(point);
      edit.onMoveVia(drag.id, lat, lng);
    } else edit?.onSelectVia(drag.id);
    setDragPoint(null);
    return true;
  };

  const onClick = (e: MouseEvent<SVGSVGElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const point = svgPointAt(e.clientX, e.clientY, rect);
    if (edit?.addMode) {
      const [lat, lng] = projected.frame.unproject(point);
      edit.onPick(lat, lng);
      return;
    }
    const other = tappedLine(
      point,
      projected.points,
      alternatives.map(({ id, coordinates }) => ({
        id,
        points: coordinates.map(projected.frame.project),
      })),
      REACH * k,
    );
    if (other) onPickAlternative?.(other);
    else onScrub(nearestPointIndex(projected.points, point.x, point.y), "tap");
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    suppressClick.current = false;
    capture(e.currentTarget, e.pointerId);
    pressed.current = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const drag = viaDrag.current;
    if (drag && drag.pointerId === e.pointerId) {
      const point = svgPointAt(e.clientX, e.clientY, rect);
      const travel = Math.hypot(point.x - drag.start.x, point.y - drag.start.y);
      if (!drag.moved && travel < DRAG_THRESHOLD * k) return;
      drag.moved = true;
      onScrub(null);
      setDragPoint({ id: drag.id, point });
      return;
    }

    const tracked = pointers.current.get(e.pointerId);
    const from = pressed.current;
    if (
      tracked &&
      from &&
      Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_THRESHOLD
    )
      suppressClick.current = true;

    if (tracked && pointers.current.size === 2) {
      // Pinch: zoom by the finger-distance ratio around the midpoint, then
      // pan by the midpoint's movement.
      const other = [...pointers.current.entries()].find(
        ([id]) => id !== e.pointerId,
      )?.[1];
      if (!other) return;
      const prevDist = Math.hypot(tracked.x - other.x, tracked.y - other.y);
      const currDist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const prevMid = {
        x: (tracked.x + other.x) / 2,
        y: (tracked.y + other.y) / 2,
      };
      const currMid = {
        x: (e.clientX + other.x) / 2,
        y: (e.clientY + other.y) / 2,
      };
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      onScrub(null);
      setView((v) => {
        const { x, y } = boxPoint(currMid.x, currMid.y, rect, v);
        const scaled =
          prevDist > 0 ? zoomViewBox(v, base, currDist / prevDist, x, y) : v;
        const scale = boxScale(rect, scaled);
        return panViewBox(
          scaled,
          base,
          -(currMid.x - prevMid.x) / scale,
          -(currMid.y - prevMid.y) / scale,
        );
      });
      return;
    }

    if (tracked && pointers.current.size === 1) {
      const dragPans =
        e.pointerType !== "touch" || isZoomed(viewRef.current, base);
      if (dragPans) {
        const dx = e.clientX - tracked.x;
        const dy = e.clientY - tracked.y;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (isZoomed(viewRef.current, base)) {
          onScrub(null);
          setView((v) => {
            const scale = boxScale(rect, v);
            return panViewBox(v, base, -dx / scale, -dy / scale);
          });
          return;
        }
        // Mouse drag at base zoom has nothing to pan; fall through to scrub.
      }
      // Touch drag at base zoom scrubs (and the browser still owns vertical
      // scrolling via touch-action: pan-y).
    }

    // A finger that has not moved yet may still be a tap, or a page scroll.
    const dragged = tracked && suppressClick.current;
    if (e.pointerType === "touch" && !dragged) return;
    const { x, y } = svgPointAt(e.clientX, e.clientY, rect);
    onScrub(
      nearestPointIndex(projected.points, x, y),
      dragged ? "hold" : "hover",
    );
  };

  const releasePointer = (e: PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
  };

  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    finishViaDrag(e);
    releasePointer(e);
  };

  /** A cancelled gesture (the browser took it) moves nothing. */
  const onPointerCancel = (e: PointerEvent<SVGSVGElement>) => {
    if (viaDrag.current?.pointerId === e.pointerId) {
      viaDrag.current = null;
      setDragPoint(null);
    }
    releasePointer(e);
  };

  const onPointerLeave = (e: PointerEvent<SVGSVGElement>) => {
    if (viaDrag.current?.pointerId !== e.pointerId) releasePointer(e);
    onScrub(null);
  };

  return {
    dragPoint,
    zoomByCenter,
    startViaDrag,
    handlers: {
      onKeyDown,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onPointerLeave,
      onClick,
    },
  };
}
