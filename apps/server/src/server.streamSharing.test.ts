/**
 * One streams read (#71) and one detail read (#322) per activity across
 * tools and apps, counted at the wire. The real FetchClient runs with its
 * cache and in-flight map, so these tests pin what a chat really costs
 * intervals.icu: every stream read asks for the one superset URL
 * (`loadIntervalsStreams`), and every detail read for the one
 * `?intervals=true` URL (`getActivity`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFitFile } from "./__fixtures__/fitFile";
import activityHilly from "./__fixtures__/intervals/activity-hilly.json";
import activityMultilap from "./__fixtures__/intervals/activity-multilap.json";
import multilapIntervals from "./__fixtures__/intervals/activity-multilap-intervals.json";
import sportSettingsRun from "./__fixtures__/intervals/sport-settings-run.json";
import streamsHilly from "./__fixtures__/intervals/streams-hilly.json";
import streamsMultilap from "./__fixtures__/intervals/streams-multilap.json";
import { intervalsApi } from "./fetchClient";

// A real FetchClient with the production cache policy, no pacing and an
// instant sleep, so the counts below are the requests production would send.
vi.mock("./fetchClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./fetchClient")>();
  return {
    ...actual,
    intervalsApi: new actual.FetchClient("https://intervals.icu/api/v1", {
      sleep: async () => {},
      countsForCall: true,
      cache: { ttlForPath: actual.intervalsCacheTtl },
    }),
  };
});

vi.mock("./config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./config")>();
  return { ...actual, getIntervalsApiKey: vi.fn(() => "test-key") };
});

const { dispatchToolCall } = await import("./server");

const MULTILAP_ID = "i189757183";
const HILLY_ID = "i189757207";

/** What the fake intervals.icu serves for each activity id. */
const ACTIVITIES: Record<
  string,
  {
    activity: { name?: string | null; icu_cooldown_time?: number };
    intervals: { icu_intervals: unknown[]; icu_groups: unknown[] };
    streams: unknown;
  }
> = {
  [MULTILAP_ID]: {
    // The 10 minute streams cannot lose a warm-up and a cool-down.
    activity: { ...activityMultilap, icu_cooldown_time: 0 },
    intervals: multilapIntervals,
    streams: streamsMultilap,
  },
  [HILLY_ID]: {
    activity: { ...activityHilly, icu_cooldown_time: 0 },
    intervals: { icu_intervals: [], icu_groups: [] },
    streams: streamsHilly,
  },
};

interface WireRequest {
  method: string;
  url: URL;
}

/** Every request that reached the fake fetch, in order. */
let wire: WireRequest[] = [];
/** Requests the router does not know; each test expects none. */
let unrouted: string[] = [];
/** Names written by update-activity, served by later reads. */
let renamed = new Map<string, string>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function activityBody(id: string, withIntervals: boolean): unknown {
  const entry = ACTIVITIES[id]!;
  const name = renamed.get(id) ?? entry.activity.name;
  return withIntervals
    ? {
        ...entry.activity,
        name,
        icu_intervals: entry.intervals.icu_intervals,
        icu_groups: entry.intervals.icu_groups,
      }
    : { ...entry.activity, name };
}

async function router(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  wire.push({ method, url });
  const path = url.pathname.replace(/^\/api\/v1/, "");

  const detail = /^\/activity\/(i\d+)$/.exec(path);
  if (detail && detail[1]! in ACTIVITIES) {
    const id = detail[1]!;
    if (method === "PUT") {
      const patch = JSON.parse(String(init?.body)) as { name?: string };
      if (patch.name !== undefined) renamed.set(id, patch.name);
      return json(activityBody(id, false));
    }
    return json(activityBody(id, url.searchParams.get("intervals") === "true"));
  }

  const streams = /^\/activity\/(i\d+)\/streams\.json$/.exec(path);
  if (streams && streams[1]! in ACTIVITIES) {
    return json(ACTIVITIES[streams[1]!]!.streams);
  }

  // The original file, read for its weather: a FIT file with no humidity.
  const file = /^\/activity\/(i\d+)\/file$/.exec(path);
  if (file && file[1]! in ACTIVITIES) {
    return new Response(new Blob([buildFitFile([]) as BlobPart]), {
      headers: { "content-type": "application/octet-stream" },
    });
  }

  if (/^\/athlete\/[^/]+\/sport-settings\/Run$/.test(path)) {
    return json(sportSettingsRun);
  }

  unrouted.push(`${method} ${url.pathname}${url.search}`);
  return json({ status: 404, error: "Not Found" }, 404);
}

const streamReads = () =>
  wire.filter(({ url }) => url.pathname.includes("/streams.json"));

/** GETs of `/activity/{id}` itself, not its sub-resources. */
const detailReads = (id: string) =>
  wire.filter(
    ({ method, url }) =>
      method === "GET" && url.pathname === `/api/v1/activity/${id}`,
  );

/**
 * Every tool and app that reads one activity's streams: the chart view and
 * its data tool, the four analysis tools (aerobic on its default basis, then
 * on pace), the route map and get-activity-streams.
 */
const ONE_ACTIVITY_CALLS: Array<[string, Record<string, unknown>]> = [
  ["get-activity-streams-raw", { id: MULTILAP_ID }],
  ["view-activity-chart", { id: MULTILAP_ID }],
  ["get-hill-analysis", { id: MULTILAP_ID }],
  ["get-split-analysis", { id: MULTILAP_ID }],
  ["get-interval-analysis", { id: MULTILAP_ID }],
  ["get-aerobic-analysis", { id: MULTILAP_ID }],
  ["get-aerobic-analysis", { id: MULTILAP_ID, basis: "pace" }],
  ["get-route-map-data", { id: MULTILAP_ID }],
  ["get-activity-streams", { id: MULTILAP_ID }],
];

async function dispatchInSequence(
  calls: Array<[string, Record<string, unknown>]>,
): Promise<void> {
  for (const [name, args] of calls) {
    const result = await dispatchToolCall(name, args);
    expect(result.isError, `${name} ${JSON.stringify(args)}`).toBeUndefined();
  }
}

beforeEach(() => {
  wire = [];
  unrouted = [];
  renamed = new Map();
  vi.stubEnv("INTERVALS_ATHLETE_ID", "0");
  vi.stubGlobal("fetch", vi.fn(router));
  vi.spyOn(console, "error").mockImplementation(() => {});
  intervalsApi.clearResponseCache();
});

afterEach(() => {
  expect(unrouted).toEqual([]);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("one streams read per activity (#71)", () => {
  it("serves every stream tool and app from one request, called in sequence", async () => {
    await dispatchInSequence(ONE_ACTIVITY_CALLS);

    expect(streamReads()).toHaveLength(1);
  });

  it("serves every stream tool and app from one request, called together", async () => {
    const results = await Promise.all(
      ONE_ACTIVITY_CALLS.map(([name, args]) => dispatchToolCall(name, args)),
    );

    for (const [index, result] of results.entries()) {
      expect(result.isError, ONE_ACTIVITY_CALLS[index]![0]).toBeUndefined();
    }
    expect(streamReads()).toHaveLength(1);
  });

  it("reads the streams again, once, after update-activity writes the activity", async () => {
    await dispatchInSequence(ONE_ACTIVITY_CALLS);
    expect(streamReads()).toHaveLength(1);

    await dispatchInSequence([
      ["update-activity", { id: MULTILAP_ID, name: "Renamed run" }],
    ]);
    expect(
      wire
        .filter(({ method }) => method === "PUT")
        .map(({ url }) => url.pathname),
    ).toEqual([`/api/v1/activity/${MULTILAP_ID}`]);

    await dispatchInSequence([["get-hill-analysis", { id: MULTILAP_ID }]]);

    expect(streamReads()).toHaveLength(2);
  });
});

describe("one detail read per activity (#322)", () => {
  it("serves every one-activity tool and app from one read", async () => {
    await dispatchInSequence([
      ...ONE_ACTIVITY_CALLS,
      ["get-running-summary", { id: MULTILAP_ID }],
      ["view-route-map", { id: MULTILAP_ID }],
    ]);

    expect(detailReads(MULTILAP_ID)).toHaveLength(1);
  });

  it("reads the activity once for a cold view-activity-chart", async () => {
    await dispatchInSequence([["view-activity-chart", { id: MULTILAP_ID }]]);

    expect(detailReads(MULTILAP_ID)).toHaveLength(1);
  });
});

/** The `tool_call` log lines written so far, oldest first. */
const toolCallLines = () =>
  vi
    .mocked(console.error)
    .mock.calls.map(([line]) => String(line))
    .filter((line) => line.includes('"event":"tool_call"'))
    .map((line) => JSON.parse(line) as { upstream_requests: number });

describe("upstream_requests on the tool_call line (#324)", () => {
  it("counts a cold call's requests and 0 for a call the cache serves", async () => {
    await dispatchInSequence([["get-activity", { id: MULTILAP_ID }]]);
    const cold = wire.length;
    await dispatchInSequence([["get-activity", { id: MULTILAP_ID }]]);

    expect(cold).toBeGreaterThan(0);
    expect(wire).toHaveLength(cold);
    expect(toolCallLines().map((line) => line.upstream_requests)).toEqual([
      cold,
      0,
    ]);
  });

  it("counts each retry attempt", async () => {
    let failed = false;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (
        !failed &&
        String(input).endsWith(`/activity/${MULTILAP_ID}?intervals=true`)
      ) {
        failed = true;
        wire.push({ method: "GET", url: new URL(String(input)) });
        return json({ status: 503 }, 503);
      }
      return router(input, init);
    });

    await dispatchInSequence([["get-activity", { id: MULTILAP_ID }]]);

    expect(detailReads(MULTILAP_ID)).toHaveLength(2);
    expect(toolCallLines()[0]?.upstream_requests).toBe(wire.length);
  });
});

describe("opening compare-activities (#71)", () => {
  it("reads each activity and its streams once", async () => {
    const compareArgs = { activityId1: MULTILAP_ID, activityId2: HILLY_ID };
    const calls: Array<[string, Record<string, unknown>]> = [
      ["view-compare-activities", compareArgs],
      ["get-activity-streams-raw", { id: MULTILAP_ID }],
      ["get-activity-streams-raw", { id: HILLY_ID }],
      ["get-compare-activities-data", compareArgs],
    ];

    const results = await Promise.all(
      calls.map(([name, args]) => dispatchToolCall(name, args)),
    );

    for (const [index, result] of results.entries()) {
      expect(result.isError, calls[index]![0]).toBeUndefined();
    }
    for (const id of [MULTILAP_ID, HILLY_ID]) {
      const reads = detailReads(id);
      expect(reads, id).toHaveLength(1);
      expect(reads[0]?.url.searchParams.get("intervals"), id).toBe("true");
      expect(
        streamReads().filter(({ url }) => url.pathname.includes(`/${id}/`)),
        id,
      ).toHaveLength(1);
      // The weather's file read is shared the same way.
      expect(
        wire.filter(
          ({ url }) => url.pathname === `/api/v1/activity/${id}/file`,
        ),
        id,
      ).toHaveLength(1);
    }
  });
});

describe("the activity chart's views of a run", () => {
  const feed = async (name: string, args: Record<string, unknown>) =>
    JSON.parse((await dispatchToolCall(name, args)).content[0]?.text ?? "");

  it.each([MULTILAP_ID, HILLY_ID])(
    "sends get-split-analysis's own km splits for %s (#622)",
    async (id) => {
      const chart = await feed("get-activity-streams-raw", { id });
      const text = (await dispatchToolCall("get-split-analysis", { id }))
        .structuredContent as {
        splits: Record<string, unknown>[];
        verdict: { interpretation: string } | null;
        fastest_split: number | null;
        slowest_split: number | null;
      };

      expect(chart.splits.rows.length).toBeGreaterThan(0);
      expect(chart.splits.rows).toEqual(
        text.splits.map((s) => ({
          startM: s.start_m,
          endM: s.end_m,
          distanceM: s.distance_m,
          partial: s.partial,
          movingTimeS: s.moving_time_s,
          paceSecPerKm: s.pace_sec_per_km,
          gapPaceSecPerKm: s.gap_pace_sec_per_km,
          elevationChangeM: s.elevation_change_m,
          avgHr: s.avg_hr,
        })),
      );
      expect(chart.splits.verdict).toBe(text.verdict?.interpretation ?? null);
      expect(chart.splits.fastest).toBe(text.fastest_split);
      expect(chart.splits.slowest).toBe(text.slowest_split);
      expect(streamReads()).toHaveLength(1);
    },
  );

  it("offers reps only when get-interval-analysis finds a session (#624)", async () => {
    for (const id of [MULTILAP_ID, HILLY_ID]) {
      const chart = await feed("get-activity-streams-raw", { id });
      const text = (await dispatchToolCall("get-interval-analysis", { id }))
        .structuredContent as { is_intervals: boolean };
      expect(chart.isIntervals ?? false, id).toBe(text.is_intervals);
    }
  });

  it("feeds the reps view get-interval-analysis's own result", async () => {
    const reps = await feed("get-activity-reps-data", { id: MULTILAP_ID });
    const { structuredContent } = await dispatchToolCall(
      "get-interval-analysis",
      { id: MULTILAP_ID },
    );
    const { average_pace_sec_per_km: average, ...rest } = reps;
    expect(rest).toEqual(structuredContent);
    const paces = rest.reps.map(
      (r: { pace_sec_per_km: number }) => r.pace_sec_per_km,
    );
    if (paces.length === 0) expect(average).toBeNull();
    else {
      expect(average).toBeGreaterThanOrEqual(Math.min(...paces));
      expect(average).toBeLessThanOrEqual(Math.max(...paces));
    }
  });

  it("gives the reps text when the card opens on reps", async () => {
    const result = await dispatchToolCall("view-activity-chart", {
      id: MULTILAP_ID,
      view: "reps",
    });
    expect(result.content[0]?.text).toContain("Interval Analysis:");
  });
});
