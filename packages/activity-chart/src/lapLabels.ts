import { type XKey } from "./axis";
import { type ChartLap } from "./normalize";

/**
 * The lap names in the band above the panels. Laps follow each other with no
 * gap, so the names of short ones would run together. `selectLapLabels` says
 * which names have the room.
 */

export interface LapLabelBand {
  name: string;
  /** Band start in axis units (time seconds, or distance metres for swims). */
  start: number;
  /** Band end in axis units. */
  end: number;
  /** Its shade already says that it is a rest: a rep's name goes first. */
  isRest?: boolean;
}

/** About the width of one character at 12 px. */
const CHAR_WIDTH_PX = 6.6;
/** Breathing room required between one label's end and the next's start. */
const LABEL_GAP_PX = 6;

/**
 * Whether each band's name is drawn, in the order of `bands`. `axisMin` and
 * `axisMax` are the window on screen, and `plotWidthPx` is the width of the
 * plot alone, with no axis. A name starts at its band's left edge, or at the
 * window's, and is drawn when it clears every name drawn before it and ends
 * inside the plot. The reps are placed first, from left to right. A rest
 * comes after them and has its name only inside its own band.
 */
export function selectLapLabels(
  bands: LapLabelBand[],
  axisMin: number,
  axisMax: number,
  plotWidthPx: number,
): boolean[] {
  const flags = bands.map(() => false);
  const range = axisMax - axisMin;
  if (range <= 0 || plotWidthPx <= 0) return flags;
  const pxPerAxis = plotWidthPx / range;

  const order = bands
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(bands[a]!.isRest ?? false) - Number(bands[b]!.isRest ?? false) ||
        bands[a]!.start - bands[b]!.start,
    );
  const drawn: { from: number; to: number }[] = [];
  for (const i of order) {
    const band = bands[i]!;
    if (!band.name) continue;
    if (band.end <= axisMin || band.start >= axisMax) continue;
    const from = (Math.max(band.start, axisMin) - axisMin) * pxPerAxis;
    const to = from + band.name.length * CHAR_WIDTH_PX;
    if (to > plotWidthPx && drawn.length > 0) continue;
    if (band.isRest && to > (band.end - axisMin) * pxPerAxis) continue;
    if (
      drawn.some(
        (label) =>
          from < label.to + LABEL_GAP_PX && to > label.from - LABEL_GAP_PX,
      )
    )
      continue;
    drawn.push({ from, to });
    flags[i] = true;
  }
  return flags;
}

/** A lap on the panels, placed in shares (0 to 1) of the plot's width. */
export interface LapMark {
  id: string;
  from: number;
  to: number;
  /** Null when it does not fit. */
  label: string | null;
  shade: "rest" | "lap" | null;
}

/**
 * The laps in the window on screen. The rests are shaded; where no lap is a
 * rest, every second lap is, so that each one has an edge.
 */
export function lapMarks(
  laps: readonly ChartLap[],
  xKey: XKey,
  [min, max]: readonly [number, number],
  plotWidthPx: number,
): LapMark[] {
  const bands = laps.map((lap) => ({
    name: lap.name,
    start: xKey === "distance" ? lap.startDistance : lap.startTime,
    end: xKey === "distance" ? lap.endDistance : lap.endTime,
    isRest: lap.isRest,
  }));
  const labels = selectLapLabels(bands, min, max, plotWidthPx);
  const hasRests = bands.some((band) => band.isRest);
  const share = (x: number) =>
    Math.min(1, Math.max(0, (x - min) / (max - min)));
  return bands.flatMap((band, i) =>
    max <= min || band.end <= min || band.start >= max
      ? []
      : [
          {
            id: `${i}-${band.name}`,
            from: share(band.start),
            to: share(band.end),
            label: labels[i] ? band.name : null,
            shade: band.isRest
              ? ("rest" as const)
              : !hasRests && i % 2 === 1
                ? ("lap" as const)
                : null,
          },
        ],
  );
}
