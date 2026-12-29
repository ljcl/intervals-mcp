/**
 * The MCP protocol surface, asserted through the real server (ljcl/strava-mcp#270).
 *
 * Every other server suite enters below the protocol layer — calling
 * `dispatchToolCall` directly, or building a throwaway `new Server()` with no
 * tools on it. That leaves the wiring between transport and handlers
 * unverified: a dropped `setRequestHandler`, an input schema that serialises
 * to something a host cannot generate against, or a broken app-resource
 * template would all ship green.
 *
 * So these drive real requests through the endpoint and assert the JSON that comes back. The
 * suite is deliberately the last piece of epic ljcl/strava-mcp#284, so it asserts the
 * finished surface — the output schemas and the progress plumbing — rather
 * than being amended three times on the way.
 */
import { createHash } from "node:crypto";
import { CLIENT_CAPABILITIES_META_KEY } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTimeZone, setAthleteTimeZone } from "./config";
import { serverInstructions } from "./instructions";
import {
  createGearReminder,
  createManualActivity,
  getActivity,
  getActivityStreams,
  getAthletePaceCurves,
  getWellness,
  getWellnessDay,
  listActivities,
  listGear,
  searchActivities,
  updateActivity,
  updateGear,
  updateWellness,
} from "./intervalsClient";
import { INTERVALS_ID_HINT, INTERVALS_ID_HINT_LATEST } from "./tools/_ids";

vi.mock("./intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./intervalsClient")>();
  return {
    ...actual,
    getActivity: vi.fn(),
    // No streams and no file unless a test serves them: compare-activities
    // reads both for its per-km table and weather.
    getActivityStreams: vi.fn(async () => []),
    getActivityFile: vi.fn(async () => new Uint8Array()),
    getAthletePaceCurves: vi.fn(),
    // get-activity fires this next to getActivity. Without a mock it would
    // send a live request through the real intervalsApi. An implementation
    // passed to vi.fn survives vi.clearAllMocks below.
    getSportSettings: vi.fn(async () => null),
    listActivities: vi.fn(),
    searchActivities: vi.fn(),
    // Never reached: the 2025-era write guard refuses the writes first.
    updateActivity: vi.fn(),
    getWellnessDay: vi.fn(),
    // The fitness and wellness cards read these. Nothing recorded unless a
    // test serves a day.
    getWellness: vi.fn(async () => []),
    getAthleteFormAsPercent: vi.fn(async () => false),
    listPlannedWorkouts: vi.fn(async () => []),
    updateWellness: vi.fn(),
    listGear: vi.fn(),
    updateGear: vi.fn(),
    createGearReminder: vi.fn(),
    createManualActivity: vi.fn(),
  };
});

// Dispatch resolves the key before any handler runs (ljcl/strava-mcp#240), so without this
// an end-to-end tools/call reads process.env directly.
vi.mock("./config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./config")>();
  return { ...actual, getIntervalsApiKey: vi.fn(() => "test-token") };
});

const { connectTestClient } = await import("./mcpTestClient");
const { TOOL_DEFS } = await import("./server");

const mockedIntervalsActivity = vi.mocked(getActivity);
const mockedIntervalsStreams = vi.mocked(getActivityStreams);
const mockedAthleteCurves = vi.mocked(getAthletePaceCurves);

/**
 * Claude Code cuts a tool description at 4,096 characters when it loads the
 * tool up front (16,384 when it defers it), so the end of a longer one never
 * reaches the model (#39). The cap leaves room for hosts that cut shorter.
 */
const MAX_TOOL_DESCRIPTION_CHARS = 1800;

/**
 * The server instructions reach the model at the start of every chat, so they
 * get the same budget as one tool description (#38).
 */
const MAX_INSTRUCTIONS_CHARS = 1800;

/**
 * The instructions name the configured zone, so their length varies with it.
 * This 32-character IANA link is the longest name `TZ` accepts;
 * `Intl.supportedValuesOf("timeZone")` lists canonical zones only, so its
 * longest would pass a text that overflows here (#147).
 */
const LONGEST_TIME_ZONE = "America/Argentina/ComodRivadavia";

/** A tool name as a description mentions one, e.g. "use get-fitness-trend". */
const TOOL_NAME_MENTION =
  /\b(?:get|list|log|view|compare|update)-[a-z]+(?:-[a-z]+)*\b/g;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listActivities).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("server/discover", () => {
  it("advertises the 2026-07-28 revision and every capability the server implements", async () => {
    const { discover } = await connectTestClient("discover-test");

    expect(discover.supportedVersions).toEqual(["2026-07-28"]);
    expect(discover.capabilities).toMatchObject({
      tools: expect.any(Object),
      resources: expect.any(Object),
      prompts: expect.any(Object),
      completions: expect.any(Object),
    });
    // Deprecated in this revision (SEP-2577), so not advertised (#72).
    expect(discover.capabilities).not.toHaveProperty("logging");
  });

  it("names the server with a display title", async () => {
    const { discover } = await connectTestClient("discover-title-test");
    const meta = discover._meta as Record<string, unknown> | undefined;

    expect(meta?.["io.modelcontextprotocol/serverInfo"]).toMatchObject({
      name: "Intervals Extra",
      title: expect.stringMatching(/\S/),
      version: expect.any(String),
    });
  });

  it("gives hosts an icon and a website (#416)", async () => {
    const { discover } = await connectTestClient("discover-icon-test");
    const meta = discover._meta as Record<string, unknown> | undefined;

    expect(meta?.["io.modelcontextprotocol/serverInfo"]).toMatchObject({
      websiteUrl: "https://github.com/ljcl/intervals-mcp#readme",
      icons: [
        {
          src: expect.stringMatching(/^data:image\/png;base64,/),
          mimeType: "image/png",
          sizes: ["64x64"],
        },
      ],
    });
  });

  it("gives a 2025-era initialize the same icon and website (#416)", async () => {
    const client = await connectTestClient("legacy-icon-test");
    const { result } = await client.sendLegacy("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "claude-ai", version: "0.1.0" },
    });
    const meta = client.discover._meta as Record<string, unknown>;

    expect(result?.serverInfo).toEqual(
      meta["io.modelcontextprotocol/serverInfo"],
    );
  });

  it("sends instructions that fit the budget and route only to real tools", async () => {
    const client = await connectTestClient("discover-instructions-test");
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<{ name: string }>;
    const names = new Set(tools.map((tool) => tool.name));
    const instructions = client.discover.instructions;

    expect(typeof instructions).toBe("string");
    const text = instructions as string;
    expect(text.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS_CHARS);
    expect(text).toContain(getTimeZone());
    // A renamed or removed tool must not leave the orientation sending every
    // chat to an unknown-tool error.
    const mentioned = text.match(TOOL_NAME_MENTION) ?? [];
    expect(mentioned.length).toBeGreaterThan(0);
    for (const name of mentioned) {
      expect(names.has(name), `instructions mention ${name}`).toBe(true);
    }
  });

  it("keeps the instructions within budget for the longest time zone name", () => {
    expect(serverInstructions(LONGEST_TIME_ZONE).length).toBeLessThanOrEqual(
      MAX_INSTRUCTIONS_CHARS,
    );
  });
});

describe("result envelope", () => {
  it("stamps resultType, cache fields, and server identity on tools/list", async () => {
    const client = await connectTestClient("envelope-test");
    const { result } = await client.send("tools/list");

    // Every 2026-07-28 result is discriminated...
    expect(result?.resultType).toBe("complete");
    // ...list results carry the required CacheableResult fields, resolved
    // from `cacheHints` (the static surface only changes on redeploy)...
    expect(result?.ttlMs).toBe(5 * 60 * 1000);
    expect(result?.cacheScope).toBe("private");
    // ...and the server identifies itself on each response instead of once
    // in an initialize handshake.
    const meta = result?._meta as Record<string, unknown>;
    expect(meta?.["io.modelcontextprotocol/serverInfo"]).toMatchObject({
      name: expect.any(String),
      version: expect.any(String),
    });
  });

  it("rejects an envelope naming a revision the endpoint does not serve", async () => {
    const client = await connectTestClient("envelope-test");

    const raw = await client.sendRaw("tools/list", {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" },
    });

    // -32022: UnsupportedProtocolVersion, the typed answer.
    expect(raw).toContain("-32022");
  });
});

/**
 * Every input field naming an intervals.icu activity id, in each spelling the
 * surface uses: `id`, `activityId1`, `activityId2`, and any `*_id`. The
 * narrower `/(^|_)(id|Id)$/` this replaced skipped the camelCase and
 * numbered ones, including all four tools that were still hand-rolling their
 * id schema.
 */
const ID_FIELD = /(^|_)id(_\d+)?$|Id\d*$/;

/** Id arguments across the advertised surface when this floor was set. */
const ID_FIELD_COUNT = 23;

/**
 * Gear ids are alphanumeric (`g123456`), and stored route ids are this
 * server's own (`r7k2m9qx4a`), not digit strings, so they are the id
 * arguments `intervalsActivityIdInput` does not serve.
 */
const NON_NUMERIC_ID_FIELDS = new Set(["gearId", "route_id"]);

/**
 * intervals.icu types a gear reminder id as an int32 (OpenAPI
 * `GearReminder.id`), so it can never pass 2^53 and lose digits in a host's
 * `JSON.parse`. It stays the integer the API uses.
 */
const INT32_ID_FIELDS = new Set(["resetReminderId"]);

interface AdvertisedIdField {
  tool: string;
  field: string;
  prop: { type?: unknown; pattern?: unknown; description?: string };
}

/** Every id argument as a host sees it, flattened across tools/list. */
async function advertisedIdFields(): Promise<AdvertisedIdField[]> {
  const client = await connectTestClient();
  const { result } = await client.send("tools/list");
  const tools = result?.tools as Array<Record<string, unknown>>;

  const fields: AdvertisedIdField[] = [];
  for (const tool of tools) {
    const schema = tool.inputSchema as {
      properties?: Record<string, unknown>;
    };
    for (const [field, raw] of Object.entries(schema.properties ?? {})) {
      if (!ID_FIELD.test(field)) continue;
      fields.push({
        tool: String(tool.name),
        field,
        prop: raw as AdvertisedIdField["prop"],
      });
    }
  }
  return fields;
}

describe("tools/list", () => {
  it("returns every advertised tool", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<Record<string, unknown>>;

    expect(tools).toHaveLength(TOOL_DEFS.length);
  });

  it("keeps every description whole in Claude Code and pointing at real tools", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<{ name: string; description: string }>;
    const names = new Set(tools.map((tool) => tool.name));

    for (const { name, description } of tools) {
      expect(description, `${name} description is trimmed`).toBe(
        description.trim(),
      );
      expect(
        description.length,
        `${name} description length`,
      ).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION_CHARS);
      // Each field's .describe() text already reaches the host in the
      // inputSchema; repeating it here only spends the cap.
      expect(description, `${name} repeats its inputs`).not.toMatch(
        /^Parameters:/m,
      );
      // Routing advice ("use get-fitness-trend instead") must name a tool
      // that exists, or it sends the model to an unknown-tool error.
      for (const mentioned of description.match(TOOL_NAME_MENTION) ?? []) {
        expect(names.has(mentioned), `${name} mentions ${mentioned}`).toBe(
          true,
        );
      }
    }
  });

  it("gives every tool its own display title", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<{ name: string; title?: unknown }>;

    // A host that shows titles shows them in place of the tool ids, so each
    // must be there and must tell the tools apart.
    for (const { name, title } of tools) {
      expect(title, `${name} title`).toEqual(expect.stringMatching(/\S/));
    }
    const titles = tools.map((tool) => tool.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("gives every tool a well-formed object inputSchema", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<Record<string, unknown>>;

    for (const tool of tools) {
      const schema = tool.inputSchema as Record<string, unknown> | undefined;
      expect(schema, `${String(tool.name)} has no inputSchema`).toBeTruthy();
      // A host generates arguments against this; anything but an object
      // schema with a properties bag is unusable to it.
      expect(schema?.type, `${String(tool.name)} inputSchema.type`).toBe(
        "object",
      );
      expect(
        typeof schema?.properties,
        `${String(tool.name)} inputSchema.properties`,
      ).toBe("object");
      // $ref/$defs would have to be resolved by the host against a schema
      // document it never receives.
      expect(JSON.stringify(schema)).not.toContain("$ref");
    }
  });

  it("keeps every published outputSchema an object schema too", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<Record<string, unknown>>;

    const withOutput = tools.filter((t) => t.outputSchema);
    // The epic's schema batch published these; a caller branches on
    // `structuredContent` against them.
    expect(withOutput.length).toBeGreaterThan(0);
    for (const tool of withOutput) {
      const schema = tool.outputSchema as Record<string, unknown>;
      expect(schema.type, `${String(tool.name)} outputSchema.type`).toBe(
        "object",
      );
      // A host can validate a new release's results against a schema it
      // cached before the deploy; a closed object rejects every added field.
      expect(
        JSON.stringify(schema),
        `${String(tool.name)} outputSchema closes an object`,
      ).not.toContain('"additionalProperties":false');
    }
  });

  it("advertises intervals.icu activity ids as strings, never as numbers", async () => {
    const ids = await advertisedIdFields();

    // Activity ids already exceed 2^53, so a host that generates a JSON
    // number loses digits before validation can see them.
    for (const { tool, field, prop } of ids) {
      if (INT32_ID_FIELDS.has(field)) {
        expect(prop.type, `${tool}.${field}`).toBe("integer");
        continue;
      }
      expect(prop.type, `${tool}.${field} must be advertised as a string`).toBe(
        "string",
      );
    }
    // A floor, not an equality, so a new tool's id does not fail here — but a
    // filter that stops matching cannot pass on an empty set. The predecessor
    // of `ID_FIELD` matched 15 of these 43 and was green the whole time.
    expect(ids.length, "id arguments checked").toBeGreaterThanOrEqual(
      ID_FIELD_COUNT,
    );
  });

  it("routes every numeric id through intervalsActivityIdInput", async () => {
    const ids = await advertisedIdFields();

    // Advertising `type: "string"` is only half the convention:
    // `intervalsActivityIdInput` also accepts a safe-integer number at
    // runtime and normalises it, so a host emitting `routeId: 12345` is not
    // left stuck on "expected string, received number" (ljcl/strava-mcp#282). A hand-rolled
    // `z.string().regex(/^\d+$/)` serialises to the same shape while
    // rejecting that call, so the hint appended to every id's description is
    // what distinguishes it here: `intervalsActivityIdInput`'s own hint,
    // matched at the end of the description so a copy of it would not
    // accidentally pass.
    for (const { tool, field, prop } of ids) {
      if (NON_NUMERIC_ID_FIELDS.has(field) || INT32_ID_FIELDS.has(field))
        continue;
      const description = prop.description ?? "";
      // update-activity alone refuses "latest" (a write must name its target).
      const noLatest = tool === "update-activity" && field === "id";
      expect(
        description.endsWith(
          noLatest ? INTERVALS_ID_HINT : INTERVALS_ID_HINT_LATEST,
        ),
        `${tool}.${field} must use intervalsActivityIdInput`,
      ).toBe(true);
      // A race course is an activity id or a stored route's id.
      const course = tool === "get-race-prediction" && field === "course";
      expect(prop.pattern, `${tool}.${field} pattern`).toBe(
        noLatest
          ? "^i?\\d+$"
          : course
            ? "^(?:i?\\d+|latest|[rs][a-z2-7]{10})$"
            : "^(?:i?\\d+|latest)$",
      );
    }
  });
});

describe("tools/call", () => {
  it("searches activities over the wire", async () => {
    vi.mocked(searchActivities).mockResolvedValueOnce([
      {
        id: "i700",
        name: "Club 10K",
        type: "Run",
        start_date_local: "2024-09-26T07:00:00",
      },
    ] as never);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "list-activities",
      arguments: { search: "club 10k" },
    });
    expect(result?.structuredContent).toMatchObject({
      search: "club 10k",
      activities: [{ id: "i700", race: false, tags: [] }],
    });
  });

  it("round-trips a tool's content through the transport", async () => {
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "229781",
      name: "Hawk Hill",
      type: "Run",
      start_date_local: "2026-09-20T09:00:00",
      icu_intervals: [],
    } as never);

    const client = await connectTestClient();
    const { result, error } = await client.send("tools/call", {
      name: "get-activity-laps",
      arguments: { id: "229781" },
    });

    expect(error).toBeUndefined();
    const content = result?.content as Array<{ type: string; text: string }>;
    expect(content[0]?.type).toBe("text");
    expect(content[0]?.text).toContain("229781");
  });

  it("delivers structuredContent alongside the text", async () => {
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "229781",
      name: "Hawk Hill",
      type: "Run",
      start_date_local: "2026-09-20T09:00:00",
      icu_intervals: [],
    } as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "get-activity-laps",
      arguments: { id: "229781" },
    });

    // The point of ljcl/strava-mcp#243: a caller chains on fields instead of regexing ids
    // out of prose. That only holds if the SDK actually serialises them.
    expect(result?.structuredContent).toMatchObject({ activity_id: "229781" });
  });

  it("returns a tool error as isError, not a JSON-RPC error", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("tools/call", {
      name: "get-activity-laps",
      arguments: { id: "not-an-id" },
    });

    // A tool that rejects its arguments is a normal result the model can read
    // and correct, not a protocol failure.
    expect(error).toBeUndefined();
    expect(result?.isError).toBe(true);
  });

  it("lists the corridor tools and refuses to delete a non-corridor", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = (result?.tools ?? []) as Array<{
      name: string;
      inputSchema: { type?: string };
    }>;
    for (const name of ["list-corridors", "manage-corridors"])
      expect(tools.find((t) => t.name === name)?.inputSchema.type).toBe(
        "object",
      );
    const call = await client.send("tools/call", {
      name: "manage-corridors",
      arguments: { action: "delete", route_id: "cabcdefghij" },
    });
    expect(call.result?.isError).toBe(true);
    const [block] = (call.result?.content ?? []) as Array<{ text: string }>;
    expect(block?.text).toMatch(/^❌/);
  });

  it("answers an unknown tool without breaking the session", async () => {
    const client = await connectTestClient();

    const unknown = await client.send("tools/call", {
      name: "no-such-tool",
      arguments: {},
    });
    expect(unknown.result?.isError).toBe(true);

    // The session survives it: a bad call must not poison the transport.
    const after = await client.send("tools/list");
    expect((after.result?.tools as unknown[] | undefined)?.length).toBe(
      TOOL_DEFS.length,
    );
  });

  it("keeps a 64-bit id intact end to end", async () => {
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "9007199254740993",
      name: "Long Run",
      type: "Run",
      distance: 10000,
      moving_time: 3000,
    } as never);
    mockedIntervalsStreams.mockResolvedValueOnce([
      { type: "time", data: [0, 1, 2] },
    ]);

    const client = await connectTestClient();
    await client.send("tools/call", {
      name: "view-activity-chart",
      arguments: { id: "9007199254740993" },
    });

    // 2^53 + 1 survives only because ids travel as strings and the body is
    // parsed with `parseJsonWithLargeInts`; a JSON number would arrive as
    // ...992 with the true digits unrecoverable.
    const [, id] = mockedIntervalsActivity.mock.calls[0]!;
    expect(String(id)).toBe("9007199254740993");
  });
});

describe("tools/call replace confirmation (#417)", () => {
  const ELICITING = { elicitation: { form: {} } };

  function replaceCall(extra: Record<string, unknown> = {}) {
    return {
      name: "update-activity",
      arguments: {
        id: "555",
        description: "New notes",
        descriptionMode: "replace",
      },
      ...extra,
    };
  }

  beforeEach(() => {
    mockedIntervalsActivity.mockResolvedValue({
      id: "555",
      name: "Morning Run",
      description: "Race notes from the coach",
      gear: null,
    } as never);
    vi.mocked(updateActivity).mockResolvedValue(undefined as never);
  });

  it("asks the host to confirm the before and after, and writes nothing yet", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send(
      "tools/call",
      replaceCall({
        _meta: { [CLIENT_CAPABILITIES_META_KEY]: ELICITING },
      }),
    );

    expect(error).toBeUndefined();
    expect(result?.resultType).toBe("input_required");
    expect(typeof result?.requestState).toBe("string");
    const request = (
      (result?.inputRequests ?? {}) as Record<
        string,
        {
          method: string;
          params: { message: string; requestedSchema: unknown };
        }
      >
    ).confirm_write;
    expect(request?.method).toBe("elicitation/create");
    expect(request?.params.message).toContain("Race notes from the coach");
    expect(request?.params.message).toContain("New notes");
    expect(request?.params.requestedSchema).toMatchObject({
      properties: { confirm: { type: "boolean" } },
    });
    expect(updateActivity).not.toHaveBeenCalled();
  });

  it("writes once the retry carries an accept for the same change", async () => {
    const client = await connectTestClient();
    const meta = { _meta: { [CLIENT_CAPABILITIES_META_KEY]: ELICITING } };
    const first = await client.send("tools/call", replaceCall(meta));
    const { result } = await client.send(
      "tools/call",
      replaceCall({
        ...meta,
        inputResponses: {
          confirm_write: { action: "accept", content: { confirm: true } },
        },
        requestState: first.result?.requestState,
      }),
    );

    expect(result?.isError).toBeUndefined();
    expect(updateActivity).toHaveBeenCalledOnce();
    expect(updateActivity).toHaveBeenCalledWith("test-token", "555", {
      description: "New notes",
    });
  });

  it("writes nothing on a decline", async () => {
    const client = await connectTestClient();
    const meta = { _meta: { [CLIENT_CAPABILITIES_META_KEY]: ELICITING } };
    const first = await client.send("tools/call", replaceCall(meta));
    const { result } = await client.send(
      "tools/call",
      replaceCall({
        ...meta,
        inputResponses: { confirm_write: { action: "decline" } },
        requestState: first.result?.requestState,
      }),
    );

    expect(updateActivity).not.toHaveBeenCalled();
    const content = result?.content as Array<{ text: string }>;
    expect(content[0]?.text).toContain("was not updated");
    expect(result?.structuredContent).toMatchObject({ changes: [] });
  });

  it("keeps today's behaviour for a client without elicitation", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", replaceCall());

    expect(result?.resultType).toBe("complete");
    expect(updateActivity).toHaveBeenCalledOnce();
  });

  it("asks before update-gear retires an item, and retires it on an accept (#530)", async () => {
    vi.mocked(listGear).mockResolvedValue([
      {
        id: "71459",
        name: "Daily Trainer B",
        type: "Shoes",
        distance: 62030,
        activities: 4,
        retired: null,
        reminders: [],
      },
    ] as never);
    vi.mocked(updateGear).mockResolvedValue(undefined as never);
    const client = await connectTestClient();
    const call = (extra: Record<string, unknown> = {}) => ({
      name: "update-gear",
      arguments: { gearId: "71459", retired: true },
      _meta: { [CLIENT_CAPABILITIES_META_KEY]: ELICITING },
      ...extra,
    });

    const first = await client.send("tools/call", call());
    const request = (
      (first.result?.inputRequests ?? {}) as Record<
        string,
        { method: string; params: { message: string } }
      >
    ).confirm_write;
    expect(first.result?.resultType).toBe("input_required");
    expect(request?.method).toBe("elicitation/create");
    expect(request?.params.message).toContain('"Daily Trainer B" [71459]');
    expect(updateGear).not.toHaveBeenCalled();

    await client.send(
      "tools/call",
      call({
        inputResponses: {
          confirm_write: { action: "accept", content: { confirm: true } },
        },
        requestState: first.result?.requestState,
      }),
    );
    expect(updateGear).toHaveBeenCalledOnce();
    vi.mocked(listGear).mockReset();
    vi.mocked(updateGear).mockReset();
  });

  it("asks before log-activity adds a run (#604)", async () => {
    vi.mocked(listActivities).mockResolvedValue([]);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "log-activity",
      arguments: {
        date: "2020-03-01",
        startTime: "07:00",
        distanceKm: 8,
        movingTimeSec: 2700,
      },
      _meta: { [CLIENT_CAPABILITIES_META_KEY]: ELICITING },
    });
    expect(result?.resultType).toBe("input_required");
    expect(JSON.stringify(result?.inputRequests)).toContain(
      "your default shoe",
    );
    expect(createManualActivity).not.toHaveBeenCalled();
  });
});

describe("tools/call on a view-* tool", () => {
  const MCP_APPS_CAPABILITIES = {
    extensions: {
      "io.modelcontextprotocol/ui": {
        mimeTypes: ["text/html;profile=mcp-app"],
      },
    },
  };

  // Every read answers, so get-activity-zones, which a host without MCP Apps
  // gets in the same call, reads the activity too.
  afterEach(() => {
    mockedIntervalsActivity.mockReset();
  });

  function mockZonesActivity() {
    mockedIntervalsActivity.mockResolvedValue({
      id: "123",
      name: "Morning Run",
      type: "Run",
      start_date_local: "2026-06-01T07:00:00",
      icu_hr_zones: [130, 155, 190],
      icu_hr_zone_times: [600, 1800, 600],
    } as never);
  }

  async function viewText(clientCapabilities?: unknown): Promise<string> {
    mockZonesActivity();
    const client = await connectTestClient();
    const { result, error } = await client.send("tools/call", {
      name: "view-activity-zones",
      arguments: { id: "123" },
      ...(clientCapabilities === undefined
        ? {}
        : { _meta: { [CLIENT_CAPABILITIES_META_KEY]: clientCapabilities } }),
    });
    expect(error).toBeUndefined();
    expect(result?.isError).toBeUndefined();
    const content = result?.content as Array<{ type: string; text: string }>;
    return content[0]?.text ?? "";
  }

  it("says the chart is shown, with get-activity-zones' text, when the request advertises MCP Apps", async () => {
    const text = await viewText(MCP_APPS_CAPABILITIES);

    expect(
      text.startsWith(
        "Interactive zone distribution chart shown. The same data from get-activity-zones follows.\n\n",
      ),
    ).toBe(true);
    expect(text).toContain("Z2 (131-155 bpm): 30:00 (60%)");
    expect(text).not.toContain("may not show");
  });

  it("gives get-activity-zones' text, and never says cannot display, when the request advertises no capabilities", async () => {
    const text = await viewText();

    expect(
      text.startsWith(
        "This client did not report MCP Apps support, so the interactive zone distribution chart may not show. The same data from get-activity-zones follows.\n\n",
      ),
    ).toBe(true);
    expect(text).toContain("Z2 (131-155 bpm): 30:00 (60%)");
  });

  it("names the text twin when the extension lacks the MCP App mime type", async () => {
    const text = await viewText({
      extensions: {
        "io.modelcontextprotocol/ui": { mimeTypes: ["text/html"] },
      },
    });

    expect(text).not.toContain("rendered above");
    expect(text).toContain("The same data from get-activity-zones follows.");
  });
});

describe("2025-era requests (claude.ai's MCP Apps loader)", () => {
  // claude.ai loads an app's ui:// resource and its data tool with a
  // 2025-11-25 client. The endpoint serves it statelessly, but that path
  // skips the Mcp-Method/Mcp-Name check, so it lists and runs no write.
  afterEach(() => {
    mockedIntervalsActivity.mockReset();
  });

  it("answers initialize, reads an app resource and runs its data tool", async () => {
    mockedIntervalsActivity.mockResolvedValue({
      id: "123",
      name: "Morning Run",
      type: "Run",
      start_date_local: "2026-06-01T07:00:00",
      icu_hr_zones: [130, 155, 190],
      icu_hr_zone_times: [600, 1800, 600],
    } as never);
    const client = await connectTestClient();

    const init = await client.sendLegacy("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "claude-ai", version: "0.1.0" },
    });
    const read = await client.sendLegacy("resources/read", {
      uri: "ui://activity-zones/app.html",
    });
    const call = await client.sendLegacy("tools/call", {
      name: "get-activity-zones-data",
      arguments: { id: "123" },
    });

    expect(init.error).toBeUndefined();
    expect(init.result?.protocolVersion).toBe("2025-11-25");
    const [content] = (read.result?.contents ?? []) as Array<
      Record<string, unknown>
    >;
    expect(content?.mimeType).toBe("text/html;profile=mcp-app");
    expect(content?._meta).toEqual({
      ui: {
        prefersBorder: false,
        availableDisplayModes: ["inline", "fullscreen"],
        csp: { resourceDomains: [HOST_FONT_ORIGIN] },
      },
    });
    expect(String(content?.text)).toContain("<html");
    expect(call.result?.isError).toBeUndefined();
    const [block] = (call.result?.content ?? []) as Array<{ text: string }>;
    expect(JSON.parse(block?.text ?? "").zoneSets).toHaveLength(1);
  });

  const WRITES = [
    "log-activity",
    "update-activity",
    "update-wellness",
    "update-gear",
    "stitch-route",
    "amend-route",
    "manage-corridors",
  ];

  it("lists every tool but the writes", async () => {
    const client = await connectTestClient();

    const legacy = await client.sendLegacy("tools/list");
    const modern = await client.send("tools/list");

    const names = (result: Record<string, unknown> | undefined) =>
      ((result?.tools ?? []) as Array<{ name: string }>).map(
        (tool) => tool.name,
      );
    for (const write of WRITES) expect(names(modern.result)).toContain(write);
    expect(names(legacy.result)).toEqual(
      names(modern.result).filter((name) => !WRITES.includes(name)),
    );
  });

  it.each([
    ["update-activity", { id: "123", name: "x" }],
    [
      "log-activity",
      {
        date: "2020-03-01",
        startTime: "07:00",
        distanceKm: 8,
        movingTimeSec: 2700,
      },
    ],
    ["update-wellness", { soreness: 2 }],
    ["update-gear", { gearId: "71459", retired: true }],
  ])("refuses %s, even past a spoofed Mcp-Name", async (tool, args) => {
    const client = await connectTestClient();

    const { result, error } = await client.sendLegacy(
      "tools/call",
      { name: tool, arguments: args },
      { "Mcp-Method": "tools/call", "Mcp-Name": "get-wellness" },
    );

    expect(error).toBeUndefined();
    expect(result?.isError).toBe(true);
    const [block] = (result?.content ?? []) as Array<{ text: string }>;
    expect(block?.text).toBe(
      `❌ ${tool} changes data, and this client connects with a 2025 protocol revision, so the server does not run it. To make the change, use a client that speaks the 2026-07-28 revision.`,
    );
    // Refused before the handler's fresh read.
    expect(mockedIntervalsActivity).not.toHaveBeenCalled();
    expect(vi.mocked(getWellnessDay)).not.toHaveBeenCalled();
    expect(vi.mocked(listGear)).not.toHaveBeenCalled();
    expect(vi.mocked(listActivities)).not.toHaveBeenCalled();
    expect(vi.mocked(createManualActivity)).not.toHaveBeenCalled();
    expect(vi.mocked(updateActivity)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWellness)).not.toHaveBeenCalled();
    expect(vi.mocked(updateGear)).not.toHaveBeenCalled();
    expect(vi.mocked(createGearReminder)).not.toHaveBeenCalled();
  });
});

describe("tools/list input naming scheme (#141)", () => {
  it("advertises id, activityId1/activityId2 and days on the app tools", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<{
      name: string;
      inputSchema: { properties?: Record<string, Record<string, unknown>> };
    }>;
    const keys = (name: string) =>
      Object.keys(
        tools.find((t) => t.name === name)?.inputSchema.properties ?? {},
      );

    expect(keys("view-route-map")).toEqual([
      "id",
      "route_id",
      "version",
      "compare_to_version",
      "from_km",
      "to_km",
      "waypoints",
      "waypoints_version",
    ]);
    expect(keys("get-activity-streams-raw")).toEqual(["id"]);
    for (const name of ["stitch-route", "amend-route"]) {
      const snap = tools.find((t) => t.name === name)?.inputSchema.properties
        ?.snap;
      expect(snap, name).toMatchObject({
        type: "string",
        enum: ["nearest", "through"],
        default: "nearest",
        description: expect.stringContaining("through:"),
      });
    }
    expect(keys("view-compare-activities")).toEqual([
      "activityId1",
      "activityId2",
    ]);
    const days = tools.find((t) => t.name === "view-cadence-trends")
      ?.inputSchema.properties?.days;
    expect(days).toMatchObject({
      type: "integer",
      minimum: 7,
      maximum: 728,
      default: 42,
    });
  });
});

describe("tools/call forgiving arguments (#78)", () => {
  const callText = (result: Record<string, unknown> | undefined) =>
    (result?.content as Array<{ text: string }> | undefined)?.[0]?.text ?? "";

  it("accepts activity_id, the app tools' old spelling of id", async () => {
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "229781",
      name: "Hawk Hill",
      type: "Run",
    } as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "view-route-map",
      arguments: { activity_id: "229781" },
    });

    expect(callText(result)).not.toContain("Invalid arguments");
    expect(mockedIntervalsActivity.mock.calls[0]?.[1]).toBe("229781");
  });

  it('accepts "Half Marathon" where get-best-efforts spells it "half marathon"', async () => {
    mockedAthleteCurves.mockResolvedValue({
      list: [],
      activities: {},
    } as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "get-best-efforts",
      arguments: { distances: ["Half Marathon", "5K"] },
    });

    expect(callText(result)).not.toContain("Invalid arguments");
    expect(mockedAthleteCurves).toHaveBeenCalled();
  });

  it("reads get-best-efforts oldest/newest as its window (#151)", async () => {
    mockedAthleteCurves.mockResolvedValue({
      list: [],
      activities: {},
    } as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "get-best-efforts",
      arguments: { oldest: "2026-01-01", newest: "2026-03-31" },
    });

    expect(result?.isError).toBeFalsy();
    expect(result?.structuredContent).toMatchObject({
      window: { oldest: "2026-01-01", newest: "2026-03-31" },
    });
    expect(JSON.stringify(result?.content)).not.toContain("Ignored");
  });

  it("reads endDate as newest, with no ignored-arguments note (#175)", async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([] as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "list-activities",
      arguments: { endDate: "2026-04-12" },
    });

    expect(result?.isError).toBeFalsy();
    expect(vi.mocked(listActivities).mock.calls[0]?.[1]?.newest).toBe(
      "2026-04-12",
    );
    expect(JSON.stringify(result?.content)).not.toContain("Ignored");
  });

  it("says which keys a successful call ignored (#151)", async () => {
    mockedAthleteCurves.mockResolvedValue({
      list: [],
      activities: {},
    } as never);

    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "get-best-efforts",
      arguments: { distances: ["5km"], type: "Run" },
    });

    expect(result?.isError).toBeFalsy();
    const content = result?.content as Array<{ type: string; text: string }>;
    expect(content.at(-1)).toEqual({
      type: "text",
      text: 'Ignored argument "type" (this tool takes: id, distances, window, topN, progression, gap, sport).',
    });
  });

  it("names the unknown key and the expected ones when a call still fails", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("tools/call", {
      name: "get-activity",
      arguments: { activity: "229781" },
    });

    expect(error).toBeUndefined();
    expect(result?.isError).toBe(true);
    const text = callText(result);
    expect(text).toMatch(/^❌ Invalid arguments for get-activity: /);
    expect(text).toContain(
      'Unknown argument "activity" (this tool takes: id, includeIntervals).',
    );
    expect(mockedIntervalsActivity).not.toHaveBeenCalled();
  });
});

describe("tools/call id latest", () => {
  it('resolves id "latest" to the newest run before the handler runs', async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i555", type: "Run", start_date_local: "2026-10-01T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "i555",
      name: "Easy",
      type: "Run",
      start_date_local: "2026-10-01T07:00:00",
    } as never);
    const client = await connectTestClient();
    await client.send("tools/call", {
      name: "get-activity",
      arguments: { id: "latest" },
    });
    expect(mockedIntervalsActivity.mock.calls[0]?.[1]).toBe("i555");
  });

  it('resolves id "latest" for an app data feed', async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i556", type: "Run", start_date_local: "2026-10-01T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "i556",
      name: "Hawk Hill",
      type: "Run",
      start_date_local: "2026-10-01T07:00:00",
    } as never);
    const client = await connectTestClient();
    await client.send("tools/call", {
      name: "get-route-map-data",
      arguments: { id: "latest" },
    });
    expect(mockedIntervalsActivity.mock.calls[0]?.[1]).toBe("i556");
  });

  it("resolves both compare ids from one lookup", async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i557", type: "Run", start_date_local: "2026-10-01T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValue({
      id: "i557",
      name: "Easy",
      type: "Run",
      start_date_local: "2026-10-01T07:00:00",
    } as never);
    const client = await connectTestClient();
    await client.send("tools/call", {
      name: "compare-activities",
      arguments: { activityId1: "latest", activityId2: "latest" },
    });
    expect(vi.mocked(listActivities)).toHaveBeenCalledTimes(1);
    const ids = mockedIntervalsActivity.mock.calls.map((call) => call[1]);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ids)).toEqual(new Set(["i557"]));
  });

  it("reports the resolved id in _meta, for view-route-map", async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i558", type: "Run", start_date_local: "2026-10-01T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "i558",
      name: "Hawk Hill",
      type: "Run",
      start_date_local: "2026-10-01T07:00:00",
    } as never);
    mockedIntervalsStreams.mockResolvedValueOnce([]);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "view-route-map",
      arguments: { id: "latest" },
    });
    expect(result?._meta).toMatchObject({
      "intervals-mcp/resolvedArgs": { id: "i558" },
    });
  });

  it("reports both resolved ids in _meta, for view-compare-activities", async () => {
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i559", type: "Run", start_date_local: "2026-10-01T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValue({
      id: "i559",
      name: "Easy",
      type: "Run",
      start_date_local: "2026-10-01T07:00:00",
    } as never);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "view-compare-activities",
      arguments: { activityId1: "latest", activityId2: "latest" },
    });
    expect(result?._meta).toMatchObject({
      "intervals-mcp/resolvedArgs": {
        activityId1: "i559",
        activityId2: "i559",
      },
    });
  });

  it("has no resolvedArgs when no id was latest", async () => {
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "229781",
      name: "Hawk Hill",
      type: "Run",
    } as never);
    mockedIntervalsStreams.mockResolvedValueOnce([]);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "view-route-map",
      arguments: { id: "229781" },
    });
    expect(result?._meta ?? {}).not.toHaveProperty(
      "intervals-mcp/resolvedArgs",
    );
  });

  it('says so when there is no run to use for "latest"', async () => {
    vi.mocked(listActivities).mockResolvedValue([]);
    const client = await connectTestClient();
    const { result } = await client.send("tools/call", {
      name: "get-activity",
      arguments: { id: "latest" },
    });
    expect(result?.isError).toBe(true);
    expect(
      (result?.content as Array<{ text: string }> | undefined)?.[0]?.text,
    ).toBe(
      '❌ No run in the last 366 days to use for "latest"; pass an id from list-activities.',
    );
  });
});

describe("entry points: cards the host opens with no question (#628)", () => {
  const ENTRY_POINT = { entrypoints: [{ type: "global" }] };
  /** Each marked tool, with a line of its card's text for the days below. */
  const MARKED = {
    "view-fitness-trend": /Fitness \(CTL\): 42/,
    "view-training-load": /10(\.0+)? ?km/,
    "view-wellness": /61/,
  };

  it("marks these three tools and no other", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("tools/list");
    const tools = result?.tools as Array<{
      name: string;
      title?: string;
      inputSchema: { required?: string[] };
      _meta?: Record<string, Record<string, unknown>>;
    }>;
    const marked = tools.filter((tool) => tool._meta?.["openai/ui"]);

    expect(marked.map((tool) => tool.name).sort()).toEqual(
      Object.keys(MARKED).sort(),
    );
    for (const tool of marked) {
      expect(tool._meta?.["openai/ui"]).toEqual(ENTRY_POINT);
      // What Claude needs before it lists an app: a view, a tool the model
      // can call, no required input, and a title of 60 characters or fewer.
      expect(tool._meta?.ui?.resourceUri).toMatch(/^ui:\/\//);
      expect(tool._meta?.ui?.visibility).toBeUndefined();
      expect(tool.inputSchema.required ?? []).toEqual([]);
      expect(tool.title).toMatch(/^.{1,60}$/);
    }
  });

  it.each(Object.entries(MARKED))(
    "%s gives a useful card for empty arguments",
    async (name, expected) => {
      const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: getTimeZone(),
      }).format(new Date());
      vi.mocked(getWellness).mockResolvedValue([
        { id: day, ctl: 42, atl: 50, hrv: 61, restingHR: 48, sleepSecs: 27000 },
      ]);
      vi.mocked(listActivities).mockResolvedValue([
        {
          id: "i1",
          name: "Easy run",
          type: "Run",
          start_date_local: `${day}T00:01:00`,
          distance: 10000,
          moving_time: 3000,
        },
      ]);
      const client = await connectTestClient();

      const { result, error } = await client.send("tools/call", {
        name,
        arguments: {},
      });

      expect(error).toBeUndefined();
      expect(result?.isError).toBeFalsy();
      const content = (result?.content ?? []) as Array<{ text: string }>;
      expect(content[0]?.text).toMatch(expected);
      vi.mocked(getWellness).mockReset().mockResolvedValue([]);
    },
  );
});

/** The one app whose resource carries per-app `_meta.ui` extras (its CSP). */
const ROUTE_MAP_URI = "ui://route-map/app.html";
const TILE_ORIGIN = "https://tiles.openfreemap.org";
/** Where Claude serves its own font from. */
const HOST_FONT_ORIGIN = "https://assets.claude.ai";

describe("resources/list", () => {
  it("lists every MCP App resource with its ui:// uri and a title", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("resources/list");
    const resources = result?.resources as Array<Record<string, unknown>>;

    expect(resources.length).toBeGreaterThan(0);
    for (const resource of resources) {
      expect(String(resource.uri)).toMatch(/^ui:\/\//);
      expect(resource.mimeType).toBe("text/html;profile=mcp-app");
      expect(resource.title).toEqual(expect.stringMatching(/\S/));
    }
  });

  it("carries the card-chrome _meta each app depends on", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("resources/list");
    const resources = result?.resources as Array<Record<string, unknown>>;

    // `prefersBorder: false` on the descriptor is half of the convention —
    // the apps draw their own card, and a host border would double it.
    for (const resource of resources) {
      const meta = resource._meta as { ui?: Record<string, unknown> };
      expect(meta?.ui, `${String(resource.uri)} has no _meta.ui`).toBeTruthy();
      expect(meta.ui?.prefersBorder).toBe(false);
    }
  });
});

describe("resources/read", () => {
  it("returns the app HTML for a declared resource", async () => {
    const client = await connectTestClient();
    const list = await client.send("resources/list");
    const resources = list.result?.resources as
      | Array<{ uri: string }>
      | undefined;
    const first = resources?.[0];
    expect(first).toBeTruthy();

    const { result, error } = await client.send("resources/read", {
      uri: first!.uri,
    });

    expect(error).toBeUndefined();
    const contents = result?.contents as Array<Record<string, unknown>>;
    expect(contents[0]?.uri).toBe(first!.uri);
    // The single-file build is the whole point: a bundle that fails to
    // resolve at runtime would read as an empty or missing document here.
    expect(String(contents[0]?.text)).toContain("<html");
  });

  it("repeats the _meta on the content response, not only the descriptor", async () => {
    const client = await connectTestClient();
    const list = await client.send("resources/list");
    const resources = list.result?.resources as
      | Array<{ uri: string }>
      | undefined;
    const first = resources?.[0];
    expect(first).toBeTruthy();

    const { result } = await client.send("resources/read", { uri: first!.uri });

    // Hosts read it from the descriptor or from the content they just
    // fetched; the convention is to emit it on both.
    const contents = result?.contents as Array<{
      _meta?: { ui?: Record<string, unknown> };
    }>;
    expect(contents[0]?._meta?.ui?.prefersBorder).toBe(false);
  });

  it("allows the host's font and names the display modes on every app, twice", async () => {
    const client = await connectTestClient();
    type Meta = {
      ui: {
        availableDisplayModes: string[];
        csp: { connectDomains?: string[]; resourceDomains: string[] };
      };
    };
    const list = await client.send("resources/list");
    const resources = list.result?.resources as Array<{
      uri: string;
      _meta: Meta;
    }>;

    expect(resources).toHaveLength(9);
    for (const { uri, _meta } of resources) {
      const { result } = await client.send("resources/read", { uri });
      const [content] = (result?.contents ?? []) as Array<{ _meta: Meta }>;
      expect(content?._meta, uri).toEqual(_meta);
      expect(_meta.ui.availableDisplayModes).toEqual(["inline", "fullscreen"]);
      // An origin here can also serve scripts, so nothing else gets in.
      const map = uri.startsWith("ui://route-map/");
      expect(_meta.ui.csp, uri).toEqual({
        ...(map && { connectDomains: [TILE_ORIGIN] }),
        resourceDomains: [HOST_FONT_ORIGIN, ...(map ? [TILE_ORIGIN] : [])],
      });
    }
  });

  it("carries route-map's tile-origin CSP on the descriptor and the content", async () => {
    const client = await connectTestClient();

    const list = await client.send("resources/list");
    const resources = list.result?.resources as Array<{
      uri: string;
      _meta?: { ui?: { csp?: { connectDomains?: string[] } } };
    }>;
    const descriptor = resources.find((r) => r.uri === ROUTE_MAP_URI);
    expect(descriptor, `${ROUTE_MAP_URI} is not advertised`).toBeTruthy();

    const { result } = await client.send("resources/read", {
      uri: ROUTE_MAP_URI,
    });
    const contents = result?.contents as Array<{
      _meta?: { ui?: { csp?: { connectDomains?: string[] } } };
    }>;

    // The per-app `ui` extras are the whole reason `appResourceMeta` spreads
    // rather than returning a constant, and a dropped allowlist is invisible
    // by design: the basemap silently falls back to the offline SVG grid with
    // no error anywhere. Both halves of the spread are asserted because hosts
    // read the CSP from either.
    expect(descriptor?._meta?.ui?.csp?.connectDomains).toContain(TILE_ORIGIN);
    expect(contents[0]?._meta?.ui?.csp?.connectDomains).toContain(TILE_ORIGIN);
  });

  it("marks the page of the run heatmap, whose arguments look like route suggestions'", async () => {
    const client = await connectTestClient();
    const read = async (uri: string) => {
      const { result } = await client.send("resources/read", { uri });
      const contents = result?.contents as Array<{
        text: string;
        _meta?: { ui?: { csp?: { connectDomains?: string[] } } };
      }>;
      return contents[0]!;
    };

    const heatmap = await read("ui://route-map/heatmap.html");
    expect(heatmap.text).toMatch(/<html[^>]* data-view="heatmap"/);
    expect(heatmap._meta?.ui?.csp?.connectDomains).toContain(TILE_ORIGIN);
    expect((await read(ROUTE_MAP_URI)).text).not.toMatch(
      /<html[^>]* data-view=/,
    );
  });

  it("serves the file an export-route link names", async () => {
    const { SUNDAY_ACTIVITY, SUNDAY_ID, sundayStreams } = await import(
      "./__fixtures__/sundayRoute"
    );
    mockedIntervalsActivity.mockResolvedValue(
      structuredClone(SUNDAY_ACTIVITY) as never,
    );
    mockedIntervalsStreams.mockImplementation(
      async () => sundayStreams() as never,
    );
    const client = await connectTestClient();

    const call = await client.send("tools/call", {
      name: "export-route",
      arguments: { id: SUNDAY_ID },
    });
    const content = call.result?.content as Array<Record<string, unknown>>;
    const link = content.find((c) => c.type === "resource_link");
    expect(link).toMatchObject({
      name: `activity-${SUNDAY_ID}.gpx`,
      mimeType: "application/gpx+xml",
    });
    expect(content.some((c) => c.type === "resource")).toBe(false);

    const { result, error } = await client.send("resources/read", {
      uri: link!.uri,
    });
    expect(error).toBeUndefined();
    const [file] = (result?.contents ?? []) as Array<Record<string, unknown>>;
    expect(file).toMatchObject({
      uri: link!.uri,
      mimeType: "application/gpx+xml",
    });
    expect(Buffer.byteLength(String(file!.text))).toBe(link!.size);
    mockedIntervalsActivity.mockReset();
    mockedIntervalsStreams.mockReset();
  });

  it("rejects a uri the server does not serve", async () => {
    const client = await connectTestClient();

    const { error } = await client.send("resources/read", {
      uri: "ui://no-such-app/app.html",
    });

    expect(error).toBeTruthy();
  });
});

describe("skills over MCP (#527)", () => {
  /** A tool name as a skill names one: any name with a known tool verb. */
  const SKILL_TOOL_MENTION =
    /\b(?:get|list|view|compare|update|suggest|stitch|amend|export|manage)-[a-z]+(?:-[a-z]+)*\b/g;

  interface SkillEntry {
    uri: string;
    frontmatter: { name: string; description: string };
    resources: Array<{ uri: string; digest: string; size: number }>;
  }

  async function listSkills(
    client: Awaited<ReturnType<typeof connectTestClient>>,
  ) {
    const { result, error } = await client.send("skills/list");
    expect(error).toBeUndefined();
    return result as {
      skills: SkillEntry[];
      ttlMs: number;
      cacheScope: string;
      nextCursor?: string;
    };
  }

  it("advertises the skills extension in server/discover", async () => {
    const { discover } = await connectTestClient("skills-discover-test");

    expect(discover.capabilities).toMatchObject({
      resources: {},
      extensions: { "io.modelcontextprotocol/skills": {} },
    });
  });

  it("lists every shipped skill with its frontmatter, files and cache hint", async () => {
    const client = await connectTestClient();
    const list = await listSkills(client);

    expect(list.skills.map((s) => s.frontmatter.name)).toContain(
      "activity-writes",
    );
    expect(list.nextCursor).toBeUndefined();
    expect(list.ttlMs).toBeGreaterThan(0);
    expect(list.cacheScope).toBe("private");
    for (const skill of list.skills) {
      expect(skill.uri).toBe(`skill://${skill.frontmatter.name}/SKILL.md`);
      expect(skill.frontmatter.description).toMatch(/\S/);
      expect(skill.resources.map((r) => r.uri)).toContain(skill.uri);
    }
  });

  it("serves every listed file through resources/read, matching its digest and size", async () => {
    const client = await connectTestClient();
    const list = await listSkills(client);

    for (const skill of list.skills) {
      for (const file of skill.resources) {
        const { result, error } = await client.send("resources/read", {
          uri: file.uri,
        });
        expect(error, file.uri).toBeUndefined();
        const [content] = (result?.contents ?? []) as Array<{
          uri: string;
          mimeType: string;
          text: string;
        }>;
        expect(content?.uri).toBe(file.uri);
        expect(content?.mimeType).toBe("text/markdown");
        const bytes = Buffer.from(content!.text, "utf-8");
        const hex = createHash("sha256").update(bytes).digest("hex");
        expect(`sha256:${hex}`, file.uri).toBe(file.digest);
        expect(bytes.byteLength, file.uri).toBe(file.size);
      }
    }
  });

  it("names only tools that exist", async () => {
    const client = await connectTestClient();
    const tools = (await client.send("tools/list")).result?.tools as Array<{
      name: string;
    }>;
    const names = new Set(tools.map((tool) => tool.name));
    const list = await listSkills(client);

    for (const skill of list.skills) {
      for (const file of skill.resources) {
        const read = await client.send("resources/read", { uri: file.uri });
        const [content] = (read.result?.contents ?? []) as Array<{
          text: string;
        }>;
        for (const mention of content!.text.match(SKILL_TOOL_MENTION) ?? []) {
          expect(names, `${file.uri} names ${mention}`).toContain(mention);
        }
      }
    }
  });

  it("tells a scheduled task to turn off every tool that writes (#608)", async () => {
    const client = await connectTestClient();
    const tools = (await client.send("tools/list")).result?.tools as Array<{
      name: string;
      annotations?: { readOnlyHint?: boolean };
    }>;
    const read = await client.send("resources/read", {
      uri: "skill://scheduled-messages/SKILL.md",
    });
    const [content] = (read.result?.contents ?? []) as Array<{ text: string }>;
    const step = /The write tools are ([^.]*)\./.exec(content!.text)?.[1] ?? "";

    expect([...step.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort()).toEqual(
      tools
        .filter((tool) => tool.annotations?.readOnlyHint !== true)
        .map((tool) => tool.name)
        .sort(),
    );
  });

  it("returns one entry from skills/get and refuses an unknown uri with -32602", async () => {
    const client = await connectTestClient();
    const [first] = (await listSkills(client)).skills;

    const got = await client.send("skills/get", { uri: first!.uri });
    const missing = await client.send("skills/get", {
      uri: "skill://no-such-skill/SKILL.md",
    });

    expect(got.error).toBeUndefined();
    expect(got.result?.skill).toEqual(first);
    expect(missing.error?.code).toBe(-32602);
  });

  it("refuses a cursor, since every skill fits on one page", async () => {
    const client = await connectTestClient();

    const { error } = await client.send("skills/list", { cursor: "2" });

    expect(error?.code).toBe(-32602);
  });

  it("refuses a skill file the catalog does not hold", async () => {
    const client = await connectTestClient();

    const { error } = await client.send("resources/read", {
      uri: "skill://activity-writes/references/missing.md",
    });

    expect(error?.code).toBe(-32602);
  });

  it("serves no skills to a 2025-era client", async () => {
    const client = await connectTestClient();

    const init = await client.sendLegacy("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "claude-ai", version: "0.1.0" },
    });
    const list = await client.sendLegacy("skills/list", {});
    const read = await client.sendLegacy("resources/read", {
      uri: "skill://activity-writes/SKILL.md",
    });

    const capabilities = init.result?.capabilities as Record<string, unknown>;
    expect(capabilities.extensions).toBeUndefined();
    expect(list.error?.code).toBe(-32601);
    expect(read.error).toBeTruthy();
  });
});

describe("prompts", () => {
  it("lists prompts with names, titles and descriptions", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("prompts/list");
    const prompts = result?.prompts as Array<Record<string, unknown>>;

    expect(prompts.length).toBeGreaterThan(0);
    for (const prompt of prompts) {
      expect(typeof prompt.name).toBe("string");
      expect(prompt.title).toEqual(expect.stringMatching(/\S/));
      expect(typeof prompt.description).toBe("string");
    }
  });

  it("renders a prompt's messages through prompts/get", async () => {
    const client = await connectTestClient();
    const list = await client.send("prompts/list");
    const prompts = list.result?.prompts as Array<{ name: string }> | undefined;
    const first = prompts?.[0];
    expect(first).toBeTruthy();

    const { result, error } = await client.send("prompts/get", {
      name: first!.name,
      arguments: {},
    });

    expect(error).toBeUndefined();
    const messages = result?.messages as Array<{
      role: string;
      content: { type: string; text: string };
    }>;
    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0]?.content.type).toBe("text");
    expect(messages[0]?.content.text.length).toBeGreaterThan(0);
  });

  it("lists the race-readiness, run-debrief and injury-check workflows with titles", async () => {
    const client = await connectTestClient();
    const { result } = await client.send("prompts/list");
    const prompts = result?.prompts as Array<{ name: string; title: string }>;

    for (const name of ["race-readiness", "run-debrief", "injury-check"]) {
      const prompt = prompts.find((p) => p.name === name);
      expect(prompt?.title, name).toMatch(/\S/);
    }
  });

  it("reviews 12 weeks of activities for weeks: 12", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("prompts/get", {
      name: "weekly-review",
      arguments: { weeks: "12" },
    });

    expect(error).toBeUndefined();
    const messages = result?.messages as Array<{ content: { text: string } }>;
    const text = messages[0]?.content.text ?? "";
    expect(text).toContain("get-training-load with days=84");
    expect(text).toMatch(
      /list-activities with oldest=\d{4}-\d{2}-\d{2}, newest=\d{4}-\d{2}-\d{2}/,
    );
  });

  it("rejects weeks: 100 with Invalid Params (-32602)", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("prompts/get", {
      name: "weekly-review",
      arguments: { weeks: "100" },
    });

    expect(result).toBeUndefined();
    expect(error?.code).toBe(-32602);
    expect(error?.message).toContain(
      "weeks must be a whole number from 1 to 52",
    );
  });

  it("completes a prompt argument through completion/complete", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("completion/complete", {
      ref: { type: "ref/prompt", name: "race-readiness" },
      argument: { name: "distance", value: "ha" },
    });

    expect(error).toBeUndefined();
    expect(result?.completion).toMatchObject({ values: ["half marathon"] });
  });

  it("completes nothing for a resource template reference", async () => {
    const client = await connectTestClient();
    const { result, error } = await client.send("completion/complete", {
      ref: { type: "ref/resource", uri: "ui://route-map/app.html" },
      argument: { name: "x", value: "" },
    });

    expect(error).toBeUndefined();
    expect(result?.completion).toMatchObject({ values: [] });
  });

  it("answers an unknown prompt with Invalid Params (-32602), not Internal Error", async () => {
    const client = await connectTestClient();

    const { result, error } = await client.send("prompts/get", {
      name: "no-such-prompt",
      arguments: {},
    });

    // The same code resources/read gives an unknown uri: the request was
    // wrong, not the server.
    expect(result).toBeUndefined();
    expect(error?.code).toBe(-32602);
    expect(error?.message).toBe("Unknown prompt: no-such-prompt");
  });
});

/**
 * The athlete's intervals.icu zone (#56) reaches what a host receives: the
 * instructions in server/discover and the "today" behind id "latest". TZ=UTC
 * is compose's default, which means "follow the athlete".
 */
describe("athlete time zone over the wire", () => {
  const originalTz = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = "UTC";
    setAthleteTimeZone("Australia/Sydney");
  });

  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
    setAthleteTimeZone(null);
    vi.useRealTimers();
  });

  it("names the athlete's zone in the server/discover instructions", async () => {
    const { discover } = await connectTestClient("athlete-zone-discover");
    expect(discover.instructions).toContain("Australia/Sydney");
  });

  /** The newest date of the first window id "latest" lists, at 21:30 UTC. */
  async function latestWindowNewest(): Promise<string | undefined> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-04T21:30:00Z"));
    vi.mocked(listActivities).mockResolvedValueOnce([
      { id: "i560", type: "Run", start_date_local: "2026-10-05T07:00:00" },
    ] as never);
    mockedIntervalsActivity.mockResolvedValueOnce({
      id: "i560",
      name: "Easy",
      type: "Run",
    } as never);
    const client = await connectTestClient();
    await client.send("tools/call", {
      name: "get-activity",
      arguments: { id: "latest" },
    });
    return vi.mocked(listActivities).mock.calls[0]?.[1]?.newest;
  }

  it('dates "latest" by the athlete\'s zone: already the 5th in Sydney', async () => {
    expect(await latestWindowNewest()).toBe("2026-10-05");
  });

  it('dates "latest" by UTC when the athlete has no zone', async () => {
    setAthleteTimeZone(null);
    expect(await latestWindowNewest()).toBe("2026-10-04");
  });

  it("keeps the instructions within budget for the longest athlete zone", async () => {
    setAthleteTimeZone(LONGEST_TIME_ZONE);
    const { discover } = await connectTestClient("athlete-zone-budget");
    const text = discover.instructions as string;
    expect(text).toContain(LONGEST_TIME_ZONE);
    expect(text.length).toBeLessThanOrEqual(MAX_INSTRUCTIONS_CHARS);
  });
});
