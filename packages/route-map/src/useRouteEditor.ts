import { useMemo, useState } from "react";
import { type BasemapEdit } from "./basemapOverlays";
import { formatLatLng, nearestRouteKm } from "./routeEdit";
import { type RouteMapData, type RouteMapRoute, type RouteVia } from "./types";
import { type RouteAmend } from "./useRouteAmend";

export type RouteEditor = ReturnType<typeof useRouteEditor>;

/** A via point's name in the card. Its id is for the chat and amend-route. */
export function viaName(via: RouteVia): string {
  return via.kind === "turnaround" ? "the turnaround" : via.label;
}

/**
 * The state of the route editor: closed until it is asked for, and then the
 * selected point, add mode, and a dragged point that waits for a yes. Map
 * gestures exist only while it is open, and none while a change runs.
 */
export function useRouteEditor(
  data: RouteMapData,
  route: RouteMapRoute,
  amend: RouteAmend | null,
) {
  const busy = amend?.busy ?? false;
  const available = route.editable && amend !== null;
  // A new version is a new card. The notice of the change that made it is in
  // the editor, so the editor opens with it.
  const [open, setOpen] = useState(() => Boolean(amend?.notice));
  const [addMode, setAddMode] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A new version may not have the selected point any more.
  const selectedVia = route.vias.find((v) => v.id === selectedId) ?? null;

  /** Where a point was let go: asked about, then sent, until it is done. */
  const [moved, setMoved] = useState<{
    id: string;
    point: [number, number];
  } | null>(null);
  const [wasBusy, setWasBusy] = useState(busy);
  if (wasBusy !== busy) {
    setWasBusy(busy);
    if (!busy) setMoved(null);
  }
  const movedVia = route.vias.find((v) => v.id === moved?.id);
  const asking = moved && movedVia && !busy ? { via: movedVia, moved } : null;

  const active = available && open && !busy && !moved;
  const gestures = useMemo<BasemapEdit | null>(
    () =>
      active
        ? {
            addMode,
            onPick: (lat, lng) => {
              // A point put on the map joins the route at the nearest km.
              const km = nearestRouteKm(data, lat, lng);
              if (km === null) return;
              amend?.amend({
                op: "insert_via",
                km,
                place: formatLatLng(lat, lng),
              });
              setAddMode(false);
            },
            onSelectVia: setSelectedId,
            onMoveVia: (id, lat, lng) => {
              setSelectedId(id);
              setMoved({ id, point: [lat, lng] });
            },
          }
        : null,
    [active, addMode, data, amend],
  );

  return {
    available,
    open: available && open,
    show: () => setOpen(true),
    hide: () => {
      setOpen(false);
      setAddMode(false);
      setMoved(null);
    },
    busy,
    notice: amend?.notice ?? null,
    send: (op: Parameters<RouteAmend["amend"]>[0]) => amend?.amend(op),
    addMode,
    setAddMode,
    selectedVia,
    select: setSelectedId,
    moved,
    asking,
    confirmMove: () => {
      if (!moved) return;
      amend?.amend({
        op: "move_via",
        via_id: moved.id,
        to: formatLatLng(...moved.point),
      });
    },
    cancelMove: () => setMoved(null),
    gestures,
  };
}
