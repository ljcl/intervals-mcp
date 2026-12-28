import {
  type ActivityStreamData,
  type ChartSplitRow,
  type ChartSplits,
  type RepsData,
} from "../types";

/** Seconds, heart rate and net climb of each km; `lastM` for a short last km. */
type Km = [
  pace: number,
  hr: number | null,
  climb: number | null,
  gap: number | null,
];

function rowsOf(kms: Km[], lastM: number): ChartSplitRow[] {
  return kms.map(([pace, hr, climb, gap], i) => {
    const length = i === kms.length - 1 ? lastM : 1000;
    return {
      startM: i * 1000,
      endM: i * 1000 + length,
      distanceM: length,
      partial: length < 1000,
      movingTimeS: Math.round((pace * length) / 1000),
      paceSecPerKm: pace,
      gapPaceSecPerKm: gap,
      elevationChangeM: climb,
      avgHr: hr,
    };
  });
}

/** Stands in for the server's 5 km groups; the app only draws them. */
function groupsOf(rows: ChartSplitRow[]): ChartSplitRow[] {
  const groups: ChartSplitRow[] = [];
  for (let i = 0; i < rows.length; i += 5) {
    const part = rows.slice(i, i + 5);
    const sum = (pick: (row: ChartSplitRow) => number) =>
      part.reduce((total, row) => total + pick(row), 0);
    const distanceM = sum((r) => r.distanceM);
    const pace = Math.round((sum((r) => r.movingTimeS) / distanceM) * 1000);
    groups.push({
      startM: part[0]!.startM,
      endM: part.at(-1)!.endM,
      distanceM,
      partial: distanceM < 5000,
      movingTimeS: sum((r) => r.movingTimeS),
      paceSecPerKm: pace,
      gapPaceSecPerKm: part[0]!.gapPaceSecPerKm === null ? null : pace - 3,
      elevationChangeM:
        part[0]!.elevationChangeM === null
          ? null
          : sum((r) => r.elevationChangeM ?? 0),
      avgHr:
        part[0]!.avgHr === null
          ? null
          : Math.round(sum((r) => r.avgHr ?? 0) / part.length),
    });
  }
  return groups;
}

function splitsOf(kms: Km[], lastM: number, verdict: string): ChartSplits {
  const rows = rowsOf(kms, lastM);
  const full = rows
    .map((row, i) => ({ pace: row.paceSecPerKm!, km: i + 1, row }))
    .filter(({ row }) => !row.partial)
    .sort((a, b) => a.pace - b.pace);
  return {
    verdict,
    rows,
    groups: groupsOf(rows),
    fastest: full[0]!.km,
    slowest: full.at(-1)!.km,
  };
}

/** Streams with a sample each 20 s that run at the splits' own paces. */
function runOf(
  name: string,
  splits: ChartSplits,
  extra: Partial<ActivityStreamData> = {},
): ActivityStreamData {
  const total = splits.rows.at(-1)!.endM;
  const time: number[] = [0];
  const distance: number[] = [0];
  const speeds: number[] = [0];
  const heartrate: (number | null)[] = [100];
  while (distance.at(-1)! < total) {
    const d = distance.at(-1)!;
    const row =
      splits.rows[Math.min(Math.floor(d / 1000), splits.rows.length - 1)]!;
    const speed = 1000 / row.paceSecPerKm!;
    time.push(time.at(-1)! + 20);
    distance.push(Math.min(total, Math.round(d + speed * 20)));
    speeds.push(speed);
    heartrate.push(row.avgHr);
  }
  return {
    activityId: "i1",
    activityType: "Run",
    name,
    streams: { time, distance, heartrate, velocity_smooth: speeds },
    laps: [],
    splits,
    ...extra,
  };
}

/** 9.6 km with a climb in the middle and a part km at the end. */
export const hillyTen = runOf(
  "Bay Run and back",
  splitsOf(
    [
      [342, 138, 4, 338],
      [331, 145, -6, 335],
      [328, 148, 2, 326],
      [334, 151, 18, 316],
      [358, 159, 31, 322],
      [319, 155, -28, 333],
      [322, 154, -15, 331],
      [325, 156, 0, 325],
      [318, 160, -3, 320],
      [309, 164, 1, 308],
    ],
    600,
    "Second half 3.4% faster on the clock and 1.6% faster grade-adjusted: a real negative split.",
  ),
);

export const marathon = runOf(
  "City Marathon",
  splitsOf(
    Array.from({ length: 43 }, (_, i): Km => {
      const fade = Math.max(0, i - 30) * 3;
      const wave = [0, -3, 2, 4, -2][i % 5]!;
      return [
        298 + wave + fade,
        150 + Math.round(i / 3),
        [2, -4, 6, 3, -7][i % 5]!,
        297 + fade,
      ];
    }),
    195,
    "Second half 3.9% slower on the clock and still 3.8% slower grade-adjusted: that is fade, not terrain.",
  ),
);

/** A treadmill run: pace alone, with no altitude and no strap. */
export const treadmill = runOf(
  "Treadmill",
  splitsOf(
    [330, 328, 327, 325, 322, 320].map((p): Km => [p, null, null, null]),
    1000,
    "Second half 1.8% faster than the first: a negative split. No elevation data, so none of this is corrected for terrain.",
  ),
);

const repsOf = (
  paces: number[],
  average: number,
  metres: number,
): RepsData => ({
  date: "2026-07-14T06:10:00",
  reps: paces.map((pace, i) => ({
    index: i + 1,
    distance_m: metres,
    pace_sec_per_km: pace,
    avg_hr: 162 + Math.min(i * 2, 14),
  })),
  average_pace_sec_per_km: average,
  fade: {
    summary: "Pace held across the reps while HR drifted up 8 bpm.",
  },
});

export const fiveReps = repsOf([252, 249, 250, 251, 254], 251, 1000);
export const twelveReps = repsOf(
  [92, 91, 90, 91, 92, 92, 93, 92, 94, 93, 94, 90].map((s) => s * 2.5),
  230,
  400,
);

const twoShort = repsOf([200, 202], 201, 400).reps;
/** Five long reps and two short ones, which pull the average down. */
export const sevenReps: RepsData = {
  ...fiveReps,
  average_pace_sec_per_km: 244,
  reps: [
    ...fiveReps.reps,
    ...twoShort.map((rep) => ({ ...rep, index: rep.index + 5 })),
  ],
};
export const fiveRepsWithSimilar: RepsData = {
  ...fiveReps,
  similar: {
    status: "found",
    reason: null,
    this_session: {
      rep_count: 5,
      rep_distance_m: 1000,
      pace_sec_per_km: 251,
      avg_hr: 168,
    },
    sessions: [
      ["i9", "Track Tuesday", "2026-06-16T06:00:00", 255, 169],
      ["i8", "1 km repeats", "2026-05-19T06:05:00", 254, 171],
      ["i7", "5 x 1 km", "2026-03-24T17:45:00", 259, 170],
      ["i6", "Intervals", "2026-01-13T06:02:00", 263, null],
      ["i5", "Session", "2025-11-18T06:00:00", 266, 173],
    ].map(([id, name, date, pace, hr]) => ({
      activity_id: String(id),
      name: String(name),
      date: String(date),
      rep_count: 5,
      rep_distance_m: 1000,
      pace_sec_per_km: Number(pace),
      avg_hr: hr === null ? null : Number(hr),
      pace_delta_sec_per_km: Number(pace) - 251,
    })),
  },
};

const without = (
  status: "none_found" | "mixed_reps" | "unavailable",
  reason: string,
): RepsData => ({
  ...fiveReps,
  similar: { status, reason, this_session: null, sessions: [] },
});

export const noneFound = without(
  "none_found",
  "intervals.icu found no earlier session of the same sport with 4-6 reps of 213-289 s.",
);
export const mixedReps = without(
  "mixed_reps",
  "The reps differ in length (for example a pyramid), so there is no single rep length to search for.",
);
export const searchFailed = without(
  "unavailable",
  "The interval search failed: intervals.icu rate limit reached.",
);

/** A run whose feed offers the Reps view. */
export const intervalRun: ActivityStreamData = {
  ...hillyTen,
  name: "5 x 1 km",
  isIntervals: true,
};
