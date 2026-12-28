import { describe, expect, it } from "vitest";
import { buildGearUsage, formatGearUsage } from "./gearUsage";
import { type IntervalsActivity, type IntervalsGear } from "./intervalsClient";

const WINDOW = { oldest: "2026-08-01", newest: "2026-09-25" }; // 56 days

const pair = (id: string, extra: Partial<IntervalsGear> = {}): IntervalsGear =>
  ({ id, name: `Pair ${id}`, type: "Shoes", ...extra }) as IntervalsGear;

let next = 0;
const activity = (
  date: string,
  gearId: string | null,
  extra: Partial<IntervalsActivity> = {},
): IntervalsActivity =>
  ({
    id: `i${++next}`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: 10_000,
    moving_time: 3000,
    gear: gearId ? { id: gearId } : null,
    ...extra,
  }) as IntervalsActivity;

const usage = (gear: IntervalsGear[], rows: IntervalsActivity[]) =>
  buildGearUsage(gear, rows, WINDOW);

describe("buildGearUsage", () => {
  it("sums each pair, walks included, and counts runs apart", () => {
    const u = usage(
      [pair("a"), pair("b")],
      [
        activity("2026-08-03", "a"),
        activity("2026-09-10", "a", { distance: 20_000 }),
        activity("2026-09-12", "a", { type: "Walk", distance: 30_000 }),
        activity("2026-08-20", "b", { distance: 40_000 }),
      ],
    );
    expect(u).toMatchObject({ days: 56, runs: 3, runs_without_gear: 0 });
    expect(u.gear[0]).toMatchObject({
      gear_id: "a",
      last_worn: "2026-09-12",
      distance_km: 60,
      activities: 3,
      runs: 2,
      share_pct: 60,
      longest_run_km: 20,
    });
    expect(u.gear[1]).toMatchObject({ gear_id: "b", share_pct: 40 });
  });

  it("takes a share over gear of the same type only", () => {
    const u = usage(
      [pair("a"), pair("bike", { type: "Bike" })],
      [
        activity("2026-08-03", "a"),
        activity("2026-08-04", "bike", { type: "Ride", distance: 90_000 }),
      ],
    );
    expect(u.gear.map((g) => g.share_pct)).toEqual([100, 100]);
  });

  it("counts a rep session and not 1 km auto-laps", () => {
    const u = usage(
      [pair("a")],
      [
        activity("2026-08-03", "a", { interval_summary: ["10x 5m0s 150bpm"] }),
        activity("2026-08-05", "a", {
          interval_summary: ["1x 15m0s 130bpm", "6x 2m0s 175bpm"],
        }),
      ],
    );
    expect(u.gear[0]?.rep_sessions).toBe(1);
  });

  it("lists an unused active pair and only a used retired or unknown one", () => {
    const u = usage(
      [
        pair("idle"),
        pair("old", { retired: "2026-09-01" }),
        pair("older", { retired: "2025-01-01" }),
      ],
      [activity("2026-08-03", "old"), activity("2026-08-04", "gone")],
    );
    expect(u.gear.map((g) => g.gear_id).sort()).toEqual([
      "gone",
      "idle",
      "old",
    ]);
    const text = formatGearUsage(u);
    expect(text).toContain("Pair idle [idle]: not worn in this window");
    expect(text).toContain("Pair old (retired) [old]");
    expect(text).toContain("Gear not in the list [gone]");
  });

  it("names the newest runs with no gear and how to correct them", () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      activity(`2026-08-${String(i + 1).padStart(2, "0")}`, null),
    );
    const u = usage([pair("a")], rows);
    expect(u.runs_without_gear).toBe(12);
    expect(u.runs_without_gear_ids).toHaveLength(10);
    expect(u.runs_without_gear_ids[0]).toBe(rows[11]?.id);
    expect(formatGearUsage(u)).toContain("12 with no gear; newest: ");
    expect(u.notes.join(" ")).toContain("analyse it again");
  });

  it("leaves Strava stubs out and says so", () => {
    const u = usage(
      [pair("a")],
      [activity("2026-08-03", null, { source: "STRAVA" })],
    );
    expect(u).toMatchObject({ runs: 0, strava_unchecked: 1 });
    expect(u.notes).toEqual([
      "1 activity synced from Strava is not counted: intervals.icu does not give the gear or distance of it here.",
    ]);
  });
});

describe("shares and rates in the text", () => {
  it("gives an item missing from the list no share, and names the share's base", () => {
    const u = usage(
      [pair("a")],
      [
        activity("2026-08-03", "a"),
        activity("2026-08-04", "new"),
        activity("2026-08-05", null),
      ],
    );
    expect(u.gear.find((g) => g.gear_id === "new")?.share_pct).toBeNull();
    expect(formatGearUsage(u)).toContain("100% of the km on gear of this type");
  });

  it("gives km a week for a pair with no reminder", () => {
    const rows = ["2026-08-03", "2026-08-10", "2026-08-17", "2026-08-24"];
    expect(
      formatGearUsage(
        usage(
          [pair("a")],
          rows.map((d) => activity(d, "a")),
        ),
      ),
    ).toContain("5 km a week");
  });
});

describe("reminders", () => {
  const reminder = (used: number, distance = 500_000) => ({
    reminders: [{ id: 3, name: "Replace", distance, distance_used: used }],
  });
  const weekly = Array.from({ length: 8 }, (_, i) =>
    activity(`2026-08-${String(2 + i * 3).padStart(2, "0")}`, "a", {
      distance: 21_000,
    }),
  ); // 168 km in 56 days: 21 km a week

  it("estimates the date at the window's rate", () => {
    const [entry] = usage([pair("a", reminder(458_000))], weekly).gear;
    expect(entry?.km_per_week).toBe(21);
    // 42 km left is 14 days after 2026-09-25.
    expect(entry?.reminders).toEqual([
      { id: 3, name: "Replace", km_left: 42, estimated_date: "2026-10-09" },
    ]);
  });

  it("rates a pair bought in the window from its purchase date", () => {
    const u = usage(
      [pair("a", { ...reminder(0), purchased: "2026-08-29T00:00:00" })],
      ["2026-08-30", "2026-09-05", "2026-09-12", "2026-09-20"].map((d) =>
        activity(d, "a"),
      ),
    );
    // 40 km in the 28 days from 2026-08-29.
    expect(u.gear[0]?.km_per_week).toBe(10);
  });

  it("gives no date for too little use, a far reminder or one that is past", () => {
    const date = (gear: IntervalsGear, rows: IntervalsActivity[]) =>
      usage([gear], rows).gear[0]?.reminders[0];
    expect(
      date(pair("a", reminder(458_000)), weekly.slice(0, 2))?.estimated_date,
    ).toBeNull();
    expect(
      date(pair("a", reminder(0, 5_000_000)), weekly)?.estimated_date,
    ).toBeNull();
    expect(date(pair("a", reminder(512_000)), weekly)).toMatchObject({
      km_left: -12,
      estimated_date: null,
    });
    expect(
      formatGearUsage(usage([pair("a", reminder(512_000))], weekly)),
    ).toContain('reminder "Replace": past by 12 km');
  });

  it("reads as reached, with no date, when under 50 m are left", () => {
    const u = usage([pair("a", reminder(499_960))], weekly);
    expect(u.gear[0]?.reminders[0]).toMatchObject({
      km_left: 0,
      estimated_date: null,
    });
    expect(formatGearUsage(u)).toContain('reminder "Replace": reached');
  });

  it("leaves out a reminder with no distance or no usage count", () => {
    const gear = pair("a", {
      reminders: [
        { id: 1, days: 90 },
        { id: 2, distance: 500_000 },
      ],
    });
    expect(usage([gear], weekly).gear[0]?.reminders).toEqual([]);
  });
});

describe("the auto-assign check", () => {
  const auto = { activity_filters: [{ field_id: "type", value: ["Run"] }] };
  const three = (id: string) =>
    ["2026-08-03", "2026-08-05", "2026-08-07"].map((d) => activity(d, id));
  const checked = (gear: IntervalsGear[], rows: IntervalsActivity[]) =>
    usage(gear, rows).notes.some((n) => n.includes("auto-assign"));

  it("fires when one auto-assigned pair has every run and another has none", () => {
    expect(checked([pair("a", auto), pair("b")], three("a"))).toBe(true);
  });

  it("ignores a rule that cannot match a run", () => {
    const rule = (value: string[], not = false) => ({
      activity_filters: [{ field_id: "type", value, not }],
    });
    const fires = (extra: Partial<IntervalsGear>) =>
      checked([pair("a", extra), pair("b")], three("a"));
    expect(fires(rule(["Walk"]))).toBe(false);
    expect(fires(rule(["Run", "TrailRun", "VirtualRun"], true))).toBe(false);
    expect(fires(rule(["Walk"], true))).toBe(true);
    expect(
      fires({ activity_filters: [{ field_id: "name", value: "Easy" }] }),
    ).toBe(true);
  });

  it("stays quiet otherwise", () => {
    expect(checked([pair("a"), pair("b")], three("a"))).toBe(false);
    expect(checked([pair("a", auto)], three("a"))).toBe(false);
    expect(
      checked(
        [pair("a", auto), pair("b", { retired: "2026-01-01" })],
        three("a"),
      ),
    ).toBe(false);
    expect(
      checked([pair("a", auto), pair("b", { type: "Bike" })], three("a")),
    ).toBe(false);
    expect(
      checked(
        [pair("a", auto), pair("b")],
        [...three("a"), activity("2026-08-09", "b")],
      ),
    ).toBe(false);
    expect(checked([pair("a", auto), pair("b")], three("a").slice(1))).toBe(
      false,
    );
  });
});
