/** A made-up run along straight legs, at one sample a second, for the corridor timing and heatmap tests. */
import { type IntervalsStream } from "../intervalsClient";
import { type LatLng } from "../mapAnchors";

const LAT = 37.79;
const LNG = -122.39;
const DLAT = 1 / 111_195;
const DLNG = DLAT / Math.cos((LAT * Math.PI) / 180);

/** Metres east and north of one spot. */
export type Metres = [number, number];

export const pointAt = ([east, north]: Metres): LatLng => [
  LAT + north * DLAT,
  LNG + east * DLNG,
];

export interface PathOptions {
  /** m/s; default 4. */
  speed?: number;
  /** Stands still for `seconds` once `at_m` is run; `paused`: the watch records nothing meanwhile. */
  stops?: Array<{ at_m: number; seconds: number; paused?: boolean }>;
  /** bpm, or what it is at each metre run. */
  heartrate?: number | null | ((at_m: number) => number | null);
  altitude?: number | null;
}

/** The run as intervals.icu sends its streams. */
export function pathStreams(
  path: Metres[],
  { speed = 4, stops = [], heartrate = 150, altitude = 10 }: PathOptions = {},
): IntervalsStream[] {
  const legs = path.slice(1).map((to, i) => {
    const from = path[i]!;
    return { from, to, m: Math.hypot(to[0] - from[0], to[1] - from[1]) };
  });
  const total = legs.reduce((sum, l) => sum + l.m, 0);
  const place = (d: number): LatLng => {
    let left = d;
    for (const { from, to, m } of legs) {
      if (left <= m) {
        const t = left / m;
        return pointAt([
          from[0] + t * (to[0] - from[0]),
          from[1] + t * (to[1] - from[1]),
        ]);
      }
      left -= m;
    }
    return pointAt(path.at(-1)!);
  };
  const samples: Array<{ time: number; d: number; v: number }> = [];
  let time = 0;
  const waiting = [...stops];
  for (let d = 0; d <= total; d += speed) {
    samples.push({ time, d, v: speed });
    const stop = waiting[0];
    if (stop && d >= stop.at_m) {
      waiting.shift();
      if (!stop.paused)
        for (let s = 1; s <= stop.seconds; s++)
          samples.push({ time: time + s, d, v: 0 });
      time += stop.seconds;
    }
    time += 1;
  }
  const points = samples.map((s) => place(s.d));
  const column = (type: string, data: (number | null)[]) => ({ type, data });
  return [
    column(
      "time",
      samples.map((s) => s.time),
    ),
    {
      ...column(
        "latlng",
        points.map((p) => p[0]),
      ),
      data2: points.map((p) => p[1]),
    },
    column(
      "distance",
      samples.map((s) => s.d),
    ),
    column(
      "velocity_smooth",
      samples.map((s) => s.v),
    ),
    ...(heartrate === null
      ? []
      : [
          column(
            "heartrate",
            samples.map((s) =>
              typeof heartrate === "function" ? heartrate(s.d) : heartrate,
            ),
          ),
        ]),
    ...(altitude === null
      ? []
      : [
          column(
            "altitude",
            samples.map(() => altitude),
          ),
        ]),
  ] as IntervalsStream[];
}
