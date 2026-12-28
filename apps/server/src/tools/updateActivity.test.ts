import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound } from "../__fixtures__";
import {
  CallCancelledError,
  type CallScope,
  runInCallScope,
} from "../callScope";
import { HttpError, RateLimitError, RequestTimeoutError } from "../fetchClient";
import {
  getActivity,
  type IntervalsActivity,
  type IntervalsGear,
  listGear,
  updateActivity as putActivity,
} from "../intervalsClient";
import { ActivityWriteOutputSchema } from "./outputs";
import { updateActivityTool } from "./updateActivity";

vi.mock("../intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../intervalsClient")>();
  return {
    ...actual,
    getActivity: vi.fn(),
    updateActivity: vi.fn(),
    listGear: vi.fn(),
  };
});

vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return { ...actual, getIntervalsApiKey: vi.fn(() => "test-token") };
});

const mockedGetActivity = vi.mocked(getActivity);
const mockedPut = vi.mocked(putActivity);
const mockedListGear = vi.mocked(listGear);

function activity(
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity {
  return {
    id: "555",
    start_date_local: "2026-09-20T07:00:00",
    name: "Morning Run",
    description: null,
    gear: null,
    icu_rpe: null,
    feel: null,
    ...overrides,
  } as IntervalsActivity;
}

const gearList: IntervalsGear[] = [
  { id: "g1", name: "Pegasus", retired: null },
  { id: "g2", name: "Old Trainers", retired: "2026-01-01" },
];

describe("updateActivityTool input schema", () => {
  it("rejects rpe below 1", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", rpe: 0 }).success,
    ).toBe(false);
  });
  it("rejects rpe above 10", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", rpe: 11 }).success,
    ).toBe(false);
  });
  it("rejects feel above 5", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", feel: 6 }).success,
    ).toBe(false);
  });
  it("rejects a non-integer feel", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", feel: 2.5 })
        .success,
    ).toBe(false);
  });
  it("accepts a bare name change", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", name: "x" })
        .success,
    ).toBe(true);
  });
  it("rejects an empty name", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", name: "" }).success,
    ).toBe(false);
  });
  it("rejects a whitespace-only name", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", name: "   " })
        .success,
    ).toBe(false);
  });
  it("rejects a whitespace-only description in append mode", () => {
    const result = updateActivityTool.inputSchema.safeParse({
      id: "555",
      description: "   ",
      descriptionMode: "append",
    });
    expect(result.success).toBe(false);
  });
  it("rejects an empty description in append mode", () => {
    const result = updateActivityTool.inputSchema.safeParse({
      id: "555",
      description: "",
      descriptionMode: "append",
    });
    expect(result.success).toBe(false);
  });
  it("accepts an empty description in replace mode (an explicit clear)", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({
        id: "555",
        description: "",
        descriptionMode: "replace",
      }).success,
    ).toBe(true);
  });
  it("accepts an empty description with no descriptionMode (replace is the default)", () => {
    expect(
      updateActivityTool.inputSchema.safeParse({ id: "555", description: "" })
        .success,
    ).toBe(true);
  });
  it("rejects descriptionMode without description", () => {
    const result = updateActivityTool.inputSchema.safeParse({
      id: "555",
      descriptionMode: "append",
    });
    expect(result.success).toBe(false);
  });
});

describe("updateActivityTool.execute", () => {
  beforeEach(() => {
    mockedGetActivity.mockReset();
    mockedPut.mockReset();
    mockedListGear.mockReset();
  });

  it("rejects a call with no mutating fields, before any network call", async () => {
    const result = await updateActivityTool.execute(
      { id: "555" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Nothing to update");
    expect(mockedGetActivity).not.toHaveBeenCalled();
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("always does a fresh read before writing", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockResolvedValueOnce(activity({ name: "Evening Run" }));
    mockedGetActivity.mockResolvedValueOnce(activity({ name: "Evening Run" }));

    await updateActivityTool.execute(
      { id: "555", name: "Evening Run" } as never,
      "test-token",
    );

    expect(mockedGetActivity).toHaveBeenNthCalledWith(1, "test-token", "555", {
      skipCache: true,
    });
  });

  it("refuses a description with no descriptionMode that would drop the existing text, with no gear read and no PUT", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Race notes: 10k PB, windy" }),
    );
    // Everything an overwrite would need, so only the guard can stop it.
    mockedListGear.mockResolvedValueOnce(gearList);
    mockedPut.mockResolvedValueOnce(
      activity({ description: "Felt strong", gear: { id: "g1", name: null } }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Felt strong", gear: { id: "g1", name: null } }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", description: "Felt strong", gearId: "g1" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text.startsWith("❌")).toBe(true);
    expect(text).toContain("Activity 555 was not updated");
    expect(text).toContain('25 chars ("Race notes: 10k PB, windy")');
    expect(text).toContain('"append"');
    expect(text).toContain('"replace"');
    expect(mockedGetActivity).toHaveBeenCalledTimes(1);
    expect(mockedListGear).not.toHaveBeenCalled();
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("caps the refusal's preview of a long existing description at 120 characters", async () => {
    const existing = "y".repeat(300);
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: existing }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", description: "Felt strong" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(`300 chars ("${"y".repeat(120)}...")`);
    expect(text).not.toContain("y".repeat(121));
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("refuses an empty description with no descriptionMode when the activity has one, so a clear needs replace", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedPut.mockResolvedValueOnce(activity({ description: null }));
    mockedGetActivity.mockResolvedValueOnce(activity({ description: null }));

    const result = await updateActivityTool.execute(
      { id: "555", description: "" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('14 chars ("Existing notes")');
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("writes a description with no descriptionMode when the existing one is whitespace-only", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity({ description: "  \n" }));
    mockedPut.mockResolvedValueOnce(activity({ description: "Felt strong" }));
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Felt strong" }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", description: "Felt strong" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      description: "Felt strong",
    });
    expect(result.content[0]?.text).not.toContain("Removed");
  });

  it("writes a description with no descriptionMode when it already contains the existing text", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes\n" }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ description: "Existing notes\n\nFelt strong" }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes\n\nFelt strong" }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", description: "Existing notes\n\nFelt strong" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      description: "Existing notes\n\nFelt strong",
    });
    expect(result.content[0]?.text).not.toContain("Removed");
  });

  it("replaces the description when descriptionMode is replace, and the text reply quotes the removed text", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedPut.mockResolvedValueOnce(activity({ description: "New text" }));
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "New text" }),
    );

    const result = await updateActivityTool.execute(
      {
        id: "555",
        description: "New text",
        descriptionMode: "replace",
      } as never,
      "test-token",
    );

    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      description: "New text",
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain(
      'description to 8 chars ("New text"). Removed the previous description: 14 chars ("Existing notes").',
    );
    // structuredContent still carries the full before value.
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.changes).toEqual([
      { field: "description", before: "Existing notes", after: "New text" },
    ]);
  });

  it("caps the removed text in the reply at 120 characters", async () => {
    const existing = "z".repeat(200);
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: existing }),
    );
    mockedPut.mockResolvedValueOnce(activity({ description: "New text" }));
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "New text" }),
    );

    const result = await updateActivityTool.execute(
      {
        id: "555",
        description: "New text",
        descriptionMode: "replace",
      } as never,
      "test-token",
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      `Removed the previous description: 200 chars ("${"z".repeat(120)}...").`,
    );
    expect(text).not.toContain("z".repeat(121));
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.changes[0]?.before).toBe(existing);
  });

  it("does not report removed text when the re-read still shows the existing description", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );

    const result = await updateActivityTool.execute(
      {
        id: "555",
        description: "New text",
        descriptionMode: "replace",
      } as never,
      "test-token",
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("description was not applied as sent");
    expect(text).not.toContain("Removed");
  });

  it("appends to the existing description when descriptionMode is append", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ description: "Existing notes\n\nNew line" }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes\n\nNew line" }),
    );

    const result = await updateActivityTool.execute(
      {
        id: "555",
        description: "New line",
        descriptionMode: "append",
      } as never,
      "test-token",
    );

    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      description: "Existing notes\n\nNew line",
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).not.toContain("Removed");
  });

  it("clears the description with an explicit empty string in replace mode", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Existing notes" }),
    );
    mockedPut.mockResolvedValueOnce(activity({ description: null }));
    mockedGetActivity.mockResolvedValueOnce(activity({ description: null }));

    const result = await updateActivityTool.execute(
      { id: "555", description: "", descriptionMode: "replace" } as never,
      "test-token",
    );

    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      description: "",
    });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain(
      'description to nothing. Removed the previous description: 14 chars ("Existing notes").',
    );
  });

  it("treats null and empty-string description as equal, sending no PUT", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity({ description: null }));

    const result = await updateActivityTool.execute(
      { id: "555", description: "" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain("No change");
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("sends only the fields that differ from the current value", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Morning Run", icu_rpe: 5 }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ name: "Morning Run", icu_rpe: 7 }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Morning Run", icu_rpe: 7 }),
    );

    await updateActivityTool.execute(
      { id: "555", name: "Morning Run", rpe: 7 } as never,
      "test-token",
    );

    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      icu_rpe: 7,
    });
  });

  it("reports no change and skips the PUT when every requested value already matches", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Morning Run", icu_rpe: 5 }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Morning Run", rpe: 5 } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain("No change");
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("reads the activity before validating gear, so a missing activity reports not-found first", async () => {
    mockedGetActivity.mockRejectedValueOnce(
      handledNotFound("getActivity for ID 555"),
    );

    const result = await updateActivityTool.execute(
      { id: "555", gearId: "g99" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Activity 555 was not found.");
    expect(mockedListGear).not.toHaveBeenCalled();
  });

  it("validates gearId against a fresh list-gear read and rejects an unknown id, listing available gear", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedListGear.mockResolvedValueOnce(gearList);

    const result = await updateActivityTool.execute(
      { id: "555", gearId: "g99" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Unknown gear id "g99"');
    expect(result.content[0]?.text).toContain("g1 (Pegasus)");
    expect(result.content[0]?.text).toContain("g2 (Old Trainers, retired)");
    expect(mockedGetActivity).toHaveBeenCalledTimes(1);
    expect(mockedListGear).toHaveBeenCalledWith("test-token", {
      skipCache: true,
    });
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("allows retired gear with a warning", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity({ gear: null }));
    mockedListGear.mockResolvedValueOnce(gearList);
    mockedPut.mockResolvedValueOnce(
      activity({ gear: { id: "g2", name: null } }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ gear: { id: "g2", name: null } }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", gearId: "g2" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      gear: { id: "g2" },
    });
    expect(result.content[0]?.text).toContain("retired");
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.gear_name).toBe("Old Trainers");
    expect(structured.warnings.some((w) => w.includes("retired"))).toBe(true);
  });

  it("warns when the re-read shows gear was not applied, and leaves gear_name null", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity({ gear: null }));
    mockedListGear.mockResolvedValueOnce(gearList);
    mockedPut.mockResolvedValueOnce(activity({ gear: null }));
    // Re-read shows the gear never actually took (e.g. server ignored it).
    mockedGetActivity.mockResolvedValueOnce(activity({ gear: null }));

    const result = await updateActivityTool.execute(
      { id: "555", gearId: "g1" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(
      structured.warnings.some((w) => w.includes("gear was not applied")),
    ).toBe(true);
    expect(structured.gear_name).toBeNull();
  });

  it("names the gear before and after a gear change, in the change and the text", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ gear: { id: "g2", name: null } }),
    );
    mockedListGear.mockResolvedValueOnce(gearList);
    mockedPut.mockResolvedValueOnce(
      activity({ gear: { id: "g1", name: null } }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ gear: { id: "g1", name: null } }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", gearId: "g1" } as never,
      "test-token",
    );

    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.gear_name).toBe("Pegasus");
    expect(structured.changes).toEqual([
      {
        field: "gear",
        before: "g2",
        after: "g1",
        before_name: "Old Trainers",
        after_name: "Pegasus",
      },
    ]);
    expect(result.content[0]?.text).toContain(
      'gear to "Pegasus" [g1] (was "Old Trainers" [g2])',
    );
    // The fresh list from the gearId check names both: no second read.
    expect(mockedListGear).toHaveBeenCalledTimes(1);
  });

  it("names the activity's gear on a write that does not touch gear, from the cached list", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ gear: { id: "g1", name: null } }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ name: "Tempo", gear: { id: "g1", name: null } }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Tempo", gear: { id: "g1", name: null } }),
    );
    mockedListGear.mockResolvedValueOnce(gearList);

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.gear_id).toBe("g1");
    expect(structured.gear_name).toBe("Pegasus");
    expect(mockedListGear).toHaveBeenCalledWith("test-token");
  });

  it("leaves gear_name null, and still reports the write, when the gear read fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedGetActivity.mockResolvedValueOnce(
      activity({ gear: { id: "g1", name: null } }),
    );
    mockedPut.mockResolvedValueOnce(
      activity({ name: "Tempo", gear: { id: "g1", name: null } }),
    );
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Tempo", gear: { id: "g1", name: null } }),
    );
    mockedListGear.mockRejectedValue(new Error("network down"));

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain("Updated activity 555");
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.gear_name).toBeNull();
    errorSpy.mockRestore();
  });

  it("echoes before/after for every changed field", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Morning Run", feel: 3 }),
    );
    mockedPut.mockResolvedValueOnce(activity({ name: "Tempo", feel: 1 }));
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Tempo", feel: 1 }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo", feel: 1 } as never,
      "test-token",
    );

    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.changes).toEqual([
      { field: "name", before: "Morning Run", after: "Tempo" },
      { field: "feel", before: 3, after: 1 },
    ]);
  });

  it("shows the description change as its length and a 120-character preview in the text response", async () => {
    const longText = "x".repeat(200);
    mockedGetActivity.mockResolvedValueOnce(activity({ description: null }));
    mockedPut.mockResolvedValueOnce(activity({ description: longText }));
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: longText }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", description: longText } as never,
      "test-token",
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain(`description to ${longText.length} chars`);
    expect(text).toContain(`"${"x".repeat(120)}..."`);
    expect(text).not.toContain(longText);
    // The full text is still in structuredContent.changes.
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.changes[0]?.after).toBe(longText);
  });

  it("never retries: exactly one PUT even when it rejects", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(new Error("upstream 503"));

    const result = await updateActivityTool.execute(
      { id: "555", name: "x" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(mockedPut).toHaveBeenCalledTimes(1);
  });

  it("uses toolErrorText's notFound message on a 404", async () => {
    mockedGetActivity.mockRejectedValueOnce(
      handledNotFound("getActivity for ID 555"),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "x" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Activity 555 was not found.");
    expect(result.content[0]?.text).not.toContain("401");
  });

  it("reports the intervals.icu activity URL", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockResolvedValueOnce(activity({ name: "Tempo" }));
    mockedGetActivity.mockResolvedValueOnce(activity({ name: "Tempo" }));

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.url).toBe("https://intervals.icu/activities/555");
  });

  it("reports a possibly-applied write when the PUT itself times out", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(
      new RequestTimeoutError(
        "https://intervals.icu/api/v1/activity/555",
        30000,
      ),
    );

    const scope: CallScope = {};
    const result = await runInCallScope(scope, () =>
      updateActivityTool.execute(
        { id: "555", name: "Tempo" } as never,
        "test-token",
      ),
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("timed out");
    expect(text).toContain("may already have been applied");
    expect(text).toContain("get-activity");
    expect(text.toLowerCase()).not.toContain("retry now");
    expect(scope.failure).toEqual({ error_class: "RequestTimeoutError" });
  });

  it("reports a plain failure, not a possible write, when the call was cancelled before the PUT left", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(
      new CallCancelledError(
        "Request to https://intervals.icu/api/v1/activity/555",
      ),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toMatch(/^❌ Failed to update activity 555/);
    expect(text).not.toContain("may already have been applied");
  });

  it("reports a possibly-applied write on a 503 from the PUT itself", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(
      new HttpError("updateActivity for ID 555: 503 Service Unavailable", {
        status: 503,
        statusText: "Service Unavailable",
        data: "",
      }),
    );

    const scope: CallScope = {};
    const result = await runInCallScope(scope, () =>
      updateActivityTool.execute(
        { id: "555", name: "Tempo" } as never,
        "test-token",
      ),
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("may already have been applied");
    expect(text).toContain("get-activity");
    expect(scope.failure).toEqual({
      error_class: "HttpError",
      http_status: 503,
    });
  });

  it("reports a possibly-applied write when the PUT succeeds but the response body does not parse", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    // What the client's updateActivity throws when the PUT returned 200 but
    // the body failed schema validation: a plain Error, not an HttpError.
    mockedPut.mockRejectedValueOnce(
      new Error(
        "updateActivity for ID 555: invalid intervals.icu response at id: Required",
      ),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("may already have been applied");
    expect(text).toContain("get-activity");
  });

  it("reports a normal (not possibly-applied) error on a 4xx rejection from the PUT", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(
      new HttpError("updateActivity for ID 555: 422 Unprocessable Entity", {
        status: 422,
        statusText: "Unprocessable Entity",
        data: "bad patch",
      }),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).not.toContain("may already have been applied");
  });

  it("reports a normal (not possibly-applied) error on RateLimitError from the PUT", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockRejectedValueOnce(
      new RateLimitError(
        "rate limited",
        { status: 429, statusText: "Too Many Requests", data: "" },
        { observedAt: Date.now() },
        30,
      ),
    );

    const result = await updateActivityTool.execute(
      { id: "555", name: "Tempo" } as never,
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).not.toContain("may already have been applied");
  });

  it("reports a possibly-applied write when the confirming re-read fails after the PUT resolved", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockResolvedValueOnce(activity({ name: "Tempo" }));
    mockedGetActivity.mockRejectedValueOnce(new Error("network reset"));

    const scope: CallScope = {};
    const result = await runInCallScope(scope, () =>
      updateActivityTool.execute(
        { id: "555", name: "Tempo" } as never,
        "test-token",
      ),
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("was sent and may have been applied");
    expect(text).toContain("confirming it afterward failed");
    expect(text).toContain("network reset");
    expect(text).toContain("get-activity");
    expect(mockedPut).toHaveBeenCalledTimes(1);
    expect(scope.failure).toEqual({ error_class: "Error" });
  });
});

// Driven through dispatchToolCall (the path a host actually takes) rather
// than a direct tool.execute() call, so the structured payload is validated
// exactly as advertised (ljcl/strava-mcp#243).
describe("update-activity via dispatchToolCall", () => {
  it("returns the intervals.icu activity as freshly re-read", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity());
    mockedPut.mockResolvedValueOnce(activity({ name: "Renamed" }));
    mockedGetActivity.mockResolvedValueOnce(activity({ name: "Renamed" }));

    const { dispatchToolCall } = await import("../server");
    const result = await dispatchToolCall("update-activity", {
      id: "555",
      name: "Renamed",
    });

    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.activity_id).toBe("555");
    expect(structured.name).toBe("Renamed");
    expect(structured.url).toBe("https://intervals.icu/activities/555");
  });
});

describe("updateActivityTool replace confirmation (#417)", () => {
  const input = {
    id: "555",
    name: "Long Run",
    description: "New text",
    descriptionMode: "replace",
  } as never;

  function execute(context: Record<string, unknown>) {
    return updateActivityTool.execute(input, "test-token", undefined, {
      clientElicitation: true,
      ...context,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks before dropping a description, quoting both texts and the other changes", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes" }),
    );

    const result = await execute({});

    expect(mockedPut).not.toHaveBeenCalled();
    expect(result.content).toEqual([]);
    const ask = result.inputRequired?.inputRequests?.confirm_write as {
      params: { message: string };
    };
    expect(ask.params.message).toContain(
      'Replace the description of activity 555 ("Morning Run")?',
    );
    expect(ask.params.message).toContain("Current description:\nCoach notes");
    expect(ask.params.message).toContain("New description:\nNew text");
    expect(ask.params.message).toContain('Also changes:\nName: "Long Run"');
  });

  it("writes after an accept for the same change", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes" }),
    );
    const asked = await execute({});
    const requestState = asked.inputRequired?.requestState;

    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes" }),
    );
    mockedPut.mockResolvedValueOnce(activity());
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Long Run", description: "New text" }),
    );
    const result = await execute({
      inputResponses: {
        confirm_write: { action: "accept", content: { confirm: true } },
      },
      requestState,
    });

    expect(mockedPut).toHaveBeenCalledOnce();
    expect(result.inputRequired).toBeUndefined();
    expect(result.content[0]?.text).toContain("Updated activity 555");
  });

  it("asks again when the description changed between the rounds", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes" }),
    );
    const asked = await execute({});

    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes, edited" }),
    );
    const result = await execute({
      inputResponses: {
        confirm_write: { action: "accept", content: { confirm: true } },
      },
      requestState: asked.inputRequired?.requestState,
    });

    expect(mockedPut).not.toHaveBeenCalled();
    expect(result.inputRequired?.resultType).toBe("input_required");
  });

  it.each([
    ["decline", "came back declined"],
    ["cancel", "was not answered"],
  ])("writes nothing on a %s and says which", async (action, says) => {
    mockedGetActivity.mockResolvedValueOnce(
      activity({ description: "Coach notes" }),
    );

    const result = await execute({
      inputResponses: { confirm_write: { action } },
    });

    expect(mockedPut).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toContain(
      `Activity 555 was not updated: The confirmation ${says}`,
    );
    const structured = ActivityWriteOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.changes).toEqual([]);
    expect(structured.description).toBe("Coach notes");
    if (action === "cancel") {
      expect(JSON.stringify(result)).not.toContain("declined");
    }
  });

  it("does not ask when nothing is dropped", async () => {
    mockedGetActivity.mockResolvedValueOnce(activity({ description: null }));
    mockedPut.mockResolvedValueOnce(activity());
    mockedGetActivity.mockResolvedValueOnce(
      activity({ name: "Long Run", description: "New text" }),
    );

    const result = await execute({});

    expect(result.inputRequired).toBeUndefined();
    expect(mockedPut).toHaveBeenCalledOnce();
  });
});

describe("updateActivityTool race and tags (#616)", () => {
  beforeEach(() => vi.resetAllMocks());

  /** Serves the activity before and after the write. */
  const serve = (
    before: Partial<IntervalsActivity>,
    after: Partial<IntervalsActivity>,
  ) => {
    mockedGetActivity
      .mockResolvedValueOnce(activity(before))
      .mockResolvedValueOnce(activity(after));
    mockedPut.mockResolvedValue(activity(after));
  };
  const update = async (input: Record<string, unknown>) => {
    const result = await updateActivityTool.execute(
      updateActivityTool.inputSchema.parse({ id: "555", ...input }),
      "test-token",
    );
    const structured =
      "structuredContent" in result && result.structuredContent
        ? ActivityWriteOutputSchema.parse(result.structuredContent)
        : null;
    return { text: result.content[0]!.text, structured };
  };

  it.each([
    [true, "marked as a race"],
    [false, "not a race"],
  ])("writes race: %s and echoes it", async (race, wording) => {
    serve({ race: !race }, { race });
    const { text, structured } = await update({ race });
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", { race });
    expect(structured).toMatchObject({
      race,
      changes: [{ field: "race", before: String(!race), after: String(race) }],
      warnings: [],
    });
    expect(text).toContain(wording);
  });

  it("sends the full tag list, so every other tag stays", async () => {
    serve({ tags: ["club", "wet"] }, { tags: ["club", "10k"] });
    const { text, structured } = await update({
      addTags: ["#10k"],
      removeTags: ["wet"],
    });
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", {
      tags: ["club", "10k"],
    });
    expect(structured!.tags).toEqual(["club", "10k"]);
    expect(text).toContain('tags to "club, 10k" (was "club, wet")');
  });

  it("reads a cleared list, which comes back as null, as no tags", async () => {
    serve({ tags: ["wet"] }, { tags: null });
    const { structured } = await update({ removeTags: ["wet"] });
    expect(mockedPut).toHaveBeenCalledWith("test-token", "555", { tags: [] });
    expect(structured).toMatchObject({ tags: [], warnings: [] });
  });

  it("sends nothing for a tag that is there or one that is not", async () => {
    mockedGetActivity.mockResolvedValue(
      activity({ tags: ["club"], race: true }),
    );
    const { text, structured } = await update({
      race: true,
      addTags: ["club"],
      removeTags: ["Wet"],
    });
    expect(mockedPut).not.toHaveBeenCalled();
    expect(text).toContain("No change");
    expect(text).toContain(
      "Not removed, because the activity does not have it: Wet. Its tags: club.",
    );
    expect(structured!.changes).toEqual([]);
  });

  it("warns when the mark did not stick and when numbers changed", async () => {
    serve(
      { race: false, icu_training_load: 80 },
      { race: false, icu_training_load: 84 },
    );
    const { text } = await update({ race: true });
    expect(text).toContain("race was not applied");
    expect(text).toContain("training load from 80 to 84");
  });

  it("names both in the confirmation of a description replace", async () => {
    mockedGetActivity.mockResolvedValue(
      activity({ description: "Old text", tags: ["club"] }),
    );
    const result = await updateActivityTool.execute(
      {
        id: "555",
        description: "New",
        descriptionMode: "replace",
        race: true,
        addTags: ["10k"],
      },
      "test-token",
      undefined,
      { clientElicitation: true } as never,
    );
    const asked = JSON.stringify(result);
    expect(asked).toContain("Race: yes");
    expect(asked).toContain("Tags: club, 10k (now: club)");
    expect(mockedPut).not.toHaveBeenCalled();
  });

  it("refuses an empty tag, an empty list and a tag in both lists", () => {
    const ok = (input: object) =>
      updateActivityTool.inputSchema.safeParse({ id: "555", ...input }).success;
    expect(ok({ addTags: ["# "] })).toBe(false);
    expect(ok({ addTags: [] })).toBe(false);
    expect(ok({ addTags: ["a"], removeTags: ["#a"] })).toBe(false);
    expect(ok({ addTags: ["a"], removeTags: ["b"] })).toBe(true);
  });
});
