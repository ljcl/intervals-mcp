/**
 * Handler tests for get-aerobic-analysis: dispatch-level, with intervalsClient
 * mocked. The decoupling/EF math itself is covered in aerobicAnalysis.test.ts;
 * these pin the intervals.icu-vs-computed source selection, stream fetch
 * skipping, basis selection, threshold/warm-up resolution, and text shape.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handledNotFound,
  handledRateLimit,
  syntheticStreams,
  withCorrectedAltitude,
  withGaVelocity,
} from "../__fixtures__";
import activityFixture from "../__fixtures__/intervals/activity.json";
import sportSettingsRunFixture from "../__fixtures__/intervals/sport-settings-run.json";
import streamsFixture from "../__fixtures__/intervals/streams.json";
import { ELEVATION_SENSITIVITY } from "../elevationSource";
import {
  getActivity,
  getActivityStreams,
  getSportSettings,
  type IntervalsActivity,
  type IntervalsSportSettings,
  type IntervalsStream,
} from "../intervalsClient";
import { getAerobicAnalysisTool } from "./getAerobicAnalysis";
import { AerobicAnalysisOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityStreams: vi.fn(),
    getSportSettings: vi.fn(),
  };
});

const mockedGetActivity = vi.mocked(getActivity);
const mockedGetActivityStreams = vi.mocked(getActivityStreams);
const mockedGetSportSettings = vi.mocked(getSportSettings);

// The 10 minute fixture streams cannot lose both a warm-up and a cool-down.
const baseActivity = {
  ...activityFixture,
  icu_cooldown_time: 0,
} as unknown as IntervalsActivity;
const baseStreams = streamsFixture as unknown as IntervalsStream[];
const sportSettingsRun =
  sportSettingsRunFixture as unknown as IntervalsSportSettings;

/** 1 Hz synthetic streams with watts, for power-basis tests. */
function powerStreams() {
  const n = 3600;
  const time = Array.from({ length: n }, (_, i) => i);
  return [
    { type: "time", data: time },
    { type: "heartrate", data: time.map(() => 150) },
    { type: "watts", data: time.map(() => 250) },
    { type: "velocity_smooth", data: time.map(() => 3.2) },
  ] as IntervalsStream[];
}

beforeEach(() => {
  mockedGetActivity.mockReset();
  mockedGetActivityStreams.mockReset();
  mockedGetSportSettings.mockReset();
  mockedGetSportSettings.mockResolvedValue(sportSettingsRun);
});

describe("get-aerobic-analysis", () => {
  it("gives a rep session no band, and says why (#582)", async () => {
    const lap = (distance: number, moving_time: number) => ({
      distance,
      moving_time,
      average_speed: distance / moving_time,
    });
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      decoupling: 6.4,
      icu_efficiency_factor: 1.4,
      icu_intervals: [
        lap(2000, 720),
        lap(1000, 240),
        lap(400, 160),
        lap(1000, 240),
        lap(2000, 720),
      ],
    } as never);
    const result = await getAerobicAnalysisTool.execute(
      { id: "i1", includeBreakdown: false },
      "key",
    );
    const text = result.content[0]!.text;
    expect(text).toContain("Decoupling: +6.4%: not judged: a rep session");
    expect(text).toContain("Warning: This is a rep session");
    expect(text).not.toContain("Bands:");

    // A ride's laps can alternate with the terrain, so its band stays.
    const ride = await mockedGetActivity.mock.results[0]!.value;
    mockedGetActivity.mockResolvedValue({ ...ride, type: "Ride" });
    const other = await getAerobicAnalysisTool.execute(
      { id: "i1", includeBreakdown: false },
      "key",
    );
    expect(other.content[0]!.text).toContain("+6.4%: moderate");
  });

  it("gives a time trial no band, and says why (#662)", async () => {
    const lap = (type: string, distance: number, moving_time: number) => ({
      type,
      distance,
      moving_time,
      average_speed: distance / moving_time,
    });
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      decoupling: 6.4,
      icu_efficiency_factor: 1.4,
      icu_intervals: [
        lap("WORK", 1600, 570),
        lap("RECOVERY", 420, 160),
        lap("WORK", 5000, 1330),
        lap("WORK", 1650, 610),
      ],
    } as never);
    const result = await getAerobicAnalysisTool.execute(
      { id: "i1", includeBreakdown: false },
      "key",
    );
    const text = result.content[0]!.text;
    expect(text).toContain("Decoupling: +6.4%: not judged: one hard effort");
    expect(text).toContain("Warning: This run holds one hard effort");
    expect(text).not.toContain("Bands:");
  });

  it("computes from streams on the base fixture (null API decoupling/EF) on the pace basis", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity);
    mockedGetActivityStreams.mockResolvedValue(baseStreams);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "pace", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Aerobic Analysis: Run 1");
    expect(text).toContain("Basis: pace:HR (Pa:Hr)");
    expect(text).toMatch(/\[computed\]/);
    // The caller chose pace: no "missing power stream" warning.
    expect(text).not.toContain("No power stream");

    const structured = result.structuredContent as {
      basis: string;
      decoupling_source: string;
      efficiency_factor_source: string;
      breakdown: unknown;
      intervals_icu: unknown;
    };
    expect(structured.basis).toBe("pace");
    expect(structured.decoupling_source).toBe("computed");
    expect(structured.efficiency_factor_source).toBe("computed");
    expect(structured.breakdown).not.toBeNull();
    expect(structured.intervals_icu).toBeNull();
    expect(AerobicAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );
  });

  it("defaults to the grade-adjusted basis when intervals.icu has no values", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity);
    mockedGetActivityStreams.mockResolvedValue(baseStreams);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const requestedTypes = mockedGetActivityStreams.mock.calls[0]![2];
    for (const type of ["distance", "altitude", "grade_smooth"]) {
      expect(requestedTypes).toContain(type);
    }
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Basis: grade-adjusted pace:HR (GAP:Hr)");
    expect(text).toContain("Normalized grade-adjusted pace:");
    const structured = result.structuredContent as {
      basis: string;
      units: { efficiency_factor: string };
    };
    expect(structured.basis).toBe("gap");
    expect(structured.units.efficiency_factor).toContain("grade-adjusted");
    expect(AerobicAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );
  });

  it("takes intervals.icu's own decoupling/EF when no basis is asked for, labelled with no basis", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      decoupling: 3.2,
      icu_efficiency_factor: 1.45,
    } as IntervalsActivity);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedGetActivityStreams).not.toHaveBeenCalled();

    const structured = result.structuredContent as {
      basis: string | null;
      decoupling_pct: number;
      decoupling_source: string;
      efficiency_factor: number;
      efficiency_factor_source: string;
      breakdown: unknown;
      intervals_icu: { decoupling_pct: number; efficiency_factor: number };
      units: { efficiency_factor: string };
    };
    expect(structured.basis).toBeNull();
    expect(structured.decoupling_pct).toBeCloseTo(3.2, 5);
    expect(structured.decoupling_source).toBe("intervals.icu");
    expect(structured.efficiency_factor).toBeCloseTo(1.45, 5);
    expect(structured.efficiency_factor_source).toBe("intervals.icu");
    expect(structured.intervals_icu).toEqual({
      decoupling_pct: 3.2,
      efficiency_factor: 1.45,
    });
    expect(structured.units.efficiency_factor).toBe("not reported");
    expect(structured.breakdown).toBeNull();
    expect(AerobicAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Basis: not reported (intervals.icu's own values)");
    expect(text).not.toMatch(/Pa:Hr|Pw:Hr|GAP:Hr|W\/beat|m\/min per beat/);
  });

  it.each(["pace", "power", "gap"] as const)(
    "computes an explicitly requested %s basis from streams and keeps intervals.icu's values apart",
    async (basis) => {
      mockedGetActivity.mockResolvedValue({
        ...baseActivity,
        decoupling: 3.2,
        icu_efficiency_factor: 1.45,
      } as IntervalsActivity);
      mockedGetActivityStreams.mockResolvedValue(
        basis === "power" ? powerStreams() : baseStreams,
      );

      const result = await getAerobicAnalysisTool.execute(
        { id: "i189807578", basis, includeBreakdown: false },
        "test-key",
      );

      expect(result.isError).toBeUndefined();
      expect(mockedGetActivityStreams).toHaveBeenCalled();
      const structured = result.structuredContent as {
        basis: string;
        decoupling_pct: number;
        decoupling_source: string;
        efficiency_factor_source: string;
        breakdown: unknown;
        intervals_icu: { decoupling_pct: number; efficiency_factor: number };
      };
      expect(structured.basis).toBe(basis);
      expect(structured.decoupling_source).toBe("computed");
      expect(structured.efficiency_factor_source).toBe("computed");
      expect(structured.breakdown).not.toBeNull();
      expect(structured.intervals_icu).toEqual({
        decoupling_pct: 3.2,
        efficiency_factor: 1.45,
      });

      const text = result.content[0]?.text ?? "";
      // intervals.icu's value sits on its own line, never under the basis.
      expect(text).not.toMatch(/Decoupling: \+3\.2%/);
      expect(text).toContain(
        "intervals.icu's own values (basis and unit not reported, so not comparable with the above): decoupling +3.2%, efficiency factor 1.45.",
      );
    },
  );

  it("computes from streams when includeBreakdown is set, on the grade-adjusted basis", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      decoupling: 3.2,
      icu_efficiency_factor: 1.45,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(baseStreams);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", includeBreakdown: true },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      basis: string;
      decoupling_source: string;
      breakdown: unknown;
      intervals_icu: unknown;
    };
    expect(structured.basis).toBe("gap");
    expect(structured.decoupling_source).toBe("computed");
    expect(structured.breakdown).not.toBeNull();
    expect(structured.intervals_icu).not.toBeNull();
  });

  describe("an out-and-back course at a steady 150 bpm (#74)", () => {
    const outAndBack = (upFirst: boolean) => {
      const up = { metres: 5000, speed: 2.8, gradePct: 1.8, hr: 150 };
      const down = { metres: 5000, speed: 3.4, gradePct: -1.8, hr: 150 };
      return syntheticStreams(upFirst ? [up, down] : [down, up]);
    };

    it.each([
      { label: "uphill first", upFirst: true, rawSign: -1 },
      { label: "downhill first", upFirst: false, rawSign: 1 },
    ])(
      "reads the $label course as about 0% on the gap basis, and as drift on raw pace",
      async ({ upFirst, rawSign }) => {
        mockedGetActivity.mockResolvedValue(baseActivity);
        mockedGetActivityStreams.mockResolvedValue(outAndBack(upFirst));

        const run = async (basis: "gap" | "pace") =>
          (
            await getAerobicAnalysisTool.execute(
              {
                id: "i189807578",
                basis,
                excludeWarmupMinutes: 0,
                includeBreakdown: false,
              },
              "test-key",
            )
          ).structuredContent as { decoupling_pct: number };

        expect(Math.abs((await run("gap")).decoupling_pct)).toBeLessThan(1);
        expect((await run("pace")).decoupling_pct * rawSign).toBeGreaterThan(
          10,
        );
      },
    );
  });

  it("falls back to raw pace, and says so, when the gap basis has no elevation data", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity);
    mockedGetActivityStreams.mockResolvedValue(
      syntheticStreams([{ metres: 8000, speed: 3.2, hr: 150 }], {
        withAltitude: false,
      }),
    );

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "gap", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      basis: string;
      warnings: string[];
    };
    expect(structured.basis).toBe("pace");
    expect(structured.warnings.join(" ")).toContain(
      "grade-adjusted basis is unavailable",
    );
    expect(result.content[0]?.text).toContain("Basis: pace:HR (Pa:Hr)");
  });

  it("analyses the power basis from the watts stream and notes an Apple Watch power estimate", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      device_name: "Watch7,5",
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(powerStreams());

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "power", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Basis: power:HR (Pw:Hr)");
    expect(text).toContain("Apple Watch");
    const structured = result.structuredContent as { basis: string };
    expect(structured.basis).toBe("power");
  });

  it("resolves threshold power from the sport settings ftp when the activity has no icu_ftp", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity);
    mockedGetActivityStreams.mockResolvedValue(powerStreams());
    mockedGetSportSettings.mockResolvedValue({
      ...sportSettingsRun,
      ftp: 300,
    });

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "power", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      threshold_power_w: number | null;
      intensity_factor: number | null;
    };
    expect(structured.threshold_power_w).toBe(300);
    expect(structured.intensity_factor).toBeCloseTo(250 / 300, 3);
  });

  it("prefers the activity's icu_ftp over the sport settings ftp (#300)", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      icu_ftp: 280,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(powerStreams());
    mockedGetSportSettings.mockResolvedValue({ ...sportSettingsRun, ftp: 300 });

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "power", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      threshold_power_w: number | null;
    };
    expect(structured.threshold_power_w).toBe(280);
  });

  describe("on a ride (#300)", () => {
    const ride = {
      ...baseActivity,
      type: "Ride",
      icu_ftp: 250,
      icu_warmup_time: 0,
      stream_types: ["time", "heartrate", "watts", "velocity_smooth"],
    } as IntervalsActivity;

    it("defaults to the power basis with the ride's own FTP and sport settings", async () => {
      mockedGetActivity.mockResolvedValue(ride);
      mockedGetActivityStreams.mockResolvedValue(powerStreams());
      mockedGetSportSettings.mockResolvedValue({
        ...sportSettingsRun,
        ftp: 300,
      });

      const result = await getAerobicAnalysisTool.execute(
        { id: "i189807578", includeBreakdown: false },
        "test-key",
      );

      expect(result.isError).toBeUndefined();
      expect(mockedGetSportSettings).toHaveBeenCalledWith("test-key", "Ride");
      const structured = result.structuredContent as {
        basis: string;
        threshold_power_w: number | null;
        intensity_factor: number | null;
      };
      expect(structured.basis).toBe("power");
      expect(structured.threshold_power_w).toBe(250);
      expect(structured.intensity_factor).toBe(1);
      expect(result.content[0]?.text).toContain("(threshold 250 W)");
    });

    it("uses raw pace, never GAP, without a power stream", async () => {
      mockedGetActivity.mockResolvedValue({
        ...ride,
        stream_types: ["time", "heartrate", "velocity_smooth"],
      } as IntervalsActivity);
      mockedGetActivityStreams.mockResolvedValue(baseStreams);

      const result = await getAerobicAnalysisTool.execute(
        { id: "i189807578", includeBreakdown: false },
        "test-key",
      );

      expect(result.isError).toBeUndefined();
      expect((result.structuredContent as { basis: string }).basis).toBe(
        "pace",
      );
      const text = result.content[0]?.text ?? "";
      expect(text).toContain("Basis: pace:HR (Pa:Hr)");
      expect(text).not.toContain("grade-adjusted");
      expect(text).not.toContain("No elevation data");
    });

    it("answers a gap request on raw pace, and says why", async () => {
      mockedGetActivity.mockResolvedValue(ride);
      mockedGetActivityStreams.mockResolvedValue(powerStreams());

      const result = await getAerobicAnalysisTool.execute(
        { id: "i189807578", basis: "gap", includeBreakdown: false },
        "test-key",
      );

      expect((result.structuredContent as { basis: string }).basis).toBe(
        "pace",
      );
      expect(result.content[0]?.text).toContain(
        "Warning: Grade-adjusted pace is a running model, so this Ride uses raw pace.",
      );
    });
  });

  it("warns when no threshold power is configured anywhere", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity); // icu_ftp: null
    mockedGetActivityStreams.mockResolvedValue(powerStreams());
    mockedGetSportSettings.mockResolvedValue(sportSettingsRun); // ftp: null

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "power", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain("No threshold power is set");
    const structured = result.structuredContent as {
      intensity_factor: number | null;
    };
    expect(structured.intensity_factor).toBeNull();
  });

  it("uses the activity's icu_warmup_time as the default warm-up exclusion", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      icu_warmup_time: 120,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(baseStreams);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "pace", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      breakdown: { excluded_warmup_minutes: number } | null;
    };
    expect(
      structured.breakdown?.excluded_warmup_minutes,
    ).toBeGreaterThanOrEqual(2);
  });

  describe("cool-down exclusion (#296)", () => {
    const cooldownMinutes = async (
      activity: Partial<IntervalsActivity>,
      settings: Partial<IntervalsSportSettings>,
      input: { excludeCooldownMinutes?: number } = {},
    ) => {
      mockedGetActivity.mockResolvedValue({
        ...baseActivity,
        ...activity,
      } as IntervalsActivity);
      mockedGetSportSettings.mockResolvedValue({
        ...sportSettingsRun,
        ...settings,
      } as IntervalsSportSettings);
      mockedGetActivityStreams.mockResolvedValue(powerStreams());
      const result = await getAerobicAnalysisTool.execute(
        { id: "i189807578", basis: "power", includeBreakdown: false, ...input },
        "test-key",
      );
      const structured = result.structuredContent as {
        breakdown: { excluded_cooldown_minutes: number };
      };
      return {
        minutes: structured.breakdown.excluded_cooldown_minutes,
        text: result.content[0]?.text ?? "",
      };
    };

    it("resolves the activity's icu_cooldown_time, then the settings' cooldown_time, then 5 minutes", async () => {
      const fromActivity = await cooldownMinutes(
        { icu_cooldown_time: 120 },
        { cooldown_time: 180 },
      );
      expect(fromActivity.minutes).toBe(2);
      expect(fromActivity.text).toContain("2 min cool-down");

      expect(
        (
          await cooldownMinutes(
            { icu_cooldown_time: null },
            { cooldown_time: 180 },
          )
        ).minutes,
      ).toBe(3);
      expect(
        (
          await cooldownMinutes(
            { icu_cooldown_time: null },
            { cooldown_time: null },
          )
        ).minutes,
      ).toBe(5);
    });

    it("lets excludeCooldownMinutes override the defaults", async () => {
      const { minutes } = await cooldownMinutes(
        { icu_cooldown_time: 120 },
        { cooldown_time: 180 },
        { excludeCooldownMinutes: 10 },
      );
      expect(minutes).toBe(10);
    });
  });

  it("errors cleanly for an activity with no recorded streams", async () => {
    mockedGetActivity.mockResolvedValue({
      ...baseActivity,
      name: "Manual Yoga",
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue([]);

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "pace", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Manual Yoga");
  });

  it("reports an exhausted rate limit instead of a generic failure", async () => {
    mockedGetActivity.mockResolvedValue(baseActivity);
    mockedGetActivityStreams.mockRejectedValue(
      handledRateLimit("getActivityStreams for ID i189807578"),
    );

    const result = await getAerobicAnalysisTool.execute(
      { id: "i189807578", basis: "pace", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Rate limit");
  });

  it("returns not-found text when the activity does not exist", async () => {
    mockedGetActivity.mockRejectedValue(
      handledNotFound("getActivity for ID i999"),
    );

    const result = await getAerobicAnalysisTool.execute(
      { id: "i999", basis: "pace", includeBreakdown: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("not found");
  });

  it("accepts excludeWarmupMinutes at the 0-120 bounds and rejects outside them", () => {
    const parse = (excludeWarmupMinutes: number) =>
      getAerobicAnalysisTool.inputSchema.safeParse({
        id: "i189807578",
        excludeWarmupMinutes,
      });

    expect(parse(0).success).toBe(true);
    expect(parse(120).success).toBe(true);
    expect(parse(-1).success).toBe(false);
    expect(parse(121).success).toBe(false);
  });

  it("accepts excludeCooldownMinutes at the 0-120 bounds and rejects outside them", () => {
    const parse = (excludeCooldownMinutes: number) =>
      getAerobicAnalysisTool.inputSchema.safeParse({
        id: "i189807578",
        excludeCooldownMinutes,
      });

    expect(parse(0).success).toBe(true);
    expect(parse(120).success).toBe(true);
    expect(parse(-1).success).toBe(false);
    expect(parse(121).success).toBe(false);
  });

  describe("elevation source on the gap basis", () => {
    // Uphill first at a steady 150 bpm: about 0% on the true grade. The
    // corrected stream here is flat (scale 0), so reading it leaves the
    // raw-pace drift in place.
    const streams = withCorrectedAltitude(
      syntheticStreams([
        { metres: 5000, speed: 2.8, gradePct: 1.8, hr: 150 },
        { metres: 5000, speed: 3.4, gradePct: -1.8, hr: 150 },
      ]),
      0,
    );
    type SourceResult = {
      elevation_gain_m: number | null;
      decoupling_pct: number;
      first_half_gap_pace_min_per_km: string | null;
      second_half_gap_pace_min_per_km: string | null;
      efficiency_factor: number;
    };
    type Structured = {
      basis: string;
      decoupling_pct: number;
      decoupling_source: string;
      efficiency_factor: number;
      elevation_source: string | null;
      elevation_note: string | null;
      warnings: string[];
      elevation_comparison: {
        corrected: SourceResult | null;
        barometric: SourceResult | null;
        decoupling_difference_pts: number | null;
        note: string | null;
        sensitivity_warning: string | null;
      } | null;
    };
    const run = async (
      args: {
        basis?: "gap" | "pace";
        elevationSource?: "corrected" | "barometric" | "both";
      },
      activity: IntervalsActivity = baseActivity,
    ) => {
      mockedGetActivity.mockResolvedValue(activity);
      mockedGetActivityStreams.mockResolvedValue(streams);
      const result = await getAerobicAnalysisTool.execute(
        {
          id: "i189807578",
          basis: "gap",
          excludeWarmupMinutes: 0,
          includeBreakdown: false,
          ...args,
        },
        "test-key",
      );
      expect(result.isError).toBeUndefined();
      const structured = result.structuredContent as Structured;
      expect(AerobicAnalysisOutputSchema.safeParse(structured).success).toBe(
        true,
      );
      return { structured, text: result.content[0]?.text ?? "" };
    };

    it("reads the recorded altitude by default when the corrected one is far off (#682)", async () => {
      const { structured, text } = await run({});

      expect(structured.elevation_source).toBe("barometric");
      expect(structured.elevation_note).toContain("too far apart");
      expect(Math.abs(structured.decoupling_pct)).toBeLessThan(1);
      expect(text).toContain("too far apart to trust the correction");
    });

    it("reads the corrected stream when asked for it", async () => {
      const { structured, text } = await run({ elevationSource: "corrected" });

      expect(structured.elevation_source).toBe("corrected");
      expect(structured.elevation_note).toBeNull();
      expect(Math.abs(structured.decoupling_pct)).toBeGreaterThan(10);
      expect(text).toContain("Elevation source: corrected");
    });

    it("reads the recorded altitude when elevationSource is barometric", async () => {
      const { structured } = await run({ elevationSource: "barometric" });

      expect(structured.elevation_source).toBe("barometric");
      expect(structured.elevation_note).toBeNull();
      expect(Math.abs(structured.decoupling_pct)).toBeLessThan(1);
    });

    it("falls back, and says so, when the activity has correction off", async () => {
      const { structured, text } = await run(
        {},
        { ...baseActivity, use_elevation_correction: false },
      );

      expect(structured.elevation_source).toBe("barometric");
      expect(structured.elevation_note).toContain("correction is off");
      expect(Math.abs(structured.decoupling_pct)).toBeLessThan(1);
      expect(text).toContain("correction is off");
    });

    it("puts both sources side by side and warns when decoupling differs a lot", async () => {
      const { structured, text } = await run({ elevationSource: "both" });
      const barometricOnly = await run({ elevationSource: "barometric" });
      const correctedOnly = await run({ elevationSource: "corrected" });
      const comparison = structured.elevation_comparison;

      // The headline is what a call without elevationSource gives.
      expect(structured.elevation_source).toBe("barometric");
      expect(comparison?.corrected).toEqual({
        elevation_gain_m: 0,
        decoupling_pct: correctedOnly.structured.decoupling_pct,
        first_half_gap_pace_min_per_km: expect.stringMatching(/^\d+:\d\d$/),
        second_half_gap_pace_min_per_km: expect.stringMatching(/^\d+:\d\d$/),
        efficiency_factor: correctedOnly.structured.efficiency_factor,
      });
      expect(comparison?.barometric?.decoupling_pct).toBe(
        barometricOnly.structured.decoupling_pct,
      );
      expect(comparison?.barometric?.elevation_gain_m).toBeGreaterThan(0);
      expect(comparison?.decoupling_difference_pts).toBeGreaterThan(
        ELEVATION_SENSITIVITY.decouplingPts,
      );
      expect(comparison?.note).toBeNull();
      expect(comparison?.sensitivity_warning).toMatch(
        /^Decoupling differs by [\d.]+ points between elevation sources .*Do not trust the GAP-based result for this run\.$/,
      );
      expect(structured.warnings).toContain(comparison?.sensitivity_warning);
      expect(text).toMatch(/Gain: corrected \+0 m, barometric \+\d+ m/);
      expect(text).toContain("By elevation source (gap basis):");
      expect(text).toMatch(/corrected: +decoupling [+-]?[\d.]+%, GAP /);
    });

    it("computes from streams for both even when intervals.icu has its own values", async () => {
      const activity = {
        ...baseActivity,
        decoupling: 3.1,
        icu_efficiency_factor: 1.2,
      } as IntervalsActivity;
      const { structured } = await run(
        { basis: undefined, elevationSource: "both" },
        activity,
      );

      expect(structured.basis).toBe("gap");
      expect(structured.decoupling_source).toBe("computed");
      expect(structured.elevation_comparison?.corrected).not.toBeNull();
    });

    it("gives the barometric result, not an error, when both is asked without a corrected stream", async () => {
      const { structured, text } = await run(
        { elevationSource: "both" },
        { ...baseActivity, use_elevation_correction: false },
      );
      const comparison = structured.elevation_comparison;

      expect(structured.elevation_source).toBe("barometric");
      expect(comparison?.corrected).toBeNull();
      expect(comparison?.barometric?.decoupling_pct).toBe(
        structured.decoupling_pct,
      );
      expect(comparison?.decoupling_difference_pts).toBeNull();
      expect(comparison?.sensitivity_warning).toBeNull();
      expect(comparison?.note).toContain(
        "corrected elevation stream is not available (elevation correction is off",
      );
      expect(text).toContain("corrected:  not available");
    });

    it("says both has nothing to compare off the gap basis", async () => {
      const { structured } = await run({
        basis: "pace",
        elevationSource: "both",
      });

      expect(structured.elevation_comparison).toBeNull();
      expect(structured.warnings).toContain(
        'elevationSource "both" compares the gap basis only; this uses the pace basis, which read no elevation.',
      );
    });

    it("reports no elevation source on the pace basis", async () => {
      const { structured, text } = await run({ basis: "pace" });

      expect(structured.basis).toBe("pace");
      expect(structured.elevation_source).toBeNull();
      expect(text).not.toContain("Elevation source");
    });
  });
});

describe("get-aerobic-analysis GAP model (#508)", () => {
  type Structured = {
    basis: string | null;
    gap_model: string | null;
    gap_note: string | null;
    elevation_source: string | null;
    efficiency_factor: number | null;
  };
  // A steady course: constant speed and HR, so the efficiency factor on the
  // gap basis is the GAP speed in m/min over HR.
  const steady = () =>
    withCorrectedAltitude(
      syntheticStreams([{ metres: 8000, speed: 3.2, gradePct: 2, hr: 150 }]),
      1.2,
    );
  const run = async (args: Record<string, unknown> = {}) => {
    const result = await getAerobicAnalysisTool.execute(
      {
        id: "i189807578",
        basis: "gap",
        excludeWarmupMinutes: 0,
        includeBreakdown: false,
        ...args,
      },
      "test-key",
    );
    return {
      text: result.content[0]?.text ?? "",
      structured: result.structuredContent as Structured,
    };
  };

  beforeEach(() => {
    mockedGetActivity.mockResolvedValue({
      ...(activityFixture as unknown as IntervalsActivity),
      gap_model: "STRAVA_RUN",
      use_elevation_correction: true,
    } as IntervalsActivity);
  });

  it("computes the gap basis from intervals.icu's GAP speed", async () => {
    mockedGetActivityStreams.mockResolvedValue(withGaVelocity(steady(), 4));

    const { text, structured } = await run();

    expect(structured.basis).toBe("gap");
    expect(structured.gap_model).toBe("strava");
    expect(structured.gap_note).toBeNull();
    expect(structured.elevation_source).toBe("corrected");
    expect(structured.efficiency_factor).toBeCloseTo((4 * 60) / 150, 2);
    expect(text).toContain(
      "GAP model: Strava (the intervals.icu number for this activity)",
    );
    expect(AerobicAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );
  });

  it("names Minetti and the reason on the recorded altitude", async () => {
    mockedGetActivityStreams.mockResolvedValue(withGaVelocity(steady(), 4));

    const { text, structured } = await run({ elevationSource: "barometric" });

    expect(structured.gap_model).toBe("minetti");
    expect(structured.gap_note).toContain("corrected elevation");
    expect(structured.efficiency_factor).not.toBeCloseTo((4 * 60) / 150, 2);
    expect(text).toContain("GAP model: Minetti (computed here from grade).");
  });

  it("has no model on the pace basis", async () => {
    mockedGetActivityStreams.mockResolvedValue(withGaVelocity(steady(), 4));

    const { text, structured } = await run({ basis: "pace" });

    expect(structured.basis).toBe("pace");
    expect(structured.gap_model).toBeNull();
    expect(structured.gap_note).toBeNull();
    expect(text).not.toContain("GAP model:");
  });
});
