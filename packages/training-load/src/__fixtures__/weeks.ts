import { intensitySplit } from "@intervals-mcp/data";
import {
  type TrainingLoadData,
  type WeekRun,
  type WeekSummary,
} from "../types";

/** A week's run volume, before any load, HR split or long run is attached to it. */
type VolumeWeek = Omit<
  WeekSummary,
  "load" | "loadByType" | "intensity" | "longRun" | "runList"
>;

/**
 * 12 weeks of build with one skipped week and one volume-spike week (over
 * 1.5 times the average of the 4 weeks before it, as the server flags it),
 * then the current week in progress: exercises the trend line, the
 * zero-fill row, the warning, and the partial bar.
 */
const volumeWeeks: VolumeWeek[] = [
  {
    weekStarting: "2026-03-30",
    runs: 3,
    distanceKm: 24.5,
    timeHours: 2.45,
    elevationM: 180,
    trendKm: 26.2,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-04-06",
    runs: 4,
    distanceKm: 27.8,
    timeHours: 2.8,
    elevationM: 210,
    trendKm: 27.5,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-04-13",
    runs: 4,
    distanceKm: 30.1,
    timeHours: 3.05,
    elevationM: 240,
    trendKm: 29.5,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-04-20",
    runs: 4,
    distanceKm: 30.5,
    timeHours: 3.1,
    elevationM: 220,
    trendKm: 20.2,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-04-27",
    runs: 0,
    distanceKm: 0,
    timeHours: 0,
    elevationM: 0,
    trendKm: 20.6,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-05-04",
    runs: 4,
    distanceKm: 31.2,
    timeHours: 3.1,
    elevationM: 260,
    trendKm: 21.5,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-05-11",
    runs: 5,
    distanceKm: 33.4,
    timeHours: 3.35,
    elevationM: 300,
    trendKm: 32.9,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-05-18",
    runs: 5,
    distanceKm: 34,
    timeHours: 3.4,
    elevationM: 280,
    trendKm: 40.3,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-05-25",
    runs: 6,
    distanceKm: 53.5,
    timeHours: 5.4,
    elevationM: 420,
    trendKm: 42.6,
    warning: true,
    warningReasons: [
      "Volume spike: 53.5 km is 2.17 times the 24.6 km average of the previous 4 weeks",
    ],
  },
  {
    weekStarting: "2026-06-01",
    runs: 4,
    distanceKm: 40.3,
    timeHours: 4.05,
    elevationM: 310,
    trendKm: 41.2,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-06-08",
    runs: 4,
    distanceKm: 29.8,
    timeHours: 3,
    elevationM: 230,
    trendKm: 34.3,
    warning: false,
    warningReasons: [],
  },
  {
    weekStarting: "2026-06-15",
    runs: 4,
    distanceKm: 32.9,
    timeHours: 3.3,
    elevationM: 250,
    trendKm: 31.4,
    warning: false,
    warningReasons: [],
  },
  {
    // The current week, Monday to Wednesday so far: a partial bar with no
    // trend point, as the server sends it.
    weekStarting: "2026-06-22",
    runs: 2,
    distanceKm: 14.6,
    timeHours: 1.45,
    elevationM: 110,
    trendKm: null,
    inProgress: true,
    warning: false,
    warningReasons: [],
  },
];

/**
 * Run load per week, aligned with `volumeWeeks`. Load tracks effort rather
 * than distance, so it is not a multiple of the km.
 */
const RUN_LOAD = [
  210, 240, 265, 270, 0, 280, 300, 305, 480, 360, 270, 295, 130,
];

/**
 * Cross-training load per week (rides). The skipped run week still carries
 * 150 of it, which is what the whole-body line shows and a run-only one
 * cannot.
 */
const RIDE_LOAD = [60, 0, 80, 0, 150, 70, 0, 90, 0, 100, 0, 75, 40];

/**
 * Run seconds per HR zone (Z1-Z5) per week, aligned with `volumeWeeks`. The
 * week of 6 Apr has runs but no HR zone times (the strap was left at home),
 * and the skipped week has no runs: both are null, so the card shows no
 * split for them rather than 0%.
 */
const HR_ZONE_S: (number[] | null)[] = [
  [1800, 5200, 1100, 500, 200],
  null,
  [2000, 6100, 1700, 800, 380],
  [1900, 6300, 1600, 900, 460],
  null,
  [2100, 6200, 1500, 1000, 360],
  [2300, 6600, 1800, 1100, 260],
  [2400, 6800, 1700, 1100, 240],
  [3500, 10400, 3100, 1900, 540],
  [2600, 8300, 2000, 1200, 480],
  [2200, 6000, 1400, 800, 400],
  [2300, 6600, 1600, 900, 480],
  [1000, 2900, 700, 400, 220],
];

/** Each week's longest run in km, aligned with `volumeWeeks`; 0 for a week with no run. */
const LONG_RUN_KM = [
  10.2, 11.5, 12.4, 12.8, 0, 13.6, 14.1, 15.2, 21.1, 16.4, 12, 14.5, 8.1,
];

const RUN_NAMES = [
  "Easy loop",
  "Threshold 3 x 10 min",
  "Recovery jog",
  "Hills",
];

/**
 * A week's runs that add up to its count and distance, the long run last: on
 * Sunday, or on Wednesday in the week that is not over.
 */
function runListOf(week: VolumeWeek, longKm: number, i: number): WeekRun[] {
  const others = week.runs - 1;
  const each = Math.floor(((week.distanceKm - longKm) / others) * 10) / 10;
  return Array.from({ length: week.runs }, (_, n) => {
    const last = n === others;
    const day = new Date(`${week.weekStarting}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + (last ? (week.inProgress ? 2 : 6) : n));
    return {
      id: last ? `i10000${i + 10}` : `i2000${i + 10}${n}`,
      name: last ? "Long run by the river" : RUN_NAMES[n % RUN_NAMES.length]!,
      date: `${day.toISOString().slice(0, 10)}T06:15:00`,
      km: last
        ? longKm
        : n === 0
          ? Math.round((week.distanceKm - longKm - each * (others - 1)) * 100) /
            100
          : each,
    };
  });
}

/** A week's split and long run, from the arrays above, as the server sends them. */
const effortFields = (
  week: VolumeWeek,
  i: number,
): Pick<WeekSummary, "intensity" | "longRun" | "runList"> => {
  const zones = HR_ZONE_S[i];
  const km = LONG_RUN_KM[i]!;
  return {
    runList: runListOf(week, km, i),
    intensity: zones ? intensitySplit(zones) : null,
    longRun:
      km > 0
        ? {
            km,
            id: `i10000${i + 10}`,
            pct: Math.round((km / week.distanceKm) * 1000) / 10,
          }
        : null,
  };
};

/** The window's split over every week with HR data, and the runs left out of it. */
const windowIntensity = (): Pick<
  TrainingLoadData["totals"],
  "intensity" | "hrZoneRunsLeftOut"
> => {
  const summed = [0, 0, 0, 0, 0];
  let leftOut = 0;
  HR_ZONE_S.forEach((zones, i) => {
    if (!zones) {
      leftOut += volumeWeeks[i]!.runs;
      return;
    }
    zones.forEach((seconds, z) => {
      summed[z]! += seconds;
    });
  });
  return { intensity: intensitySplit(summed), hrZoneRunsLeftOut: leftOut };
};

/** `loadByType` for the given type loads; a type with no load is absent, as the server omits it. */
const byType = (loads: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(loads).filter(([, load]) => load > 0));

/** Whole-body weeks: runs plus rides, load split by type. */
export const mockWeeks: WeekSummary[] = volumeWeeks.map((week, i) => ({
  ...week,
  ...effortFields(week, i),
  load: RUN_LOAD[i]! + RIDE_LOAD[i]!,
  loadByType: byType({ Run: RUN_LOAD[i]!, Ride: RIDE_LOAD[i]! }),
}));

/** The same weeks counting runs only: the rides drop out of load. */
export const mockRunOnlyWeeks: WeekSummary[] = volumeWeeks.map((week, i) => ({
  ...week,
  ...effortFields(week, i),
  load: RUN_LOAD[i]!,
  loadByType: byType({ Run: RUN_LOAD[i]! }),
}));

const layoffWeek = (
  weekStarting: string,
  distanceKm: number,
  trendKm: number | null,
): WeekSummary => ({
  weekStarting,
  runs: distanceKm > 0 ? 5 : 0,
  distanceKm,
  timeHours: distanceKm / 10,
  elevationM: distanceKm * 8,
  trendKm,
  inProgress: trendKm === null,
  warning: false,
  warningReasons: [],
  load: distanceKm * 5,
  loadByType: distanceKm > 0 ? { Run: distanceKm * 5 } : {},
  intensity:
    distanceKm > 0 ? { easyPct: 80, moderatePct: 15, hardPct: 5 } : null,
  longRun:
    distanceKm > 0
      ? { km: 16, id: `i2000${weekStarting.slice(8)}`, pct: 32 }
      : null,
});

/**
 * Two 50 km weeks, then a layoff that is still going on: two empty complete
 * weeks and the current week with no run yet. The server runs the timeline
 * on to the current week, so the bars and the trend line show the layoff.
 */
export const layoffWeeks: WeekSummary[] = [
  layoffWeek("2026-06-01", 50, 50),
  layoffWeek("2026-06-08", 50, 33.33),
  layoffWeek("2026-06-15", 0, 16.67),
  layoffWeek("2026-06-22", 0, 0),
  layoffWeek("2026-06-29", 0, null),
];

/** `trainingAbout` of the server: these come with every call. */
const about = (runOnly: boolean) => [
  `Distance, runs and volume spikes count runs only. Load counts ${runOnly ? "the same runs" : "every sport"}.`,
  "A volume spike is a week over 1.5 times the average distance of the 4 weeks before it, or of 3 when there are no more.",
  "Averages and the trend use complete weeks only.",
];

const averageOf = (all: WeekSummary[]): TrainingLoadData["weeklyAverage"] => {
  const weeks = all.filter((w) => !w.inProgress);
  const perWeek = (sum: number, decimals: number) =>
    Number((sum / weeks.length).toFixed(decimals));
  return {
    weeks: weeks.length,
    distanceKm: perWeek(
      weeks.reduce((sum, w) => sum + w.distanceKm, 0),
      2,
    ),
    runs: perWeek(
      weeks.reduce((sum, w) => sum + w.runs, 0),
      1,
    ),
    load: perWeek(
      weeks.reduce((sum, w) => sum + w.load, 0),
      0,
    ),
  };
};

/** The server's payload shape around a set of weeks. */
const payloadFor = (
  weeks: WeekSummary[],
  scope: Pick<
    TrainingLoadData,
    "runOnly" | "activityTypesIncluded" | "current" | "source"
  >,
): TrainingLoadData => ({
  takeaway: {
    text: "The last 2 complete weeks had 33% less distance than the 2 before. The last volume spike was in the week of 25 May.",
    level: "info",
  },
  notices: [],
  about: about(scope.runOnly),
  weeklyAverage: averageOf(weeks),
  missingLoad: [],
  // 12 complete weeks plus Monday to Wednesday of the current one.
  days: 87,
  startDate: "2026-03-30",
  endDate: "2026-06-24",
  totals: {
    runs: weeks.reduce((sum, w) => sum + w.runs, 0),
    distanceKm:
      Math.round(weeks.reduce((sum, w) => sum + w.distanceKm, 0) * 100) / 100,
    timeHours:
      Math.round(weeks.reduce((sum, w) => sum + w.timeHours, 0) * 100) / 100,
    elevationM: weeks.reduce((sum, w) => sum + w.elevationM, 0),
    load: weeks.reduce((sum, w) => sum + w.load, 0),
    // Every caller passes weeks built from `volumeWeeks`, whose zone
    // seconds the window's split is summed from.
    ...windowIntensity(),
  },
  weeks,
  ...scope,
});

/** Full data payload matching the mock weeks, for App-level stories: whole-body load, CTL/ATL read from intervals.icu. */
export const mockTrainingLoadData: TrainingLoadData = payloadFor(mockWeeks, {
  runOnly: false,
  activityTypesIncluded: ["Ride", "Run"],
  current: { date: "2026-06-24", ctl: 52, atl: 61, tsb: -9 },
  source: "intervals.icu",
});

/** The run-only scope: load over runs, CTL/ATL computed locally. */
export const mockRunOnlyTrainingLoadData: TrainingLoadData = payloadFor(
  mockRunOnlyWeeks,
  {
    runOnly: true,
    activityTypesIncluded: ["Run", "TrailRun", "VirtualRun"],
    current: { date: "2026-06-24", ctl: 41, atl: 47.5, tsb: -6.5 },
    source: "computed",
  },
);

/**
 * The same weeks read as a past window (#80): `newest` was Wednesday
 * 2026-06-24, before today, so the last week is cut off there, partial
 * rather than in progress.
 */
export const mockPastTrainingLoadData: TrainingLoadData = {
  ...mockTrainingLoadData,
  endsToday: false,
  takeaway: {
    text: "The 2 weeks to 21 Jun had 33% less distance than the 2 before. The last volume spike was in the week of 25 May.",
    level: "info",
  },
};

/** The week in progress as if the window ended three weeks earlier. */
const spikeWeeks: WeekSummary[] = [
  ...mockWeeks.slice(0, 9),
  {
    ...mockWeeks.at(-1)!,
    weekStarting: "2026-06-01",
    runList: mockWeeks.at(-1)!.runList!.map((run, i) => ({
      ...run,
      date: `2026-06-0${i + 1}T06:15:00`,
    })),
  },
];

/** The spike is last week's: the card leads with it. */
export const mockSpikeTrainingLoadData: TrainingLoadData = {
  ...payloadFor(spikeWeeks, {
    runOnly: false,
    activityTypesIncluded: ["Ride", "Run"],
    current: { date: "2026-06-03", ctl: 49, atl: 66, tsb: -17 },
    source: "intervals.icu",
  }),
  days: 66,
  endDate: "2026-06-03",
  takeaway: {
    text: "Volume spike in the week of 25 May: 53.5 km is 2.17 times the 24.6 km average of the 4 weeks before.",
    level: "care",
  },
};

/** One ride has no load, and nothing gives a strength session one. */
export const mockMissingLoadData: TrainingLoadData = {
  ...mockTrainingLoadData,
  missingLoad: [
    '1 activity has no training load in intervals.icu and counts as 0: 2026-06-18 "Lunch ride" (i300001, Ride). Load totals that cover it are too low. From that date on, fatigue (ATL) is too low, and so is fitness (CTL) for types that count toward it, by less as time passes.',
  ],
  notices: [
    {
      text: '1 activity has no training load and counts as 0: "Lunch ride" on 18 Jun. Load totals are too low, and from that day on fatigue and fitness too, by less as time passes.',
      level: "care",
    },
  ],
  about: [
    "Activities with no heart rate, pace or power load count as 0: WeightTraining 6.",
    ...about(false),
  ],
  weeks: mockTrainingLoadData.weeks.map((week) =>
    week.weekStarting === "2026-06-15"
      ? {
          ...week,
          warningReasons: [
            'No training load for 2026-06-18 "Lunch ride": the load of this week is too low.',
          ],
        }
      : week,
  ),
};

/** What a server before the card sentences sends. */
export const mockOldTrainingLoadData: TrainingLoadData = (() => {
  const {
    takeaway: _takeaway,
    notices: _notices,
    about: _about,
    weeklyAverage: _average,
    ...old
  } = mockMissingLoadData;
  return {
    ...old,
    weeks: old.weeks.map(({ runList: _runs, ...week }) => week),
  };
})();
