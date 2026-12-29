import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound, handledRateLimit } from "../__fixtures__/errors";
import {
  getActivity,
  getAthletePaceCurves,
  type IntervalsActivity,
  type IntervalsAthletePaceCurves,
  listActivities,
} from "../intervalsClient";
import { checkRacePredictionsTool } from "./checkRacePredictions";
import { type CheckRacePredictionsOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async () => ({
  ...(await vi.importActual<typeof import("../intervalsClient")>(
    "../intervalsClient",
  )),
  getActivity: vi.fn(),
  getAthletePaceCurves: vi.fn(),
  listActivities: vi.fn(),
}));

const race = (
  id: string,
  date: string,
  seconds: number,
  overrides: Partial<IntervalsActivity> = {},
) =>
  ({
    id,
    name: `Race ${id}`,
    start_date_local: `${date}T07:00:00`,
    type: "Run",
    distance: 10000,
    moving_time: seconds,
    elapsed_time: seconds,
    total_elevation_gain: 120,
    average_temp: 24,
    race: true,
    ...overrides,
  }) as IntervalsActivity;

/** A 5 km in 1400 s, ten days into any window asked for: 10 km in 2919 s. */
beforeEach(() => {
  vi.mocked(getActivity).mockReset();
  vi.mocked(listActivities).mockReset().mockResolvedValue([]);
  vi.mocked(getAthletePaceCurves)
    .mockReset()
    .mockImplementation(async (_key, { curves }) => {
      const recent = curves[1]!.split(".");
      return {
        list: curves.map((id) => ({
          id,
          distance: [5000],
          values: [1400],
          activity_id: ["i5"],
        })),
        activities: {
          i5: { name: "Hard 5", start_date_local: `${recent[2]}T07:00:00` },
        },
      } as unknown as IntervalsAthletePaceCurves;
    });
});

async function check(args: { activityIds?: string[]; days?: number } = {}) {
  const result = await checkRacePredictionsTool.execute(args, "key");
  return {
    text: result.content[0]!.text,
    isError: (result as { isError?: boolean }).isError,
    data: (result as { structuredContent?: unknown }).structuredContent as
      | ReturnType<typeof CheckRacePredictionsOutputSchema.parse>
      | undefined,
  };
}

describe("check-race-predictions", () => {
  it("sets each marked race against its prediction, with climb and heat", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      race("i3", "2026-06-01", 3100),
      race("i2", "2026-03-01", 2919),
      race("i1", "2025-12-01", 2800),
    ]);
    const { text, data } = await check();
    expect(data!.races.map((r) => r.difference_seconds)).toEqual([
      181, 0, -119,
    ]);
    expect(text).toContain(
      "Predicted 48:39 (from 48:39 for 10 km), ran 51:40: 3:01 slower than predicted, +6.2%",
    );
    expect(text).toContain("ran 48:39: as predicted");
    expect(text).toContain("does not know: 120 m of climb, 24 °C");
    expect(data!.summary).toMatchObject({
      races: 3,
      slower_than_predicted: 1,
      faster_than_predicted: 1,
    });
    expect(vi.mocked(getAthletePaceCurves).mock.calls[0]![1].curves).toEqual([
      "r.2000-01-01.2026-05-31",
      "r.2026-03-03.2026-05-31",
    ]);
  });

  it("says that fewer than 3 races are too few to judge", async () => {
    vi.mocked(getActivity).mockResolvedValue(
      race("i1", "2026-06-01", 3000, { race: false }),
    );
    const { text, data } = await check({ activityIds: ["i1", "i1"] });
    expect(vi.mocked(getActivity)).toHaveBeenCalledTimes(1);
    expect(data).toMatchObject({ judged: 1, summary: null });
    expect(text).toContain("not marked as a race [i1]");
    expect(text).toContain("1 race with a prediction: too few to judge");
  });

  it("checks given races with the marked ones, each once", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      race("i3", "2026-06-01", 3100),
      race("i2", "2026-03-01", 2919),
    ]);
    vi.mocked(getActivity).mockResolvedValue(
      race("i1", "2025-12-01", 2919, { race: false }),
    );
    const { data } = await check({ activityIds: ["i1", "1"] });
    expect(data!.races.map((r) => r.id)).toEqual(["i3", "i2", "i1"]);
    expect(data!.summary!.races).toBe(3);
  });

  it("names no direction for an average of zero", async () => {
    vi.mocked(listActivities).mockResolvedValue(
      [2919, 2918, 2919].map((s, i) => race(`i${i}`, `2026-0${i + 1}-01`, s)),
    );
    const { text } = await check();
    expect(text).toContain("the result was as predicted on average");
  });

  it("gives the reasons behind the confidence, and names a marked race it cannot check", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      race("i1", "2026-06-01", 3000),
      race("i2", "2026-05-01", 300, { distance: 1000, name: "Mile dash" }),
    ]);
    const { text, data } = await check();
    const notes = data!.races[0]!.confidence_notes;
    expect(notes.length).toBeGreaterThan(0);
    expect(text).toContain(notes[0]);
    expect(text).toContain("Not checked: Mile dash (i2).");
  });

  it("offers unmarked runs to ask about, and judges none", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      race("i9", "2026-06-01", 2700, { race: false }),
      race("i8", "2026-05-01", 2700, { source: "STRAVA" }),
    ]);
    const { text, data } = await check();
    expect(data).toMatchObject({ races: [], candidate_count: 1 });
    expect(data!.candidates[0]!.id).toBe("i9");
    expect(getAthletePaceCurves).not.toHaveBeenCalled();
    expect(text).toContain("Ask which were races");
    expect(text).toContain("1 activity synced from Strava is left out");
  });

  it("warns about stops, laps that look like reps, and what it cannot check", async () => {
    vi.mocked(getActivity)
      .mockResolvedValueOnce(
        race("i1", "2026-06-01", 3000, {
          elapsed_time: 3300,
          interval_summary: ["6x 2m0s 170bpm"],
        }),
      )
      .mockResolvedValueOnce(race("i2", "2026-05-01", 900, { type: "Ride" }));
    const { text, data } = await check({ activityIds: ["i1", "i2"] });
    expect(data!.races).toHaveLength(1);
    expect(data!.races[0]!.time_seconds).toBe(3300);
    expect(text).toContain("includes 5:00 of stops");
    expect(text).toContain("look like a session with repetitions");
    expect(text).toContain("Not checked: Race i2 (i2).");
  });

  it("keeps a race with no earlier effort, without a prediction", async () => {
    vi.mocked(getAthletePaceCurves).mockResolvedValue({
      list: [
        {
          id: "r.2000-01-01.2026-05-31",
          distance: [],
          values: [],
          activity_id: [],
        },
      ],
      activities: {},
    } as unknown as IntervalsAthletePaceCurves);
    vi.mocked(listActivities).mockResolvedValue([
      race("i1", "2026-06-01", 3000),
    ]);
    const { text, data } = await check();
    expect(data).toMatchObject({ judged: 0 });
    expect(data!.races[0]!.predicted_seconds).toBeNull();
    expect(text).toContain("No prediction: no run of 1.5 km or more");
  });

  it("checks the newest 10 marked races and says so", async () => {
    vi.mocked(listActivities).mockResolvedValue(
      Array.from({ length: 12 }, (_, i) =>
        race(`i${i}`, `2026-06-${String(28 - i)}`, 3000),
      ),
    );
    const { text, data } = await check();
    expect(data!.races).toHaveLength(10);
    expect(text).toContain("10 of 12 races are checked");
  });

  it("names the ids on a 404 and passes a rate limit on", async () => {
    vi.mocked(getActivity).mockRejectedValue(
      handledNotFound("getActivity for ID i1"),
    );
    const missing = await check({ activityIds: ["i1"] });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("One of activityIds was not found");
    vi.mocked(listActivities).mockRejectedValue(
      handledRateLimit("listActivities"),
    );
    expect((await check()).isError).toBe(true);
  });
});
