import {
  type ActivityStreamData,
  type ActivitySummary,
  type ChartSplitRow,
  type Lap,
} from "../types";

/** A part of an invented run: what the athlete did for some seconds. */
export interface Leg {
  name: string;
  seconds: number;
  /** Seconds per km. */
  pace: number;
  /** Where the heart rate goes; it takes a minute or so to get there. */
  hr: number;
  rest?: boolean;
}

const SAMPLE_S = 10;

/** Between -1 and 1, and the same in every run of the tests. */
const wobble = (i: number, seed: number) =>
  (Math.sin(i * 1.7 + seed) +
    Math.sin(i * 0.61 + seed * 3) +
    Math.sin(i * 0.13 + seed * 7)) /
  3;

/** Height above the sea at a distance: a hill at `hillAtM` and small rises. */
const heightAt = (d: number, base: number, hillAtM: number) =>
  base + 6 * Math.sin(d / 900) + 34 * Math.exp(-(((d - hillAtM) / 700) ** 2));

/**
 * The streams of an invented run, with what a real recording has: noise, a
 * heart rate that lags, and `null` where a sensor lost contact.
 */
export function streamsOf(
  legs: Leg[],
  {
    baseM = 12,
    hillAtM = 4600,
    power = false,
    dropoutAt = -1,
  }: {
    baseM?: number;
    hillAtM?: number;
    power?: boolean;
    /** The first sample of a heart rate dropout of 40 s. */
    dropoutAt?: number;
  } = {},
): { streams: ActivityStreamData["streams"]; laps: Lap[] } {
  const time: number[] = [];
  const distance: number[] = [];
  const speeds: number[] = [];
  const heartrate: (number | null)[] = [];
  const altitude: number[] = [];
  const cadence: number[] = [];
  const grade: number[] = [];
  const watts: number[] = [];
  const laps: Lap[] = [];
  let d = 0;
  let hr = 98;
  let i = 0;
  for (const leg of legs) {
    const startIndex = i;
    const from = d;
    for (let s = 0; s < leg.seconds; s += SAMPLE_S) {
      const rise =
        heightAt(d + 40, baseM, hillAtM) - heightAt(d, baseM, hillAtM);
      const speed =
        (1000 / leg.pace) * (1 + 0.035 * wobble(i, 1)) * (1 - rise * 0.03);
      hr += (leg.hr - hr) * 0.14 + wobble(i, 2) * 0.8;
      time.push(i * SAMPLE_S);
      distance.push(Math.round(d * 10) / 10);
      speeds.push(Number(speed.toFixed(2)));
      heartrate.push(
        i >= dropoutAt && i < dropoutAt + 4 && dropoutAt >= 0
          ? null
          : Math.round(hr),
      );
      altitude.push(Number(heightAt(d, baseM, hillAtM).toFixed(1)));
      grade.push(Number(((rise / 40) * 100).toFixed(1)));
      cadence.push(
        Math.round((leg.rest ? 58 : 80 + speed * 1.6) + wobble(i, 3) * 1.5),
      );
      watts.push(Math.round(speed * 74 * (1 + rise * 0.06)));
      d += speed * SAMPLE_S;
      i += 1;
    }
    laps.push({
      name: leg.name,
      startIndex,
      endIndex: i,
      distance: Math.round(d - from),
      elapsedTime: leg.seconds,
      averageSpeed: (d - from) / leg.seconds,
      averageHeartrate: leg.hr,
      lapIndex: laps.length,
      type: leg.rest ? "RECOVERY" : "WORK",
      label: leg.name,
    });
  }
  return {
    streams: {
      time,
      distance,
      velocity_smooth: speeds,
      heartrate,
      altitude,
      cadence,
      grade_smooth: grade,
      ...(power && { watts }),
    },
    laps,
  };
}

/** What the record says of a run whose streams these are. */
export function summaryOf(
  date: string,
  { time = [], distance = [], heartrate = [] }: ActivityStreamData["streams"],
): ActivitySummary {
  const distanceM = distance.at(-1) ?? null;
  const movingTimeS = time.at(-1) ?? null;
  const beats = heartrate.filter((hr) => hr !== null);
  return {
    date,
    distanceM,
    movingTimeS,
    averageSpeedMps: distanceM && movingTimeS ? distanceM / movingTimeS : null,
    averageHr: beats.length
      ? Math.round(beats.reduce((sum, hr) => sum + hr, 0) / beats.length)
      : null,
    elevationGainM: null,
  };
}

/** Km splits of the streams. They stand in for the server's own. */
export function splitRowsOf({
  time = [],
  distance = [],
  heartrate = [],
  altitude = [],
}: ActivityStreamData["streams"]): ChartSplitRow[] {
  const total = distance.at(-1) ?? 0;
  const at = (m: number) => {
    const i = distance.findIndex((d) => d >= m);
    return i === -1 ? distance.length - 1 : i;
  };
  return Array.from({ length: Math.ceil(total / 1000) }, (_, km) => {
    const startM = km * 1000;
    const endM = Math.min(startM + 1000, Math.round(total));
    const [from, to] = [at(startM), at(endM)];
    const seconds = time[to]! - time[from]!;
    const metres = distance[to]! - distance[from]!;
    const beats = heartrate.slice(from, to).filter((hr) => hr !== null);
    const climb = Math.round((altitude[to] ?? 0) - (altitude[from] ?? 0));
    const pace = Math.round((seconds / metres) * 1000);
    return {
      startM,
      endM,
      distanceM: endM - startM,
      partial: endM - startM < 1000,
      movingTimeS: seconds,
      paceSecPerKm: pace,
      gapPaceSecPerKm: pace - Math.round(climb * 0.7),
      elevationChangeM: climb,
      avgHr: Math.round(beats.reduce((sum, hr) => sum + hr, 0) / beats.length),
    };
  });
}
