import {
  type CardNotice,
  type CardTakeaway,
  type IntensitySplit,
} from "@intervals-mcp/data";

/** A week's longest run, as get-training-load reports it. */
export interface LongRun {
  km: number;
  /** Activity id, e.g. "i189807578". */
  id: string;
  /** Its share of the week's run distance, 0-100 with one decimal. */
  pct: number;
}

/** One week of training volume, returned by get-training-load-data. */
export interface WeekSummary {
  /** Monday-start week key, YYYY-MM-DD. */
  weekStarting: string;
  runs: number;
  distanceKm: number;
  timeHours: number;
  elevationM: number;
  /**
   * Rolling-average volume for the trend line, in km, over complete weeks.
   * Null for the week in progress, so the line ends at the last complete week.
   */
  trendKm: number | null;
  /**
   * The partial last week: in progress when the window ends today, else cut
   * off at `endDate` (a past window). Its volume is only the days read.
   */
  inProgress?: boolean;
  /** True for a volume spike only. */
  warning: boolean;
  /** The spike reasons, then the week's activities with a missing load. */
  warningReasons: string[];
  /** Sum of icu_training_load over the included types this week. */
  load: number;
  /** `load` split by activity type. */
  loadByType: Record<string, number>;
  /**
   * Easy/moderate/hard share of the week's run HR zone time
   * (`intensitySplit`). Null with no run HR data: unknown, not 0% easy.
   */
  intensity: IntensitySplit | null;
  /** The week's longest run; null for a week with no run distance. */
  longRun: LongRun | null;
  /** The week's runs, oldest first. Absent in older payloads. */
  runList?: WeekRun[];
}

export interface WeekRun {
  id: string | null;
  name: string;
  /** Local start timestamp. */
  date: string;
  km: number;
}

/** Most recent CTL/ATL/TSB, from get-training-load-data. */
export interface TrainingLoadCurrent {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
}

/** Response from the get-training-load-data tool. */
export interface TrainingLoadData {
  /** Calendar days read: whole weeks plus the partial last week, if any. */
  days: number;
  /** First day read (a Monday) and the last (today, or newest), YYYY-MM-DD. */
  startDate?: string;
  endDate?: string;
  /**
   * False for a past window: the partial last week is cut off at `endDate`,
   * not in progress. Absent in older payloads; read as true.
   */
  endsToday?: boolean;
  totals: {
    runs: number;
    distanceKm: number;
    timeHours: number;
    elevationM: number;
    load: number;
    /** Easy/moderate/hard share of the window's run HR zone time; null with no run HR data. */
    intensity: IntensitySplit | null;
    /** Runs left out of `intensity`: no HR zone times, or a different zone count. */
    hrZoneRunsLeftOut: number;
  };
  weeks: WeekSummary[];
  /** Activity types load/loadByType are summed over. */
  activityTypesIncluded: string[];
  /**
   * True when load and CTL/ATL/TSB are run-only rather than whole-body. Volume
   * and spike warnings are run-based either way.
   */
  runOnly: boolean;
  /** Most recent CTL/ATL/TSB; null when there is no wellness to read. */
  current: TrainingLoadCurrent | null;
  /** Where `current` came from: intervals.icu wellness, or computed locally. */
  source: "intervals.icu" | "computed" | null;
  /** Warnings for activities with no training load. Absent in older payloads. */
  missingLoad?: string[];
  // The rest is absent in older payloads.
  /** The card's answer in one sentence; absent also with nothing to say. */
  takeaway?: CardTakeaway;
  /** What changes how the card reads now, such as an activity with no load. */
  notices?: CardNotice[];
  /** What is true of the numbers on every call. */
  about?: string[];
  /** Per complete week; null before the first one. */
  weeklyAverage?: {
    /** Weeks of `distanceKm` and `runs`: from the first one with a run, 0 with none. */
    weeks: number;
    distanceKm: number;
    runs: number;
    /** Over every complete week of the chart. */
    load: number;
  } | null;
}
