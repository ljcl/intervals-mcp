import { type PaceZone } from "@intervals-mcp/data";
import { type CadenceTrendData, type RunSummary } from "../types";

/** ~15 runs over 42 days (6 weeks) with gradual cadence improvement (166→176 spm) */
export const mockRuns: RunSummary[] = [
  {
    id: "i10001",
    name: "Easy 8k",
    date: "2026-01-01",
    distance: 8.1,
    duration: 2640,
    averageCadence: 166,
    averagePace: 5.43,
    type: "Run",
  },
  {
    id: "i10002",
    name: "Recovery Jog",
    date: "2026-01-04",
    distance: 5.2,
    duration: 1820,
    averageCadence: 164,
    averagePace: 5.83,
    type: "Run",
  },
  {
    id: "i10003",
    name: "Tempo Intervals",
    date: "2026-01-07",
    distance: 10.0,
    duration: 2700,
    averageCadence: 172,
    averagePace: 4.5,
    type: "Run",
  },
  {
    id: "i10004",
    name: "Long Run",
    date: "2026-01-11",
    distance: 18.5,
    duration: 6290,
    averageCadence: 168,
    averagePace: 5.67,
    type: "Run",
  },
  {
    id: "i10005",
    name: "Easy 6k",
    date: "2026-01-14",
    distance: 6.0,
    duration: 1980,
    averageCadence: 167,
    averagePace: 5.5,
    type: "Run",
  },
  {
    id: "i10006",
    name: "Threshold Run",
    date: "2026-01-17",
    distance: 8.0,
    duration: 1920,
    averageCadence: 176,
    averagePace: 4.0,
    type: "Run",
  },
  {
    id: "i10007",
    name: "Easy 10k",
    date: "2026-01-20",
    distance: 10.2,
    duration: 3366,
    averageCadence: 168,
    averagePace: 5.5,
    type: "Run",
  },
  {
    id: "i10008",
    name: "Fartlek",
    date: "2026-01-23",
    distance: 9.0,
    duration: 2520,
    averageCadence: 174,
    averagePace: 4.67,
    type: "Run",
  },
  {
    id: "i10009",
    name: "Long Run",
    date: "2026-01-25",
    distance: 21.1,
    duration: 7182,
    averageCadence: 170,
    averagePace: 5.67,
    type: "Run",
  },
  {
    id: "i10010",
    name: "Recovery 5k",
    date: "2026-01-28",
    distance: 5.0,
    duration: 1750,
    averageCadence: 166,
    averagePace: 5.83,
    type: "Run",
  },
  {
    id: "i10011",
    name: "Tempo 8k",
    date: "2026-01-31",
    distance: 8.0,
    duration: 2160,
    averageCadence: 176,
    averagePace: 4.5,
    type: "Run",
  },
  {
    id: "i10012",
    name: "Easy 7k",
    date: "2026-02-03",
    distance: 7.0,
    duration: 2380,
    averageCadence: 170,
    averagePace: 5.67,
    type: "Run",
  },
  {
    id: "i10013",
    name: "Intervals 5x1k",
    date: "2026-02-05",
    distance: 10.5,
    duration: 2520,
    averageCadence: 178,
    averagePace: 4.0,
    type: "Run",
  },
  {
    id: "i10014",
    name: "Long Run",
    date: "2026-02-08",
    distance: 16.0,
    duration: 5280,
    averageCadence: 172,
    averagePace: 5.5,
    type: "Run",
  },
  {
    id: "i10015",
    name: "Easy 6k",
    date: "2026-02-09",
    distance: 6.2,
    duration: 2046,
    averageCadence: 174,
    averagePace: 5.5,
    type: "Run",
  },
];

/**
 * `mockRuns` with a three-week break (8 to 28 Jan), as after an injury: runs
 * either side of it sit 24 days apart, and a time axis must show that as a
 * stretch of empty chart rather than butting the two runs together.
 */
export const runsWithGap: RunSummary[] = mockRuns.filter(
  (r) => r.date < "2026-01-08" || r.date > "2026-01-28",
);

/**
 * Four runs over three days (two on 1 Jan, one each on 2 and 4 Jan). Ticking
 * at each run's x repeated a day's label and left the axis unevenly ticked;
 * the trend's ticks step whole days instead.
 */
export const runsOverThreeDays: RunSummary[] = [
  ...mockRuns.filter((r) => r.date <= "2026-01-04"),
  {
    id: "i10021",
    name: "Shakeout",
    date: "2026-01-01",
    distance: 3.0,
    duration: 1080,
    averageCadence: 172,
    averagePace: 6.0,
    type: "Run",
  },
  {
    id: "i10022",
    name: "Easy 5k",
    date: "2026-01-02",
    distance: 5.0,
    duration: 1650,
    averageCadence: 168,
    averagePace: 5.5,
    type: "Run",
  },
];

/**
 * `mockRuns` where two runs (Recovery Jog, Easy 6k on 14 Jan) recorded no
 * speed: they stay cadence dots, and their tooltip has no pace.
 */
export const runsWithNullPace: RunSummary[] = mockRuns.map((r) =>
  r.id === "i10002" || r.id === "i10005" ? { ...r, averagePace: null } : r,
);

/**
 * `mockRuns` plus a shakeout on 11 Jan, the same day as Long Run: the trend's
 * day axis draws both at one x, so its tooltip must name both whichever dot
 * is hovered.
 */
export const runsWithSameDay: RunSummary[] = [
  ...mockRuns,
  {
    id: "i10020",
    name: "Shakeout",
    date: "2026-01-11",
    distance: 3.0,
    duration: 1080,
    averageCadence: 174,
    averagePace: 6.0,
    type: "Run",
  },
];

/**
 * An athlete's Run pace zones as get-cadence-trend-data sends them: a 4:50
 * /km threshold (3.448 m/s) and intervals.icu's default seven zones,
 * slowest first.
 */
export const athletePaceZones: PaceZone[] = [
  { label: "Zone 1", minPace: 6.2366, maxPace: null },
  { label: "Zone 2", minPace: 5.5112, maxPace: 6.2366 },
  { label: "Zone 3", minPace: 5.1255, maxPace: 5.5112 },
  { label: "Zone 4", minPace: 4.8337, maxPace: 5.1255 },
  { label: "Zone 5a", minPace: 4.6747, maxPace: 4.8337 },
  { label: "Zone 5b", minPace: 4.3352, maxPace: 4.6747 },
  { label: "Zone 5c", minPace: null, maxPace: 4.3352 },
];

const daysLater = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * What a call on the stories' day (3 Mar 2026) returns: newest first, runs in
 * both halves of the six weeks, two on one day, a treadmill run with no speed,
 * the athlete's zones, and runs that the server left out.
 */
export const feed: CadenceTrendData = {
  days: 42,
  activities: [
    ...mockRuns.map((r) => ({ ...r, date: daysLater(r.date, 21) })),
    {
      id: "i10030",
      name: "Treadmill",
      date: "2026-02-19",
      distance: 0,
      duration: 1810,
      averageCadence: 169,
      averagePace: null,
      type: "VirtualRun",
    },
    {
      id: "i10031",
      name: "Shakeout with strides before the long run",
      date: "2026-03-01",
      distance: 3.04,
      duration: 1094,
      averageCadence: 171,
      averagePace: 6,
      type: "Run",
    },
  ].sort((a, b) => b.date.localeCompare(a.date)),
  excludedNoCadence: 2,
  excludedShort: 1,
  noPaceCount: 1,
  paceZones: athletePaceZones,
  paceZoneSource: "athlete",
};

/** The same window from a server that sent only the runs. */
export const oldFeed: CadenceTrendData = {
  days: feed.days,
  activities: feed.activities.filter((r) => r.averagePace !== null),
};

/** Twelve runs in the window, none with cadence. */
export const noCadenceFeed: CadenceTrendData = {
  ...feed,
  activities: [],
  excludedNoCadence: 12,
  excludedShort: 0,
  noPaceCount: 0,
};

export const oneRunFeed: CadenceTrendData = {
  ...feed,
  activities: feed.activities.slice(0, 1),
  excludedNoCadence: 0,
  excludedShort: 0,
  noPaceCount: 0,
};

/** A run in each of the seven zones. */
export const allZonesFeed: CadenceTrendData = {
  ...feed,
  activities: [
    ...feed.activities,
    ...([6.5, 5, 4.75] as const).map((averagePace, i) => ({
      id: `i1004${i}`,
      name: "Progression run",
      date: `2026-02-0${i + 2}`,
      distance: 8,
      duration: Math.round(8 * averagePace * 60),
      averageCadence: 166 + i * 3,
      averagePace,
      type: "Run",
    })),
  ],
};

/** Cadence levels off at the fastest pace, so the fitted line ends above every run. */
export const steepFitFeed: CadenceTrendData = {
  ...oneRunFeed,
  activities: (
    [
      [6.2, 165],
      [6, 166],
      [5.8, 168],
      [5.5, 172],
      [5.2, 175],
      [4.9, 179],
      [4.2, 180],
    ] as const
  ).map(([averagePace, averageCadence], i) => ({
    ...mockRuns[0]!,
    id: `i1010${i}`,
    date: daysLater("2026-02-01", i * 4),
    averagePace,
    averageCadence,
  })),
};
