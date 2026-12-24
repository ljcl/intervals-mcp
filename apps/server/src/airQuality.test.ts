import { describe, expect, it } from "vitest";
import {
  AIR_CAVEAT,
  airLowText,
  airNotes,
  airOfWindow,
  airText,
  airZoneNote,
  missingAirNote,
  NO_AIR,
} from "./airQuality";
import { type HourlyAir } from "./openMeteoClient";

const DAY = "2031-03-05";
const hour = (h: number) => `${DAY}T${String(h).padStart(2, "0")}:00`;
/** One day whose value at each hour is the hour. */
const byHour = (extra: Partial<HourlyAir> = {}): HourlyAir => {
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return {
    zone: "UTC",
    time: hours.map(hour),
    pm2_5: hours.map((h) => h + 0.04),
    ozone: hours.map((h) => h * 10 + 0.4),
    uv_index: hours.map((h) => h / 4),
    ...extra,
  };
};
const window = (
  start_from: string,
  start_to: string,
  air: Partial<typeof NO_AIR>,
) => ({ start_from, start_to, ...NO_AIR, ...air });

describe("airOfWindow", () => {
  it("takes the highest hour around every run of the window", () => {
    const starts = { start_from: "06:30", start_to: "08:00" };
    expect(airOfWindow(byHour(), starts, DAY, 90)).toEqual({
      pm2_5_max_ug_m3: 10,
      ozone_max_ug_m3: 100,
      uv_index_max: 3,
    });
    // An end on the hour does not read the hour after it.
    expect(airOfWindow(byHour(), starts, DAY, 60).pm2_5_max_ug_m3).toBe(9);
    // The hour at or before the first start counts.
    const early = byHour({ pm2_5: byHour().time.map((_, h) => 24 - h) });
    expect(airOfWindow(early, starts, DAY, 60).pm2_5_max_ug_m3).toBe(18);
  });

  it("is null for a value that one hour lacks, and past the last hour", () => {
    const gap = byHour().ozone.with(7, null);
    expect(
      airOfWindow(
        byHour({ ozone: gap }),
        { start_from: "06:00", start_to: "07:00" },
        DAY,
        60,
      ),
    ).toEqual({ pm2_5_max_ug_m3: 8, ozone_max_ug_m3: null, uv_index_max: 2 });
    expect(
      airOfWindow(
        byHour(),
        { start_from: "23:00", start_to: "23:00" },
        DAY,
        60,
      ),
    ).toEqual(NO_AIR);
  });
});

describe("airOfWindow on a day with a clock change", () => {
  const starts = { start_from: "01:00", start_to: "01:30" };
  const across = (labels: string[], pm2_5: number[]) =>
    airOfWindow(
      byHour({ time: labels.map((l) => `${DAY} ${l}`), pm2_5 }),
      starts,
      DAY,
      60,
    ).pm2_5_max_ug_m3;

  it("has no gap at a skipped hour, and reads both of a repeated one", () => {
    expect(across(["00:00", "01:00", "03:00", "04:00"], [9, 1, 2, 9])).toBe(2);
    expect(across(["01:00", "02:00", "02:00", "03:00"], [1, 7, 2, 3])).toBe(7);
  });
});

describe("air bands", () => {
  it.each([
    [{ pm2_5_max_ug_m3: 24.9, ozone_max_ug_m3: 179, uv_index_max: 2 }, []],
    [{ pm2_5_max_ug_m3: 25 }, ["25 µg/m³ (poor)"]],
    [{ pm2_5_max_ug_m3: 50 }, ["50 µg/m³ (very poor)"]],
    [{ pm2_5_max_ug_m3: 150 }, ["150 µg/m³ (extremely poor)"]],
    [{ ozone_max_ug_m3: 180 }, ["(over the EU information threshold)"]],
    [{ ozone_max_ug_m3: 240 }, ["(over the EU alert threshold)"]],
    [{ uv_index_max: 3 }, ["UV index up to 3 (moderate)"]],
    [{ uv_index_max: 6 }, ["(high)"]],
    [{ uv_index_max: 8 }, ["(very high)"]],
    [{ uv_index_max: 11 }, ["(extreme)"]],
  ])("%j reads %j", (air, expected) => {
    const text = airText({ ...NO_AIR, ...air });
    expect(text).toHaveLength(expected.length);
    for (const [i, part] of expected.entries()) expect(text[i]).toContain(part);
  });

  it("names the lowest time in a lower band, and nothing when the best is low", () => {
    const windows = [
      window("06:00", "08:00", { pm2_5_max_ug_m3: 60, uv_index_max: 9 }),
      window("09:00", "09:00", { pm2_5_max_ug_m3: 30, uv_index_max: 10 }),
      window("18:00", "20:00", { pm2_5_max_ug_m3: 12, uv_index_max: 1 }),
      window("21:00", "21:00", {}),
    ];
    expect(airNotes(windows)).toEqual([
      "The best time has PM2.5 (smoke or other fine dust) up to 60 µg/m³, very poor. Everyone should consider less exercise outdoors. Lower: start 18:00 to 20:00, up to 12 µg/m³.",
      "The best time has UV index up to 9, very high. Avoid the midday sun, and wear a shirt, a hat and sunscreen. Lower: start 18:00 to 20:00, up to 1.",
    ]);
    expect(airNotes(windows.slice(2))).toEqual([]);
    expect(airNotes([])).toEqual([]);
  });

  const noteOf = (air: Partial<typeof NO_AIR>) =>
    airNotes([window("06:00", "06:00", air), window("09:00", "09:00", air)])[0];

  it.each([
    [{ pm2_5_max_ug_m3: 26 }, "for people at risk a treadmill or another day"],
    [{ ozone_max_ug_m3: 190 }, "for people at risk a treadmill or another day"],
    [{ pm2_5_max_ug_m3: 60 }, "band, so a treadmill or another day is the"],
    [{ pm2_5_max_ug_m3: 160 }, "band, so a treadmill or another day is the"],
    [{ ozone_max_ug_m3: 250 }, "band, so a treadmill or another day is the"],
  ])("with no lower time, %j says who it is for", (air, expected) => {
    expect(noteOf(air)).toContain(expected);
  });

  it("suggests no treadmill for sun", () => {
    expect(noteOf({ uv_index_max: 4 })).toMatch(/look for shade\.$/);
  });

  it("does not read a time with no value as not lower", () => {
    const [note] = airNotes([
      window("06:00", "06:00", { pm2_5_max_ug_m3: 60 }),
      window("09:00", "09:00", { pm2_5_max_ug_m3: 70 }),
      window("18:00", "18:00", {}),
    ]);
    expect(note).toContain(
      "No other time with a value is in a lower band, and some times have no value.",
    );
    expect(note).not.toContain("treadmill");
  });

  it("gives the highest of each measure that stays under its first band", () => {
    const low = { pm2_5_max_ug_m3: 4, ozone_max_ug_m3: 70, uv_index_max: 1 };
    expect(airLowText([low, { ...low, pm2_5_max_ug_m3: 3 }])).toBe(
      "Under the first band used here at every time with a value: PM2.5 (smoke or other fine dust) up to 4 µg/m³, ozone up to 70 µg/m³, UV index up to 1.",
    );
    expect(
      airLowText([
        { ...NO_AIR, uv_index_max: 1 },
        { ...low, uv_index_max: 3 },
      ]),
    ).not.toContain("UV");
    expect(airLowText([NO_AIR])).toBeNull();
  });

  describe("missingAirNote", () => {
    const starts = [
      { start_from: "06:00", start_to: "06:00" },
      { start_from: "22:00", start_to: "22:00" },
    ];
    const note = (air: HourlyAir) =>
      missingAirNote(
        starts.map((w) => airOfWindow(air, w, DAY, 60)),
        air,
        starts,
        DAY,
        60,
      );
    const until = (h: number) =>
      byHour().pm2_5.map((v, i) => (i < h ? v : null));

    it("is null when every time has every value", () => {
      expect(note(byHour())).toBeNull();
    });
    it("blames the end of the model only past its last value", () => {
      expect(note(byHour({ pm2_5: until(20) }))).toBe(
        "Some times have no value for PM2.5 (smoke or other fine dust): the model ends after about 4 days.",
      );
      expect(note(byHour({ uv_index: byHour().uv_index.with(6, null) }))).toBe(
        "Some times have no value for UV index: Open-Meteo gave no value for some of their hours.",
      );
      expect(note(byHour({ ozone: [] }))).not.toContain("the model ends");
    });
    it("gives both reasons when both are true", () => {
      expect(note(byHour({ pm2_5: until(20), ozone: [] }))).toMatch(
        /dust\), ozone: the model ends after about 4 days, and Open-Meteo gave/,
      );
    });
  });

  it("warns only when the two zones differ on that date", () => {
    const paris = byHour({ zone: "Europe/Paris" });
    expect(airZoneNote(paris, "Europe/Berlin", DAY)).toBeNull();
    expect(airZoneNote(paris, "Asia/Kolkata", DAY)).toContain("4.5 h off");
    expect(airZoneNote(paris, "Africa/Lagos", DAY)).toBeNull();
    expect(airZoneNote(paris, "Africa/Lagos", "2031-07-01")).toContain("1 h");
  });

  it("says that a low value is not a promise, and where to look", () => {
    expect(AIR_CAVEAT).toContain("does not mean that the air is safe");
    expect(AIR_CAVEAT).toContain("official local readings");
  });
});
