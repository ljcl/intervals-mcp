import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__";
import { loadRouteVersion } from "../routeBuilder";
import { versionSegments } from "../routeStore";
import {
  loadRouteSuggestions,
  RouteSuggestionError,
  type RouteSuggestions,
} from "../routeSuggestions";
import { RouteSuggestionsOutputSchema } from "./outputs";
import { suggestRunRouteTool } from "./suggestRunRoute";

vi.mock("../routeSuggestions", async (o) => ({
  ...(await o<typeof import("../routeSuggestions")>()),
  loadRouteSuggestions: vi.fn(),
}));

const track = {
  coordinates: [
    [37.79, -122.39],
    [37.8, -122.39],
  ] as [number, number][],
  distance: [0, 6100],
  altitude: [5, 43],
};

const suggestions: RouteSuggestions = {
  generation_available: true,
  warnings: [],
  runs: [
    {
      event_id: 10,
      date: "2026-11-05",
      name: "Easy 6.5 km with light fartlek",
      description:
        "Iron Cove Bay Run (flat). 2 km easy, then 6 times 1 min steady.",
      distance_m: 3126,
      distance_source: "event",
      start: {
        label: "Embarcadero, San Francisco, CA, USA",
        point: [37.79539, -122.39371],
        source: "argument",
        history_runs: 0,
      },
      end: null,
      via: [],
      shape: "loop",
      terrain: "flat",
      prefer: null,
      candidates: [
        {
          kind: "past",
          activity_id: "i1",
          name: "Home loop",
          date: "2026-10-27",
          shape: "loop",
          distance_m: 6100,
          climb_m: 38,
          path_share: 0.62,
          crossings_per_km: 14.2,
          signals_per_km: 2.1,
          main_road_km: 0.4,
          green_share: 0.35,
          hill: null,
          summary: 'Your run "Home loop" on 2026-10-27',
          track,
        },
        {
          kind: "generated",
          activity_id: null,
          name: "New loop",
          date: null,
          shape: "loop",
          distance_m: 3160,
          climb_m: 22,
          path_share: 0.78,
          crossings_per_km: null,
          hill: { start_m: 2300, length_m: 120, grade_pct: 6.7 },
          summary: "via Park Road, Foreshore Walk",
          track,
        },
      ],
      routes_note: null,
      warnings: [
        "No new route was generated: OpenRouteService's rate limit was reached.",
      ],
    },
  ],
};

beforeEach(() => {
  vi.mocked(loadRouteSuggestions).mockReset();
});

describe("suggest-run-route", () => {
  it("says what was preferred, and gives the waterfront and parks apart", async () => {
    const run = suggestions.runs[0]!;
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [
        {
          ...run,
          prefer: "waterfront",
          candidates: [
            {
              ...run.candidates[0]!,
              park_share: 0.57,
              waterfront_share: 0.66,
              score: 70,
              score_breakdown: {
                paths: 15,
                known_lines: 15,
                crossings: 15,
                main_roads: 10,
                backtracking: 5,
                green: 5,
                fit: 5,
                waterfront: 0,
                recency: 0,
              },
            },
          ],
        },
      ],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({ prefer: "waterfront" }),
      "k",
    );
    const text = result.content[0]!.text;
    expect(text).toContain("Prefer: waterfront");
    expect(text).toContain("66% on waterfront, 57% by parks");
    expect(text).not.toContain("by parks or water");
    // The waterfront's 30 points lost, by the waterfront weights.
    expect(text).toContain("(lost: waterfront 30)");
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.runs[0]!.prefer).toBe("waterfront");
    expect(parsed.runs[0]!.candidates[0]).toMatchObject({
      park_share: 0.57,
      waterfront_share: 0.66,
    });
  });

  it("prints each run with its distance source, start label and candidates", async () => {
    vi.mocked(loadRouteSuggestions).mockResolvedValue(suggestions);
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    const text = result.content[0]!.text;
    expect(text).toContain(
      "2026-11-05: Easy 6.5 km with light fartlek (3.1 km, from the event)",
    );
    expect(text).toContain("Iron Cove Bay Run (flat)");
    expect(text).toContain(
      "Start: Embarcadero, San Francisco, CA, USA (given)",
    );
    expect(text).toContain(
      "1. Past run 2026-10-27 (i1): 6.1 km (+3.0 km), 38 m climb, score 0, 14.2 crossings/km, 2.1 signals/km, 0.4 km on main roads, 62% on paths, 35% by parks or water, loop",
    );
    // A generated route is stored, so its route_id can be stitched, mapped or exported.
    expect(text).toMatch(
      /2\. New loop \(route s[a-z2-7]{10}\): 3\.2 km \(\+0\.0 km\), 22 m climb, score 0, 78% on paths, via Park Road, Foreshore Walk/,
    );
    expect(text).toContain("Hill for repeats: 120 m at 6.7%, from 2.3 km");
    expect(text).toContain("Warning: No new route was generated");
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.count).toBe(1);
    expect(JSON.stringify(parsed)).not.toContain("coordinates");
    expect(parsed.runs[0]!.start).toMatchObject({ lat: 37.795, lng: -122.394 });
    const [past, generated] = parsed.runs[0]!.candidates;
    expect(past).toMatchObject({
      signals_per_km: 2.1,
      main_road_km: 0.4,
      green_share: 0.35,
    });
    expect(generated).toMatchObject({
      signals_per_km: null,
      main_road_km: null,
      green_share: null,
    });
    expect(past!.route_id).toBeNull();
    expect(past!.history_share).toBeNull();
    expect(generated!.history_share).toBeNull();
    expect(generated!.route_id).toMatch(/^s[a-z2-7]{10}$/);
  });

  it("prints the routes note after the candidates", async () => {
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [{ ...suggestions.runs[0]!, routes_note: "Only 2 routes: why." }],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(result.content[0]!.text).toContain("Note: Only 2 routes: why.");
    expect(
      RouteSuggestionsOutputSchema.parse(result.structuredContent).runs[0]!
        .routes_note,
    ).toBe("Only 2 routes: why.");
  });

  it("publishes the score, its lost factors, and notes", async () => {
    const base = suggestions.runs[0]!;
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [
        {
          ...base,
          candidates: [
            {
              ...base.candidates[1]!,
              score: 72,
              score_breakdown: {
                paths: 25,
                known_lines: 14,
                crossings: 8,
                main_roads: 15,
                backtracking: 10,
                green: 10,
                fit: 5,
                waterfront: null,
                recency: 0,
              },
              known_share: 0.4,
              retraced_km: 0.12,
              notes: [
                "Goes back the way it came at km 0.5-0.6, 60 m each way.",
              ],
            },
          ],
        },
      ],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    const text = result.content[0]!.text;
    expect(text).toContain(", score 72 (lost: crossings 7, known lines 6)");
    expect(text).toContain(
      "   Note: Goes back the way it came at km 0.5-0.6, 60 m each way.",
    );
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.runs[0]!.candidates[0]).toMatchObject({
      score: 72,
      known_share: 0.4,
      retraced_km: 0.12,
      notes: ["Goes back the way it came at km 0.5-0.6, 60 m each way."],
      score_breakdown: { crossings: 8, known_lines: 14, recency: 0 },
    });
  });

  it("sends a stitched route as generated, with its share from past runs", async () => {
    const base = suggestions.runs[0]!;
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [
        {
          ...base,
          candidates: [
            {
              ...base.candidates[1]!,
              kind: "stitched",
              name: "From your runs",
              path_share: null,
              history_share: 0.914,
              hill: null,
              summary:
                "From 2 past runs: Glebe loop 2026-10-30, Bay run 2026-10-12",
            },
          ],
        },
      ],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(result.content[0]!.text).toMatch(
      /1\. From your runs \(route s[a-z2-7]{10}\): 3\.2 km \(\+0\.0 km\), 22 m climb, score 0, 91% from your runs, From 2 past runs: Glebe loop 2026-10-30, Bay run 2026-10-12/,
    );
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.runs[0]!.candidates[0]).toMatchObject({
      kind: "generated",
      history_share: 0.91,
    });
    expect(parsed.runs[0]!.candidates[0]!.route_id).toMatch(/^s[a-z2-7]{10}$/);
  });

  it("stores a stitched route's sections but never sends them", async () => {
    const base = suggestions.runs[0]!;
    const cand = base.candidates[1]!;
    // A track of its own: a suggestion's id comes from its track.
    const track = {
      coordinates: [
        [37.7, -122.4],
        [37.71, -122.4],
      ] as [number, number][],
      distance: [0, 1100],
      altitude: [5, 9],
    };
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [
        {
          ...base,
          candidates: [
            {
              ...cand,
              track,
              kind: "stitched",
              name: "From your runs",
              path_share: null,
              history_share: 0.5,
              hill: null,
              summary: "From 1 past run: Glebe loop 2026-10-30",
              sections: [
                {
                  kind: "run",
                  track,
                  run: { id: "i1", name: "Glebe loop" },
                  from_m: 0,
                  to_m: 800,
                },
                { kind: "fill", track },
              ],
            },
          ],
        },
      ],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(JSON.stringify(result.structuredContent)).not.toContain("sections");
    const id = RouteSuggestionsOutputSchema.parse(result.structuredContent)
      .runs[0]!.candidates[0]!.route_id!;
    const { route, version } = await loadRouteVersion(id);
    expect(versionSegments(route, version).map((s) => s.kind)).toEqual([
      "activity",
      "generated",
    ]);
  });

  it("takes one via place or an ordered list, and lists them in order", async () => {
    const run = suggestions.runs[0]!;
    const places = [
      {
        label: "Blackwattle Bay",
        point: [-33.8738, 151.1847] as [number, number],
      },
      {
        label: "Anzac Bridge",
        point: [-33.86884, 151.18512] as [number, number],
      },
    ];
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [{ ...run, via: places }],
    });
    const schema = suggestRunRouteTool.inputSchema;
    expect(schema.parse({ via: "Anzac Bridge" }).via).toEqual(["Anzac Bridge"]);
    const args = schema.parse({ via: ["Blackwattle Bay", "Anzac Bridge"] });
    expect(args.via).toEqual(["Blackwattle Bay", "Anzac Bridge"]);
    expect(schema.safeParse({ via: [] }).success).toBe(false);
    // A host holding the old string-only schema sends the list as JSON text.
    expect(
      schema.parse({ via: '["Blackwattle Bay", "Anzac Bridge"]' }).via,
    ).toEqual(["Blackwattle Bay", "Anzac Bridge"]);
    expect(schema.parse({ via: "[Anzac Bridge" }).via).toEqual([
      "[Anzac Bridge",
    ]);
    expect(schema.safeParse({ via: '["a", 1]' }).success).toBe(false);

    const result = await suggestRunRouteTool.execute(args, "k");
    expect(result.content[0]!.text).toContain(
      "Via: Blackwattle Bay, then Anzac Bridge",
    );
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.runs[0]!.via?.label).toBe("Blackwattle Bay");
    expect(parsed.runs[0]!.via_points.map((p) => p.label)).toEqual([
      "Blackwattle Bay",
      "Anzac Bridge",
    ]);
  });

  it("marks a corridor via and its direction", async () => {
    const run = suggestions.runs[0]!;
    vi.mocked(loadRouteSuggestions).mockResolvedValue({
      ...suggestions,
      runs: [
        {
          ...run,
          via: [
            {
              label: "Glebe foreshore",
              point: [-33.8738, 151.1847],
              corridor: {
                route_id: "cabcdefghij",
                name: "Glebe foreshore",
                reversed: true,
              },
            },
            { label: "Anzac Bridge", point: [-33.86884, 151.18512] },
          ],
        },
      ],
    });
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(result.content[0]!.text).toContain(
      "Via: Glebe foreshore (corridor, reversed), then Anzac Bridge",
    );
    const parsed = RouteSuggestionsOutputSchema.parse(result.structuredContent);
    expect(parsed.runs[0]!.via_points[0]!.corridor).toEqual({
      route_id: "cabcdefghij",
      name: "Glebe foreshore",
      reversed: true,
    });
    expect(parsed.runs[0]!.via_points[1]!.corridor).toBeNull();
  });

  it("returns a RouteSuggestionError as its own message", async () => {
    vi.mocked(loadRouteSuggestions).mockRejectedValue(
      new RouteSuggestionError("No planned run from a to b."),
    );
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe("❌ No planned run from a to b.");
  });

  it("translates other failures through toolErrorText", async () => {
    vi.mocked(loadRouteSuggestions).mockRejectedValue(
      handledRateLimit("listActivities"),
    );
    const result = await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({}),
      "k",
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/^❌ Rate limit reached/);
  });
});
