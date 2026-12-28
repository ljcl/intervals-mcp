import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gearFixture from "../__fixtures__/intervals/gear.json";
import {
  type IntervalsActivity,
  type IntervalsGear,
  type IntervalsGearReminder,
  listActivities,
  listGear,
} from "../intervalsClient";
import {
  formatGearListText,
  isRetired,
  listGearTool,
  mapGear,
  mapGearReminder,
} from "./listGear";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return { ...actual, listGear: vi.fn(), listActivities: vi.fn() };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedListGear = vi.mocked(listGear);

const fixture = gearFixture as unknown as IntervalsGear[];
const byId = (id: string): IntervalsGear => {
  const found = fixture.find((g) => g.id === id);
  if (!found) throw new Error(`fixture missing ${id}`);
  return found;
};

describe("mapGear", () => {
  it("maps a real gear item: distance metres to km (1 dp), activities, no reminders", () => {
    const entry = mapGear(byId("71459"));

    expect(entry.id).toBe("71459");
    expect(entry.name).toBe("Daily Trainer B");
    expect(entry.type).toBe("Shoes");
    // 62030.29 m rounds to 62.0 km
    expect(entry.distance_km).toBe(62.0);
    expect(entry.activities).toBe(1);
    expect(entry.retired).toBeNull();
    expect(entry.reminders).toEqual([]);
  });

  it("rounds distance to 1 dp for another real item", () => {
    const entry = mapGear(byId("71460"));
    // 168000 m is exactly 168.0 km
    expect(entry.distance_km).toBe(168.0);
    expect(entry.activities).toBe(0);
  });

  it("maps a retired shoe (hand-written: the real account has none)", () => {
    const retiredShoe: IntervalsGear = {
      id: "99999",
      name: "Old Trainers",
      type: "Shoes",
      distance: 800000,
      activities: 120,
      retired: "2026-01-01T00:00:00",
      reminders: [],
    };

    const entry = mapGear(retiredShoe);
    expect(entry.retired).toBe("2026-01-01T00:00:00");
    expect(isRetired(retiredShoe)).toBe(true);
  });

  it("treats null and false retired as active", () => {
    expect(isRetired(byId("71459"))).toBe(false);
    expect(isRetired({ id: "1", retired: false } as IntervalsGear)).toBe(false);
    // Un-retiring writes "", so an item may come back with it.
    expect(isRetired({ id: "1", retired: "" } as IntervalsGear)).toBe(false);
    expect(
      mapGear({ id: "1", retired: "" } as IntervalsGear).retired,
    ).toBeNull();
  });

  it("falls back to defaults when name/type/distance/activities are missing", () => {
    const entry = mapGear({ id: "1" } as IntervalsGear);
    expect(entry.name).toBe("Gear");
    expect(entry.type).toBe("Equipment");
    expect(entry.distance_km).toBe(0);
    expect(entry.activities).toBe(0);
  });
});

describe("mapGearReminder", () => {
  it("maps known fields (distance metres to km, days, percent_used)", () => {
    const entry = mapGearReminder({
      name: "Replace soon",
      distance: 500000,
      days: 180,
      percent_used: 92,
    });

    expect(entry).toEqual({
      name: "Replace soon",
      distance_km: 500,
      days: 180,
      percent_used: 92,
    });
  });

  it("passes through an unrecognised numeric field rather than dropping it", () => {
    const entry = mapGearReminder({
      name: "Unusual reminder",
      some_new_field: 42,
    } as IntervalsGearReminder);

    expect(entry.name).toBe("Unusual reminder");
    expect(entry.some_new_field).toBe(42);
    expect(entry.distance_km).toBeUndefined();
  });

  it("omits distance_km/days/percent_used when absent, and defaults name to null", () => {
    const entry = mapGearReminder({});
    expect(entry).toEqual({ name: null });
  });
});

describe("formatGearListText", () => {
  it("reports the empty-gear message and count 0", () => {
    const text = formatGearListText({
      count: 0,
      units: { distance: "km" },
      gear: [],
    });
    expect(text).toBe(
      "No gear in intervals.icu. Add shoes on the intervals.icu Gear page to track mileage.",
    );
  });

  it("reports a different message when the account has gear but includeRetired filtered all of it out", () => {
    const text = formatGearListText(
      { count: 0, units: { distance: "km" }, gear: [] },
      3,
    );
    expect(text).toBe(
      "No active gear (3 retired hidden; pass includeRetired: true to show them).",
    );
  });

  it("renders one line per item with distance, activities, purchase date, auto-assign rules and id", () => {
    const entry = mapGear(byId("71459"));
    const text = formatGearListText({
      count: 1,
      units: { distance: "km" },
      gear: [entry],
    });

    const lines = text.split("\n");
    expect(lines[0]).toBe("Gear: 1");
    expect(lines[1]).toBe(
      "Daily Trainer B (Shoes): 62.0 km, 1 activities, purchased 2026-09-01, auto-assign: type Run [71459]",
    );
    expect(lines).toHaveLength(2);
  });

  it("shows the retirement date, notes, and one line per reminder with its id", () => {
    const entry = {
      ...mapGear(byId("71460")),
      retired: "2026-01-01",
      notes: "Race shoes",
      reminders: [
        {
          id: 3,
          name: "Replace soon",
          distance_km: 700,
          distance_used_km: 210.4,
          percent_used: 30.06,
        },
        { name: "Check" },
      ],
    };
    const text = formatGearListText({
      count: 1,
      units: { distance: "km" },
      gear: [entry],
    });

    expect(text.split("\n").slice(1)).toEqual([
      "Race Shoe A (Shoes): 168.0 km, 0 activities, purchased 2026-09-24, retired 2026-01-01 [71460]",
      "  notes: Race shoes",
      '  reminder 3 "Replace soon": 700.0 km, 210.4 km used (30%)',
      '  reminder "Check": no limit',
    ]);
  });

  it("formats a negated rule with an operator", () => {
    const entry = {
      ...mapGear(byId("71460")),
      auto_assign: [
        { field: "type", operator: null, value: ["Run", "Walk"], not: true },
        { field: "distance", operator: ">", value: 5000, not: false },
      ],
    };
    const text = formatGearListText({
      count: 1,
      units: { distance: "km" },
      gear: [entry],
    });

    expect(text).toContain(
      "auto-assign: type not Run, Walk; distance > 5000 [71460]",
    );
  });
});

describe("mapGear new fields", () => {
  it("reads purchased in both API formats as YYYY-MM-DD, and the fixture's rule", () => {
    expect(mapGear(byId("71459")).purchased).toBe("2026-09-01");
    expect(mapGear(byId("71460")).purchased).toBe("2026-09-24");
    expect(mapGear(byId("71459")).auto_assign).toEqual([
      { field: "type", operator: null, value: ["Run"], not: false },
    ]);
    expect(mapGear(byId("71460")).auto_assign).toEqual([]);
    expect(mapGear(byId("71460")).notes).toBeNull();
  });

  it("maps a reminder's id, usage in km and last reset", () => {
    expect(
      mapGearReminder({
        id: 3,
        gear_id: "71459",
        name: "Replace",
        distance: 700000,
        distance_used: 62030.29,
        last_reset: "2026-10-01T00:00:00Z",
        percent_used: 8.86,
        starting_distance: 0,
      } as IntervalsGearReminder),
    ).toEqual({
      id: 3,
      name: "Replace",
      distance_km: 700,
      distance_used_km: 62,
      last_reset: "2026-10-01T00:00:00Z",
      percent_used: 8.86,
      starting_distance: 0,
    });
  });
});

describe("listGearTool.execute", () => {
  beforeEach(() => {
    mockedListGear.mockReset();
  });

  it("filters out retired gear by default", async () => {
    mockedListGear.mockResolvedValueOnce([
      ...fixture,
      {
        id: "9",
        name: "Retired Shoe",
        type: "Shoes",
        distance: 1000,
        activities: 1,
        retired: true,
        reminders: [],
      } as IntervalsGear,
    ]);

    const result = await listGearTool.execute({ includeRetired: false }, "key");

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.count).toBe(fixture.length);
    expect(result.structuredContent?.gear.some((g) => g.id === "9")).toBe(
      false,
    );
  });

  it("includes retired gear when includeRetired is true", async () => {
    mockedListGear.mockResolvedValueOnce([
      {
        id: "9",
        name: "Retired Shoe",
        type: "Shoes",
        distance: 1000,
        activities: 1,
        retired: true,
        reminders: [],
      } as IntervalsGear,
    ]);

    const result = await listGearTool.execute({ includeRetired: true }, "key");

    expect(result.structuredContent?.count).toBe(1);
    expect(result.structuredContent?.gear[0]?.id).toBe("9");
  });

  it("returns a valid empty payload (count 0) when the account has no gear", async () => {
    mockedListGear.mockResolvedValueOnce([]);

    const result = await listGearTool.execute({ includeRetired: false }, "key");

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      count: 0,
      units: { distance: "km" },
      gear: [],
    });
    expect(result.content[0]?.text).toBe(
      "No gear in intervals.icu. Add shoes on the intervals.icu Gear page to track mileage.",
    );
  });

  it("reports the retired-hidden message when every item is filtered out", async () => {
    mockedListGear.mockResolvedValueOnce([
      {
        id: "9",
        name: "Retired Shoe",
        type: "Shoes",
        distance: 1000,
        activities: 1,
        retired: true,
        reminders: [],
      } as IntervalsGear,
      {
        id: "10",
        name: "Another Retired Shoe",
        type: "Shoes",
        distance: 2000,
        activities: 2,
        retired: "2026-01-01",
        reminders: [],
      } as IntervalsGear,
    ]);

    const result = await listGearTool.execute({ includeRetired: false }, "key");

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.count).toBe(0);
    expect(result.content[0]?.text).toBe(
      "No active gear (2 retired hidden; pass includeRetired: true to show them).",
    );
  });

  it("maps the real fixture end to end", async () => {
    mockedListGear.mockResolvedValueOnce(fixture);

    const result = await listGearTool.execute({ includeRetired: false }, "key");

    expect(result.structuredContent?.count).toBe(fixture.length);
    expect(result.structuredContent?.gear.map((g) => g.id)).toEqual(
      fixture.map((g) => g.id),
    );
  });
});

describe("listGearTool.execute with usageDays", () => {
  const mockedListActivities = vi.mocked(listActivities);

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-09-24T12:00:00Z") });
    mockedListGear.mockReset().mockResolvedValue(fixture);
    mockedListActivities.mockReset().mockResolvedValue([
      {
        id: "i1",
        type: "Run",
        start_date_local: "2026-09-20T07:00:00",
        distance: 10_000,
        gear: { id: "71459" },
      },
    ] as IntervalsActivity[]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads no activities and returns no usage without it", async () => {
    const result = await listGearTool.execute({ includeRetired: false }, "key");
    expect(mockedListActivities).not.toHaveBeenCalled();
    expect(result.structuredContent).not.toHaveProperty("usage");
    expect(result.content[0]?.text).not.toContain("Use from");
  });

  it("makes one listing over the window, today included", async () => {
    const result = await listGearTool.execute(
      { includeRetired: false, usageDays: 56 },
      "key",
    );
    expect(mockedListActivities).toHaveBeenCalledTimes(1);
    expect(mockedListActivities.mock.calls[0]?.[1]).toEqual({
      oldest: "2026-07-31",
      newest: "2026-09-24",
    });
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Use from 2026-07-31 to 2026-09-24 (56 days, 1 run");
    expect(text).toContain("last worn 2026-09-20");
    expect(text).toContain("not worn in this window");
    expect(text).not.toMatch(/never worn|worn out/);
  });

  it("reads the gear list again for an id the cached list does not have", async () => {
    mockedListActivities.mockResolvedValue([
      {
        id: "i1",
        type: "Run",
        start_date_local: "2026-09-20T07:00:00",
        distance: 10_000,
        gear: { id: "new" },
      },
    ] as IntervalsActivity[]);
    mockedListGear
      .mockResolvedValueOnce(fixture)
      .mockResolvedValueOnce([
        ...fixture,
        { id: "new", name: "New pair", type: "Shoes" } as IntervalsGear,
      ]);
    const result = await listGearTool.execute(
      { includeRetired: false, usageDays: 56 },
      "key",
    );
    expect(mockedListGear).toHaveBeenLastCalledWith("key", { skipCache: true });
    expect(mockedListGear).toHaveBeenCalledTimes(2);
    expect(result.content[0]?.text).toContain("New pair [new]: last worn");
    expect(result.structuredContent?.count).toBe(fixture.length + 1);
  });

  it("caps the window at one listing's 366 days", () => {
    const { inputSchema } = listGearTool;
    expect(inputSchema.safeParse({ usageDays: 366 }).success).toBe(true);
    expect(inputSchema.safeParse({ usageDays: 367 }).success).toBe(false);
    expect(inputSchema.safeParse({ usageDays: 0 }).success).toBe(false);
  });
});
