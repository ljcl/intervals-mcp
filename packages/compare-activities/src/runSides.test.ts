import { describe, expect, it } from "vitest";
import { comparisonTitle, runSides } from "./runSides";

describe("runSides", () => {
  it("gives the year when a run is not of this year", () => {
    const dates = (first: string, second: string) =>
      runSides(
        { name: "A", type: "Run", date: first },
        { name: "B", type: "Run", date: second },
        2026,
      ).map((side) => side.date);
    expect(dates("2026-06-01", "2026-06-15")).toEqual(["1 Jun", "15 Jun"]);
    expect(dates("2025-06-01", "2026-06-15")).toEqual([
      "1 Jun 2025",
      "15 Jun 2026",
    ]);
  });

  it("tells two runs of one name apart by number and date", () => {
    const [a, b] = runSides(
      { name: "River Loop", type: "Run", date: "2025-11-16" },
      { name: "River Loop", type: "TrailRun", date: "2026-05-10" },
      2026,
    );
    expect(a).toMatchObject({
      label: "Run 1",
      date: "16 Nov 2025",
      fullName: "Run 1, River Loop, 16 Nov 2025",
      showName: false,
    });
    expect(b).toMatchObject({
      label: "Run 2",
      date: "10 May 2026",
      fullName: "Run 2, River Loop, 10 May 2026",
      showName: false,
    });
    expect(a.color).not.toBe(b.color);
  });

  it("names each side by its own type, and leaves out an unknown date", () => {
    const [a, b] = runSides(
      { name: "Hills", type: "Ride" },
      { name: "Gym", type: "WeightTraining" },
      2026,
    );
    expect(a).toMatchObject({
      label: "Ride 1",
      date: null,
      fullName: "Ride 1, Hills",
      showName: true,
    });
    expect(b.label).toBe("Activity 2");
  });
});

describe("comparisonTitle", () => {
  const side = (type: string) => ({ name: "x", type });

  it("names the sport of a pair, or says activity for two sports", () => {
    expect(comparisonTitle(side("Run"), side("VirtualRun"))).toBe(
      "Run comparison",
    );
    expect(comparisonTitle(side("Walk"), side("Walk"))).toBe("Walk comparison");
    expect(comparisonTitle(side("Run"), side("Ride"))).toBe(
      "Activity comparison",
    );
  });
});
