import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CallCancelledError,
  type CallScope,
  runInCallScope,
} from "../callScope";
import { getTimeZone } from "../config";
import { HttpError, RateLimitError, RequestTimeoutError } from "../fetchClient";
import {
  createManualActivity,
  getActivity,
  type IntervalsActivity,
  listActivities,
  listGear,
} from "../intervalsClient";
import { logActivityTool } from "./logActivity";
import { LogActivityOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../intervalsClient")>();
  return {
    ...actual,
    listActivities: vi.fn(),
    createManualActivity: vi.fn(),
    getActivity: vi.fn(),
    listGear: vi.fn(),
  };
});

vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return { ...actual, getTimeZone: vi.fn() };
});

const mockedZone = vi.mocked(getTimeZone);
const mockedList = vi.mocked(listActivities);
const mockedPost = vi.mocked(createManualActivity);
const mockedGet = vi.mocked(getActivity);
const mockedGear = vi.mocked(listGear);

const INPUT = {
  date: "2031-03-02",
  startTime: "07:00",
  distanceKm: 8,
  movingTimeSec: 2700,
  rpe: 3,
};
const ENTRY = {
  start_date_local: "2031-03-02T07:00:00",
  type: "Run",
  name: "Run",
  distance: 8000,
  moving_time: 2700,
  icu_rpe: 3,
};

function activity(
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity {
  return {
    id: "i900",
    ...ENTRY,
    elapsed_time: 2700,
    icu_training_load: 41,
    gear: { id: "g1", name: null },
    ...overrides,
  } as IntervalsActivity;
}

/** Another activity on the calendar, by local start and length. */
const other = (start: string, overrides: Partial<IntervalsActivity> = {}) =>
  activity({
    id: "i555",
    name: "Other Run",
    start_date_local: start,
    moving_time: 1800,
    elapsed_time: 1800,
    ...overrides,
  });

const NO_DURATION = { moving_time: null, elapsed_time: null };

function run(input: Record<string, unknown> = {}, context?: unknown) {
  return logActivityTool.execute(
    logActivityTool.inputSchema.parse({ ...INPUT, ...input }),
    "test-token",
    undefined,
    context as never,
  );
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0]?.text ?? "";

beforeEach(() => {
  vi.resetAllMocks();
  mockedZone.mockReturnValue("Australia/Sydney");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  // 12:00 on 3 March in Sydney.
  vi.setSystemTime(new Date("2031-03-03T01:00:00Z"));
  mockedList.mockResolvedValue([]);
  mockedPost.mockResolvedValue({ id: "i900" });
  mockedGet.mockResolvedValue(activity());
  mockedGear.mockResolvedValue([{ id: "g1", name: "Example Shoe" }] as never);
  return () => vi.useRealTimers();
});

describe("logActivityTool input schema", () => {
  const parse = (input: Record<string, unknown>) =>
    logActivityTool.inputSchema.safeParse({ ...INPUT, ...input }).success;

  it("needs a real date, a 24-hour start time, a distance and a time", () => {
    expect(parse({})).toBe(true);
    expect(parse({ date: "2031-02-30" })).toBe(false);
    expect(parse({ startTime: "7am" })).toBe(false);
    expect(parse({ startTime: undefined })).toBe(false);
    expect(parse({ distanceKm: undefined })).toBe(false);
    expect(parse({ movingTimeSec: undefined })).toBe(false);
  });

  it("takes 0.1 to 500 km and 10 seconds to 48 hours", () => {
    expect(parse({ distanceKm: 0 })).toBe(false);
    expect(parse({ distanceKm: 0.09 })).toBe(false);
    expect(parse({ distanceKm: 0.1 })).toBe(true);
    expect(parse({ distanceKm: 501 })).toBe(false);
    expect(parse({ movingTimeSec: 9 })).toBe(false);
    expect(parse({ movingTimeSec: 172_800 })).toBe(true);
    expect(parse({ movingTimeSec: 172_801 })).toBe(false);
  });

  it("takes run types only, and no blank text", () => {
    expect(parse({ type: "TrailRun" })).toBe(true);
    expect(parse({ type: "Ride" })).toBe(false);
    expect(parse({ name: " " })).toBe(false);
    expect(parse({ description: "" })).toBe(false);
    expect(parse({ rpe: 11 })).toBe(false);
    expect(parse({ feel: 0 })).toBe(false);
  });
});

describe("logActivityTool writes", () => {
  it("sends one entry and echoes what was stored, gear and load included", async () => {
    const result = await run({ description: "Legs fine", feel: 2 });

    expect(mockedPost).toHaveBeenCalledOnce();
    expect(mockedPost).toHaveBeenCalledWith("test-token", {
      ...ENTRY,
      description: "Legs fine",
      feel: 2,
    });
    expect(mockedGet).toHaveBeenCalledWith("test-token", "i900", {
      skipCache: true,
    });
    expect(result.isError).toBeUndefined();
    const structured = LogActivityOutputSchema.parse(result.structuredContent);
    expect(structured.logged).toBe(true);
    expect(structured.activity).toMatchObject({
      activity_id: "i900",
      distance_km: 8,
      moving_time_s: 2700,
      training_load: 41,
      gear_id: "g1",
      gear_name: "Example Shoe",
    });
    expect(textOf(result)).toContain("training load 41");
    expect(textOf(result)).toContain(
      'Gear: "Example Shoe" [g1], chosen by intervals.icu',
    );
    expect(textOf(result)).toContain("it can be a duplicate");
  });

  it("names the gear id when the gear list cannot be read", async () => {
    mockedGear.mockRejectedValue(new Error("down"));
    expect(textOf(await run())).toContain("Gear: [g1], chosen");
  });

  it("says when there is no gear and no training load", async () => {
    mockedGet.mockResolvedValue(
      activity({ gear: null, icu_training_load: null }),
    );
    const result = await run();
    expect(textOf(result)).toContain("Gear: none.");
    expect(textOf(result)).toContain("45:00, RPE 3, no training load");
    const structured = LogActivityOutputSchema.parse(result.structuredContent);
    expect(structured.activity?.training_load).toBeNull();
    expect(structured.warnings.join(" ")).toContain(
      "computed no training load",
    );
  });

  it("keeps a load of 0 as a load", async () => {
    mockedGet.mockResolvedValue(activity({ icu_training_load: 0 }));
    const result = await run();
    expect(textOf(result)).toContain("training load 0");
    expect(textOf(result)).not.toContain("computed no training load");
  });

  it("warns for each value intervals.icu did not store as sent", async () => {
    mockedGet.mockResolvedValue(
      activity({ icu_rpe: null, description: null, distance: 7000 }),
    );
    const { warnings } = LogActivityOutputSchema.parse(
      (await run({ description: "Legs fine" })).structuredContent,
    );
    expect(warnings).toContain(
      'rpe was not stored as sent: sent "3", the activity now shows nothing.',
    );
    expect(warnings.join(" ")).toContain("description was not stored as sent");
    expect(warnings.join(" ")).toContain("distance (m) was not stored as sent");
    expect(warnings.join(" ")).not.toContain("name was not stored");
  });
});

describe("logActivityTool stored values", () => {
  it.each<[string, Partial<IntervalsActivity>]>([
    ["start", { start_date_local: "2031-03-02T08:00:00" }],
    ["type", { type: "TrailRun" }],
    ["name", { name: "Morning Run" }],
    ["moving time (s)", { moving_time: 2600 }],
    ["description", { description: "Other" }],
    ["rpe", { icu_rpe: 4 }],
    ["feel", { feel: 3 }],
    ["distance (m)", { distance: 7900 }],
    ["distance (m)", { distance: 8100 }],
  ])(
    "warns about %s alone when only it differs (%o)",
    async (field, stored) => {
      mockedGet.mockResolvedValue(
        activity({ description: "Legs fine", feel: 2, ...stored }),
      );
      const { warnings } = LogActivityOutputSchema.parse(
        (await run({ description: "Legs fine", feel: 2 })).structuredContent,
      );
      const differing = warnings.filter((w) =>
        w.includes("not stored as sent"),
      );
      expect(differing).toHaveLength(1);
      expect(differing[0]).toContain(`${field} was not stored as sent`);
    },
  );
});

describe("logActivityTool pace limits", () => {
  it.each([
    [719, false],
    [720, true],
    [14_400, true],
    [14_401, false],
  ])("8 km in %i s: sent %s", async (movingTimeSec, sent) => {
    await run({ movingTimeSec });
    expect(mockedPost).toHaveBeenCalledTimes(sent ? 1 : 0);
  });
});

describe("logActivityTool calls in flight together", () => {
  it("sends one POST for two, and refuses the second as an overlap", async () => {
    const stored: IntervalsActivity[] = [];
    mockedList.mockImplementation(async () => [...stored]);
    mockedPost.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      stored.push(activity());
      return { id: "i900" };
    });
    const results = await Promise.all([run(), run()]);
    expect(mockedPost).toHaveBeenCalledOnce();
    expect(results[0]?.isError).toBeUndefined();
    expect(textOf(results[1] as never)).toContain('overlaps "Run" [i900]');
  });

  it("lets the next call run after one that failed", async () => {
    mockedList.mockRejectedValueOnce(new Error("down"));
    const [failed, next] = await Promise.all([run(), run()]);
    expect(failed.isError).toBe(true);
    expect(next.isError).toBeUndefined();
    expect(mockedPost).toHaveBeenCalledOnce();
  });
});

describe("logActivityTool clock changes", () => {
  // Sydney skips 02:00 to 03:00 on 5 October 2031 and repeats it on 6 April.
  const SPRING = { date: "2031-10-05", startTime: "01:30" };
  const HOUR = { movingTimeSec: 3600 };
  const AUTUMN = { date: "2031-04-06", startTime: "02:30" };

  it("refuses a start that the clock skips", async () => {
    vi.setSystemTime(new Date("2031-10-06T00:00:00Z"));
    const result = await run({ ...SPRING, startTime: "02:30" });
    expect(textOf(result)).toContain(
      "2031-10-05 02:30 does not exist in Australia/Sydney",
    );
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("refuses a run that really ends an hour later, after now", async () => {
    // 03:05 local. The run ends at 03:30.
    vi.setSystemTime(new Date("2031-10-04T16:05:00Z"));
    const result = await run({ ...SPRING, ...HOUR });
    expect(textOf(result)).toContain("would end at 2031-10-05 03:30");
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it.each([
    ["start_date", { start_date: "2031-10-04T16:10:00Z" }],
    ["the local time alone", {}],
  ])("sees an overlap past the skipped hour, by %s", async (_label, utc) => {
    vi.setSystemTime(new Date("2031-10-06T00:00:00Z"));
    mockedList.mockResolvedValue([other("2031-10-05T03:10:00", utc)]);
    expect(textOf(await run({ ...SPRING, ...HOUR }))).toContain("overlaps");
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("logs a run in a repeated hour that no reading of the clock overlaps", async () => {
    vi.setSystemTime(new Date("2031-04-07T00:00:00Z"));
    // 01:30 to 02:15 on the first pass.
    mockedList.mockResolvedValue([
      other("2031-04-06T01:30:00", {
        start_date: "2031-04-05T14:30:00Z",
        elapsed_time: 2700,
      }),
    ]);
    await run(AUTUMN);
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it("asks the athlete when only one reading of a repeated time overlaps", async () => {
    vi.setSystemTime(new Date("2031-04-07T00:00:00Z"));
    // 01:30 to the second 02:00.
    mockedList.mockResolvedValue([
      other("2031-04-06T01:30:00", {
        start_date: "2031-04-05T14:30:00Z",
        elapsed_time: 5400,
      }),
    ]);
    const asked = await run(AUTUMN, { clientElicitation: true });
    expect(JSON.stringify(asked.inputRequired)).toContain(
      "could not be ruled out",
    );
    const refused = await run(AUTUMN);
    expect(textOf(refused)).toContain("could not be ruled out");
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("takes a repeated time that has ended on its first reading", async () => {
    // 02:50 on the first pass; the second 02:15 to 02:45 is still to come.
    vi.setSystemTime(new Date("2031-04-05T15:50:00Z"));
    await run({ ...AUTUMN, startTime: "02:15", movingTimeSec: 1800 });
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it("places an activity in a repeated hour by its start_date", async () => {
    vi.setSystemTime(new Date("2031-04-07T00:00:00Z"));
    // The second 02:00. The run is over at the first 02:10.
    mockedList.mockResolvedValue([
      other("2031-04-06T02:00:00", { start_date: "2031-04-05T16:00:00Z" }),
    ]);
    await run({ ...AUTUMN, startTime: "01:30", movingTimeSec: 2400 });
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it.each([
    ["local time", "2031-03-02T07:10:00", "2031-03-02T07:10:00Z"],
    ["start_date", "2031-03-01T20:10:00", "2031-03-01T20:10:00Z"],
  ])(
    "refuses an overlap by %s with an activity from another zone",
    async (_l, local, utc) => {
      mockedList.mockResolvedValue([other(local, { start_date: utc })]);
      expect(textOf(await run())).toContain("overlaps");
      expect(mockedPost).not.toHaveBeenCalled();
    },
  );
});

describe("logActivityTool refusals send nothing", () => {
  it.each([
    ["a future date", { date: "2031-03-04" }, "after now"],
    [
      "a run that ends after now",
      { date: "2031-03-03", startTime: "11:30" },
      "after now",
    ],
    ["minutes sent as seconds", { movingTimeSec: 45 }, "not a running pace"],
    ["metres sent as km", { distanceKm: 0.1 }, "not a running pace"],
  ])("%s", async (_label, input, text) => {
    const result = await run(input);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("❌ Nothing was logged.");
    expect(textOf(result)).toContain(text);
    expect(mockedList).not.toHaveBeenCalled();
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("takes a run that ended a moment ago today", async () => {
    mockedGet.mockResolvedValue(
      activity({ start_date_local: "2031-03-03T11:15:00" }),
    );
    await run({ date: "2031-03-03", startTime: "11:15" });
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it("an overlap, naming the activity, from a fresh list that starts two days before", async () => {
    mockedList.mockResolvedValue([other("2031-03-02T07:30:00")]);
    const result = await run();
    expect(mockedList).toHaveBeenCalledWith(
      "test-token",
      { oldest: "2031-02-28", newest: "2031-03-02" },
      undefined,
      { skipCache: true },
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      '"Other Run" [i555] (Run, started 2031-03-02 07:30, 30:00 elapsed)',
    );
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("an activity from the day before that ran past midnight", async () => {
    mockedList.mockResolvedValue([
      other("2031-03-01T23:30:00", { moving_time: 3600, elapsed_time: 3600 }),
    ]);
    const result = await run({ startTime: "00:15" });
    expect(result.isError).toBe(true);
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("an overlap that only the elapsed time shows", async () => {
    mockedList.mockResolvedValue([
      other("2031-03-02T06:00:00", { moving_time: 1800, elapsed_time: 5400 }),
    ]);
    expect((await run()).isError).toBe(true);
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("an activity after midnight, when the run itself passes it", async () => {
    mockedList.mockResolvedValue([other("2031-03-02T00:10:00")]);
    const result = await run({ date: "2031-03-01", startTime: "23:45" });
    expect(mockedList.mock.calls[0]?.[1]).toEqual({
      oldest: "2031-02-27",
      newest: "2031-03-02",
    });
    expect(result.isError).toBe(true);
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("logs a run that only touches its neighbours", async () => {
    mockedList.mockResolvedValue([
      other("2031-03-02T06:30:00"),
      other("2031-03-02T07:45:00"),
    ]);
    expect((await run()).isError).toBeUndefined();
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it.each(["07:00", "07:20"])(
    "an activity with no duration that starts inside the run, at %s",
    async (time) => {
      mockedList.mockResolvedValue([
        other(`2031-03-02T${time}:00`, NO_DURATION),
      ]);
      expect(textOf(await run())).toContain("overlaps");
      expect(mockedPost).not.toHaveBeenCalled();
    },
  );

  it("a 38-hour activity that started two days before", async () => {
    mockedList.mockResolvedValue([
      other("2031-02-28T20:00:00", { elapsed_time: 38 * 3600 }),
    ]);
    const result = await run();
    expect(mockedList.mock.calls[0]?.[1].oldest).toBe("2031-02-28");
    expect(textOf(result)).toContain("overlaps");
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("an earlier activity with no stored duration, when the client cannot confirm", async () => {
    mockedList.mockResolvedValue([other("2031-03-02T06:30:00", NO_DURATION)]);
    const result = await run();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'An overlap with "Other Run" [i555] (Run, started 2031-03-02 06:30, no stored duration) could not be ruled out.',
    );
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it.each([
    ["01:00", false],
    ["00:59", true],
  ])("doubts a stub from up to 6 hours before: %s", async (time, sent) => {
    mockedList.mockResolvedValue([other(`2031-03-02T${time}:00`, NO_DURATION)]);
    const result = await run();
    expect(mockedPost).toHaveBeenCalledTimes(sent ? 1 : 0);
    if (sent) expect(textOf(result)).not.toContain("could not be ruled out");
  });
});

describe("logActivityTool confirmation", () => {
  const ELICIT = { clientElicitation: true };
  const answered = (action: string, state?: string) => ({
    ...ELICIT,
    inputResponses: {
      confirm_write: {
        action,
        ...(action === "accept" && { content: { confirm: true } }),
      },
    },
    requestState: state,
  });
  // biome-ignore lint/suspicious/noExplicitAny: reads the raw elicitation.
  const asked = (result: any) => result.inputRequired;

  it("shows the whole entry and the gear and load effects, and sends nothing yet", async () => {
    const result = await run({ description: "Legs fine", feel: 2 }, ELICIT);
    const { message } = asked(result).inputRequests.confirm_write.params;
    for (const part of [
      "Name: Run",
      "Start: Sun 2031-03-02 07:00",
      "Distance: 8 km",
      "Moving time: 45:00",
      "RPE: 3",
      "Feel: 2",
      "Legs fine",
      "can give the run your default shoe and add the distance to that shoe",
      "can also compute a training load",
      "it can be a duplicate",
    ]) {
      expect(message).toContain(part);
    }
    expect(mockedPost).not.toHaveBeenCalled();
  });

  const FULL = { name: "Easy", description: "Legs fine", feel: 2 };

  it("sends the entry on an accept for the same entry", async () => {
    const state = asked(await run(FULL, ELICIT)).requestState;
    await run(FULL, answered("accept", state));
    expect(mockedPost).toHaveBeenCalledOnce();
  });

  it.each([
    ["date", { date: "2031-03-01" }],
    ["start time", { startTime: "07:01" }],
    ["type", { type: "TrailRun" }],
    ["distance", { distanceKm: 9 }],
    ["moving time", { movingTimeSec: 2701 }],
    ["name", { name: "Easy run" }],
    ["description", { description: "Legs sore" }],
    ["RPE", { rpe: 4 }],
    ["feel", { feel: 3 }],
  ])("asks again when the accept was for another %s", async (_l, change) => {
    const state = asked(await run(FULL, ELICIT)).requestState;
    const again = await run({ ...FULL, ...change }, answered("accept", state));
    expect(asked(again)).toBeDefined();
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it("names an activity with no duration in the form, and binds the accept to it", async () => {
    const before = asked(await run({}, ELICIT)).requestState;
    mockedList.mockResolvedValue([other("2031-03-02T06:30:00", NO_DURATION)]);
    const again = asked(await run({}, answered("accept", before)));
    expect(again.inputRequests.confirm_write.params.message).toContain(
      "[i555] (Run, started 2031-03-02 06:30, no stored duration) could not be ruled out",
    );
    expect(mockedPost).not.toHaveBeenCalled();

    const result = await run({}, answered("accept", again.requestState));
    expect(mockedPost).toHaveBeenCalledOnce();
    expect(textOf(result)).toContain("could not be ruled out");
  });

  it.each([
    ["decline", "came back declined"],
    ["cancel", "was not answered"],
  ])("sends nothing on a %s and says which", async (action, says) => {
    const result = await run({}, answered(action));
    expect(mockedPost).not.toHaveBeenCalled();
    expect(textOf(result)).toContain(
      `was not logged: The confirmation ${says}`,
    );
    expect(
      LogActivityOutputSchema.parse(result.structuredContent),
    ).toMatchObject({ logged: false, activity: null });
    if (action === "cancel") {
      expect(JSON.stringify(result)).not.toContain("declined");
    }
  });
});

describe("logActivityTool failures", () => {
  const http = (status: number) =>
    new HttpError(`HTTP ${status}`, { status, statusText: "x", data: "" });

  it.each([
    ["a timeout", new RequestTimeoutError("https://example.test", 1000)],
    ["a 5xx", http(503)],
    ["a network fault", new TypeError("fetch failed")],
  ])(
    "says the run may exist after %s, and never retries",
    async (_l, error) => {
      mockedPost.mockRejectedValue(error);
      const result = await run();
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("may already have been logged");
      expect(textOf(result)).toContain("list-activities");
      expect(textOf(result)).toContain("check again after a minute");
      expect(mockedPost).toHaveBeenCalledOnce();
      expect(mockedGet).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a 422", http(422)],
    [
      "a rate limit",
      new RateLimitError(
        "limit",
        { status: 429, statusText: "x", data: "" },
        { observedAt: 0, retryAfterSeconds: 60 },
        60,
        "Wait.",
      ),
    ],
    ["a cancel before it was sent", new CallCancelledError("POST")],
  ])("reports a plain failure after %s", async (_label, error) => {
    mockedPost.mockRejectedValue(error);
    const result = await run();
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain("may already");
  });

  it.each([
    [
      "a timeout",
      () =>
        mockedPost.mockRejectedValue(
          new RequestTimeoutError("https://example.test", 1000),
        ),
      { error_class: "RequestTimeoutError" },
    ],
    [
      "a failed re-read",
      () => mockedGet.mockRejectedValue(http(500)),
      { error_class: "HttpError", http_status: 500 },
    ],
  ])("notes the failure for the log line after %s", async (_l, fail, noted) => {
    fail();
    const scope: CallScope = {};
    await runInCallScope(scope, () => run());
    expect(scope.failure).toMatchObject(noted);
  });

  it("gives the new id when the re-read fails", async () => {
    mockedGet.mockRejectedValue(http(500));
    const result = await run();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("answered with activity i900");
    expect(textOf(result)).toContain("do not send the run again");
  });

  it("sends nothing when the list cannot be read", async () => {
    mockedList.mockRejectedValue(http(500));
    const result = await run();
    expect(textOf(result)).toContain("Failed to log the run on 2031-03-02");
    expect(mockedPost).not.toHaveBeenCalled();
  });
});
