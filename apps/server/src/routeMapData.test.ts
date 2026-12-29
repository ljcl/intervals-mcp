import { describe, expect, it } from "vitest";
import streamsFixture from "./__fixtures__/intervals/streams.json";
import { round } from "./formatters";
import {
  type IntervalsActivity,
  type IntervalsInterval,
} from "./intervalsClient";
import { type IntervalsStreams } from "./intervalsStreams";
import { cumulativeDistances } from "./mapAnchors";
import {
  buildRouteMapData,
  buildSuggestionsMapData,
  buildTrackMapData,
  MAX_ROUTE_MAP_POINTS,
} from "./routeMapData";
import { type RunSuggestion } from "./routeSuggestions";
import { rawUnitDecimals } from "./streamPrecision";
import { NO_ORS_NOTE, toStructured } from "./tools/suggestRunRoute";

const activity = (
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity =>
  ({
    id: "i189807578",
    name: "Morning Run",
    type: "Run",
    start_date_local: "2026-09-20T06:00:00",
    distance: 10000,
    total_elevation_gain: 96,
    ...overrides,
  }) as IntervalsActivity;

const interval = (overrides: Partial<IntervalsInterval>): IntervalsInterval =>
  ({
    type: "WORK",
    label: null,
    start_time: 0,
    end_time: 10,
    ...overrides,
  }) as IntervalsInterval;

const streams = (overrides: Partial<IntervalsStreams>): IntervalsStreams =>
  ({
    time: [],
    moving: [],
    length: 0,
    ...overrides,
  }) as IntervalsStreams;

describe("buildRouteMapData", () => {
  it("drops samples whose latlng is null from every aligned stream", () => {
    const data = buildRouteMapData(
      activity(),
      streams({
        time: [0, 1, 2, 3],
        latlng: [null, [1, 100], [2, 101], null],
        heartrate: [140, 150, 160, 170],
      }),
      [],
    );

    expect(data.coordinates).toEqual([
      [1, 100],
      [2, 101],
    ]);
    expect(data.streams?.time).toEqual([1, 2]);
    expect(data.streams?.heartrate).toEqual([150, 160]);
    expect(data.start).toEqual([1, 100]);
    expect(data.end).toEqual([2, 101]);
  });

  it("returns empty coordinates and no streams when there is no latlng stream", () => {
    const data = buildRouteMapData(
      activity(),
      streams({ time: [0, 1, 2] }),
      [],
    );

    expect(data.coordinates).toEqual([]);
    expect(data.start).toBeNull();
    expect(data.end).toBeNull();
    expect(data.streams).toBeUndefined();
  });

  it("returns empty coordinates when every latlng sample is null", () => {
    const data = buildRouteMapData(
      activity(),
      streams({ time: [0, 1], latlng: [null, null] }),
      [],
    );

    expect(data.coordinates).toEqual([]);
  });

  it("returns empty coordinates for a stream-less activity (streams: null)", () => {
    const data = buildRouteMapData(activity(), null, []);

    expect(data.coordinates).toEqual([]);
    expect(data.start).toBeNull();
    expect(data.end).toBeNull();
    expect(data.streams).toBeUndefined();
    expect(data.annotations).toBeUndefined();
  });

  it("fills gaps in distance but keeps nulls in other metric streams", () => {
    const data = buildRouteMapData(
      activity(),
      streams({
        time: [0, 1, 2, 3, 4],
        latlng: [
          [0, 0],
          [0, 1],
          [0, 2],
          [0, 3],
          [0, 4],
        ],
        distance: [null, null, 10, 20, null],
        heartrate: [null, 100, null, 110, 120],
      }),
      [],
    );

    expect(data.streams?.distance).toEqual([10, 10, 10, 20, 20]);
    expect(data.streams?.heartrate).toEqual([null, 100, null, 110, 120]);
  });

  it("jointly downsamples to at most MAX_ROUTE_MAP_POINTS and keeps every stream aligned", () => {
    const length = 2500;
    const time = Array.from({ length }, (_, i) => i);
    const latlng: Array<[number, number] | null> = Array.from(
      { length },
      (_, i) => [-33.8568 + i * 0.00001, 151.2153 + i * 0.00001],
    );
    const heartrate = Array.from({ length }, (_, i) =>
      i % 7 === 0 ? null : 120 + (i % 20),
    );

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng, heartrate }),
      [],
    );

    expect(data.coordinates.length).toBeLessThanOrEqual(MAX_ROUTE_MAP_POINTS);
    expect(data.streams?.time).toHaveLength(data.coordinates.length);
    expect(data.streams?.heartrate).toHaveLength(data.coordinates.length);
    for (let i = 1; i < (data.streams?.time?.length ?? 0); i += 1) {
      expect(data.streams!.time![i]!).toBeGreaterThanOrEqual(
        data.streams!.time![i - 1]!,
      );
    }
  });

  it("marks only WORK interval ends, numbered among WORK intervals", () => {
    const time = [0, 1, 2, 3, 4, 5];
    const latlng: Array<[number, number]> = time.map((t) => [0, t]);
    const intervals: IntervalsInterval[] = [
      interval({ type: "WORK", start_time: 0, end_time: 2 }),
      interval({ type: "RECOVERY", start_time: 2, end_time: 3 }),
      interval({ type: "WORK", start_time: 3, end_time: 5 }),
    ];

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng }),
      intervals,
    );

    expect(data.annotations?.laps).toEqual([
      { lapIndex: 1, name: "Lap 1", endIndex: 2 },
      { lapIndex: 2, name: "Lap 2", endIndex: 5 },
    ]);
  });

  it("gives a one-lap run a single finish marker", () => {
    const time = [0, 1, 2, 3];
    const latlng: Array<[number, number]> = time.map((t) => [0, t]);
    const intervals: IntervalsInterval[] = [
      interval({ type: "WORK", start_time: 0, end_time: 3 }),
    ];

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng }),
      intervals,
    );

    expect(data.annotations?.laps).toHaveLength(1);
    expect(data.annotations?.laps?.[0]).toMatchObject({
      lapIndex: 1,
      name: "Lap 1",
      endIndex: 3,
    });
  });

  it("keeps a real label as the marker name instead of 'Lap N'", () => {
    const time = [0, 1, 2];
    const latlng: Array<[number, number]> = time.map((t) => [0, t]);
    const intervals: IntervalsInterval[] = [
      interval({ type: "WORK", label: "Tempo", start_time: 0, end_time: 2 }),
    ];

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng }),
      intervals,
    );

    expect(data.annotations?.laps?.[0]?.name).toBe("Tempo");
  });

  it("lands a WORK-interval marker on the next known sample when its end falls inside a dropped GPS gap", () => {
    const time = [0, 1, 2, 3, 4];
    const latlng: Array<[number, number] | null> = [
      [0, 0],
      [0, 1],
      null,
      [0, 3],
      [0, 4],
    ];
    const intervals: IntervalsInterval[] = [
      interval({ type: "WORK", start_time: 0, end_time: 2 }),
    ];

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng }),
      intervals,
    );

    // The sample at time 2 was dropped for a null latlng, so the
    // downsampled time array is [0, 1, 3, 4]: the marker must land on the
    // next known sample (time 3), not the dropped one.
    expect(data.coordinates).toHaveLength(4);
    expect(data.annotations?.laps?.[0]).toMatchObject({
      lapIndex: 1,
      endIndex: 2,
    });
    expect(data.streams?.time?.[2]).toBe(3);
  });

  it("has no annotations when there are no WORK intervals", () => {
    const time = [0, 1, 2];
    const latlng: Array<[number, number]> = time.map((t) => [0, t]);
    const intervals: IntervalsInterval[] = [
      interval({ type: "RECOVERY", start_time: 0, end_time: 2 }),
    ];

    const data = buildRouteMapData(
      activity(),
      streams({ time, latlng }),
      intervals,
    );

    expect(data.annotations).toBeUndefined();
  });

  it("anchors waypoints on the distance stream and drops out-of-range ones", () => {
    const time = [0, 1, 2];
    const latlng: Array<[number, number]> = [
      [0, 0],
      [0, 1],
      [0, 2],
    ];
    const distance = [0, 5000, 10000];

    const data = buildRouteMapData(
      activity({ distance: 10000 }),
      streams({ time, latlng, distance }),
      [],
      [
        { km: 4, label: "Gel 1", kind: "fuel" },
        { km: 42, label: "Too far", kind: "climb" },
      ],
    );

    expect(data.annotations?.waypoints).toEqual([
      { km: 4, label: "Gel 1", kind: "fuel", index: 1 },
    ]);
    expect(data.waypointWarnings).toHaveLength(1);
    expect(data.waypointWarnings?.[0]).toContain("Too far");
  });

  it("builds a real, sanitized fixture end to end (streams.json)", () => {
    const lat = (
      streamsFixture as Array<{
        type: string;
        data: (number | null)[];
        data2?: (number | null)[];
      }>
    ).find((s) => s.type === "latlng")!;
    const heartrate = (
      streamsFixture as Array<{ type: string; data: (number | null)[] }>
    ).find((s) => s.type === "heartrate")!;
    const time = (
      streamsFixture as Array<{ type: string; data: (number | null)[] }>
    ).find((s) => s.type === "time")!;

    const latlng = lat.data.map((la, i) =>
      la != null && lat.data2![i] != null
        ? ([la, lat.data2![i]] as [number, number])
        : null,
    );

    const data = buildRouteMapData(
      activity(),
      streams({
        time: time.data as number[],
        latlng,
        heartrate: heartrate.data,
      }),
      [],
    );

    const nonNullSamples = latlng.filter((p) => p != null).length;
    expect(data.coordinates).toHaveLength(nonNullSamples);
    expect(data.coordinates[0]).toEqual([-33.8568, 151.2153]);
    expect(data.streams?.heartrate).toHaveLength(nonNullSamples);
  });
});

/** A track with 6-decimal coordinates and long-fraction scalar streams. */
function longFractionTrack(length: number): IntervalsStreams {
  const column = (base: number, step: number) =>
    Array.from({ length }, (_, i) =>
      i % 97 === 0 ? null : base + i * step + 1 / 3,
    );
  return streams({
    time: Array.from({ length }, (_, i) => i + 1 / 7),
    latlng: Array.from({ length }, (_, i): [number, number] => [
      round(-33.856812 + i * 0.000011, 6),
      round(151.215347 + i * 0.000013, 6),
    ]),
    distance: Array.from({ length }, (_, i) => i * 2.876543219),
    altitude: column(80, 0.0031),
    heartrate: column(140, 0.00731),
    watts: column(250, 0.0123),
    velocity_smooth: column(2.9, 0.000123),
    grade_smooth: column(-3, 0.00171),
    length,
  });
}

describe("buildRouteMapData wire precision", () => {
  it("route-map scalar streams carry at most 2 decimals; coordinates keep 5 by design", () => {
    const data = buildRouteMapData(activity(), longFractionTrack(3600), []);

    const columns = Object.entries(data.streams ?? {}) as Array<
      [Parameters<typeof rawUnitDecimals>[0], (number | null)[]]
    >;
    expect(columns).toHaveLength(7);
    const offenders: string[] = [];
    for (const [key, values] of columns) {
      for (const v of values) {
        if (v == null) continue;
        if (round(v, 2) !== v || round(v, rawUnitDecimals(key)) !== v)
          offenders.push(`${key}: ${v}`);
      }
    }
    expect(offenders).toEqual([]);

    // 2 decimals is about 1.1 km, which would make the map useless.
    const points = [...data.coordinates, data.start!, data.end!];
    expect(points.flat().every((v) => round(v, 5) === v)).toBe(true);
    expect(points.flat().some((v) => round(v, 4) !== v)).toBe(true);
  });

  it("takes start and end from the rounded coordinates", () => {
    const track = longFractionTrack(3600);
    const [lat, lng] = track.latlng!.at(-1)!;

    const data = buildRouteMapData(activity(), track, []);

    expect(data.start).toEqual(data.coordinates[0]);
    expect(data.end).toEqual(data.coordinates.at(-1));
    expect(data.end).toEqual([round(lat, 5), round(lng, 5)]);
  });

  it("marks WORK interval ends on the unrounded time", () => {
    // Rounded first, time reads [0, 1, 1, 2], and an interval that ends at
    // 1 s would end at index 1 rather than at 1.2 s, index 2.
    const time = [0, 0.6, 1.2, 1.8];
    const latlng: Array<[number, number]> = time.map((t) => [0, t]);

    const data = buildRouteMapData(activity(), streams({ time, latlng }), [
      interval({ type: "WORK", start_time: 0, end_time: 1 }),
    ]);

    expect(data.streams?.time).toEqual([0, 1, 1, 2]);
    expect(data.annotations?.laps?.[0]?.endIndex).toBe(2);
  });

  it("anchors waypoints on the unrounded distance", () => {
    // Rounded first, 3999.96 m reads 4000 m, and the 4 km waypoint would
    // anchor at index 1 rather than at 4000.04 m, index 2.
    const data = buildRouteMapData(
      activity({ distance: 10000 }),
      streams({
        time: [0, 1, 2, 3],
        latlng: [
          [0, 0],
          [0, 1],
          [0, 2],
          [0, 3],
        ],
        distance: [0, 3999.96, 4000.04, 10000],
      }),
      [],
      [{ km: 4, label: "Gel 1", kind: "fuel" }],
    );

    expect(data.streams?.distance).toEqual([0, 4000, 4000, 10000]);
    expect(data.annotations?.waypoints?.[0]?.index).toBe(2);
  });

  it("leaves the payload of an activity with no track unchanged", () => {
    expect(buildRouteMapData(activity(), null, [])).toEqual({
      source: "activity",
      id: "i189807578",
      name: "Morning Run",
      activityType: "Run",
      distance: 10000,
      elevationGain: 96,
      summary: {
        date: "2026-09-20",
        movingTimeS: null,
        averageSpeedMps: null,
      },
      coordinates: [],
      start: null,
      end: null,
    });
  });

  it("says when and how fast the run was, and leaves an unknown climb null", () => {
    const data = buildRouteMapData(
      activity({ moving_time: 3000, total_elevation_gain: null }),
      null,
      [],
    );

    expect(data.elevationGain).toBeNull();
    expect(data.summary).toEqual({
      date: "2026-09-20",
      movingTimeS: 3000,
      averageSpeedMps: 10000 / 3000,
    });
  });
});

describe("suggestion payloads", () => {
  const coordinates = Array.from({ length: 2500 }, (_, i): [number, number] => [
    37.79 + i * 1e-5,
    -122.39,
  ]);
  const track = {
    coordinates,
    distance: cumulativeDistances(coordinates),
    altitude: coordinates.map((_, i) => 10 + i * 0.01),
  };

  it("downsamples a track into a suggestion payload", () => {
    const data = buildTrackMapData(
      "2026-11-05-1",
      "Easy run: New loop",
      track,
      25,
      [],
    );
    expect(data.source).toBe("suggestion");
    expect(data.coordinates.length).toBeLessThanOrEqual(MAX_ROUTE_MAP_POINTS);
    expect(data.streams?.altitude?.length).toBe(data.coordinates.length);
    expect(data.elevationGain).toBe(25);
  });

  it("marks the hill and each via point on each candidate", () => {
    const run: RunSuggestion = {
      event_id: 1,
      date: "2026-11-05",
      name: "Hill sprints",
      description: null,
      distance_m: 2700,
      distance_source: "event" as const,
      start: {
        label: "Start",
        point: coordinates[0]!,
        source: "argument" as const,
        history_runs: 0,
      },
      end: null,
      via: [
        { label: "The hill", point: coordinates[1200]! },
        { label: "The top", point: coordinates[1500]! },
      ],
      shape: "loop" as const,
      terrain: "hill-repeats" as const,
      prefer: null,
      candidates: [
        {
          kind: "generated" as const,
          activity_id: null,
          name: "New loop",
          date: null,
          shape: "loop" as const,
          distance_m: 2700,
          climb_m: 25,
          path_share: 0.5,
          crossings_per_km: null,
          hill: { start_m: 500, length_m: 120, grade_pct: 6 },
          summary: "via A",
          track,
        },
      ],
      routes_note: null,
      warnings: [],
    };
    const text = () =>
      toStructured({ generation_available: true, warnings: [], runs: [run] })
        .runs[0]!;
    const data = buildSuggestionsMapData(run, text(), []);
    expect(data.candidates[0]!.label).toBe("New loop");
    run.candidates[0]!.score = 72;
    expect(buildSuggestionsMapData(run, text(), []).candidates[0]!.label).toBe(
      "New loop, score 72",
    );
    const kinds = data.candidates[0]!.map.annotations?.waypoints?.map(
      (w) => w.kind,
    );
    expect(kinds).toEqual(expect.arrayContaining(["climb", "custom"]));
    expect(
      data.candidates[0]!.map.annotations?.waypoints?.filter(
        (w) => w.kind === "custom",
      ).map((w) => w.label),
    ).toEqual(["The hill", "The top"]);
  });

  it("gives each candidate the numbers suggest-run-route's text gives", () => {
    const run: RunSuggestion = {
      event_id: 1,
      date: "2026-11-05",
      name: "Easy",
      description: null,
      distance_m: 6000,
      distance_source: "event",
      start: {
        label: "Home",
        point: coordinates[0]!,
        source: "env",
        history_runs: 4,
      },
      end: { label: "Park", point: coordinates.at(-1)! },
      via: [],
      shape: "point-to-point",
      terrain: "any",
      prefer: null,
      routes_note: "Only 1 route: 1 new route was kept.",
      candidates: [
        {
          kind: "generated",
          activity_id: null,
          name: "New route",
          date: null,
          shape: "point-to-point",
          distance_m: 6240.4,
          climb_m: 31.6,
          path_share: 0.624,
          crossings_per_km: 1.4,
          signals_per_km: 0.3,
          main_road_km: 0.8,
          green_share: 0.35,
          score: 81,
          score_breakdown: {
            paths: 20,
            known_lines: null,
            crossings: 10,
            main_roads: 12,
            backtracking: 10,
            green: 8,
            fit: 15,
            waterfront: null,
            recency: 0,
          },
          hill: null,
          notes: ["Crosses a busy road at 2.1 km."],
          summary: "via A",
          track,
        },
      ],
      warnings: [],
    };
    const structured = toStructured({
      generation_available: false,
      warnings: [],
      runs: [run],
    });
    const data = buildSuggestionsMapData(run, structured.runs[0]!, [
      NO_ORS_NOTE,
    ]);
    const [text] = structured.runs[0]!.candidates;
    expect(data).toMatchObject({
      startSource: "HOME_START",
      endLabel: "Park",
      distance_m: 6000,
      routesNote: "Only 1 route: 1 new route was kept.",
      warnings: [NO_ORS_NOTE],
    });
    expect(data.candidates[0]!.notes).toEqual([
      "Crosses a busy road at 2.1 km.",
    ]);
    expect(data.candidates[0]!.stats).toMatchObject({
      distance_m: text!.distance_m,
      distance_diff_m: 240,
      climb_m: 32,
      climb_per_km: text!.climb_per_km,
      path_share: 0.62,
      crossings_per_km: 1.4,
      signals_per_km: 0.3,
      main_road_km: 0.8,
      green_share: 0.35,
      score: 81,
    });
    expect(data.candidates[0]!.stats.losses.length).toBeGreaterThan(0);
    for (const loss of data.candidates[0]!.stats.losses)
      expect(Number.isInteger(loss.points)).toBe(true);
  });
});
