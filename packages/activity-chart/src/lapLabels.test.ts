import { describe, expect, it } from "vitest";
import { type LapLabelBand, lapMarks, selectLapLabels } from "./lapLabels";
import { type ChartLap } from "./normalize";

/** Contiguous, evenly-spaced bands of a given width in axis units. */
function bands(names: string[], width: number): LapLabelBand[] {
  return names.map((name, i) => ({
    name,
    start: i * width,
    end: (i + 1) * width,
  }));
}

describe("selectLapLabels", () => {
  it("labels every band when there is room for the text", () => {
    // 4 wide bands across a wide plot: each 500px band dwarfs its ~48px label.
    const b = bands(["Warmup", "Tempo", "Cruise", "Cooldown"], 500);
    expect(selectLapLabels(b, 0, 2000, 2000)).toEqual([true, true, true, true]);
  });

  it("drops labels that would stack on top of each other", () => {
    // 6 narrow contiguous bands on a small plot: labels can't all fit, so the
    // dense run collapses to a subset instead of an unreadable smear.
    const b = bands(
      ["Tempo 3k", "Warmup", "Tempo 2k", "Rest", "Tempo 1k", "Jog"],
      10,
    );
    const flags = selectLapLabels(b, 0, 60, 300);
    // First always wins; not all six can render.
    expect(flags[0]).toBe(true);
    expect(flags.filter(Boolean).length).toBeLessThan(b.length);
  });

  it("keeps the first label of a colliding run and hides its neighbour", () => {
    // Two touching bands, each only wide enough for one label's text.
    const b: LapLabelBand[] = [
      { name: "Tempo 2k", start: 0, end: 30 },
      { name: "Tempo 1k", start: 30, end: 60 },
    ];
    // Plot so narrow that "Tempo 2k" (~48px) overruns the 30-unit band.
    expect(selectLapLabels(b, 0, 60, 90)).toEqual([true, false]);
    // Widen the plot and both fit.
    expect(selectLapLabels(b, 0, 60, 600)).toEqual([true, true]);
  });

  it("ignores bands outside the visible (zoomed) window", () => {
    const b = bands(["A", "B", "C", "D"], 100);
    // Window only covers the third band (200–300).
    const flags = selectLapLabels(b, 210, 290, 400);
    expect(flags).toEqual([false, false, true, false]);
  });

  it("skips empty label names without consuming horizontal room", () => {
    const b: LapLabelBand[] = [
      { name: "", start: 0, end: 10 },
      { name: "Real", start: 10, end: 500 },
    ];
    expect(selectLapLabels(b, 0, 500, 500)).toEqual([false, true]);
  });

  it("returns all-false for a degenerate axis or unmeasured plot", () => {
    const b = bands(["A", "B"], 100);
    expect(selectLapLabels(b, 0, 0, 500)).toEqual([false, false]);
    expect(selectLapLabels(b, 0, 200, 0)).toEqual([false, false]);
  });

  it("orders by start position regardless of input order", () => {
    // Same two touching, colliding bands supplied out of order.
    const b: LapLabelBand[] = [
      { name: "Tempo 1k", start: 30, end: 60 },
      { name: "Tempo 2k", start: 0, end: 30 },
    ];
    // The earlier band (index 1) wins; the later one (index 0) drops.
    expect(selectLapLabels(b, 0, 60, 90)).toEqual([false, true]);
  });

  it("names a rest only inside its own band", () => {
    const b: LapLabelBand[] = [
      { name: "Recovery", start: 0, end: 20, isRest: true },
      { name: "Tempo 2k", start: 20, end: 100 },
      { name: "Recovery", start: 100, end: 120, isRest: true },
    ];
    // The 40 px of a rest's band, and then 120 px.
    expect(selectLapLabels(b, 0, 200, 400)).toEqual([false, true, false]);
    expect(selectLapLabels(b, 0, 200, 1200)).toEqual([true, true, true]);
  });

  it("leaves out a name that would run past the end of the plot", () => {
    const b = bands(["Warmup", "Cooldown"], 100);
    expect(selectLapLabels(b, 0, 110, 200)).toEqual([true, false]);
  });
});

describe("lapMarks", () => {
  const lap = (start: number, end: number, isRest = false): ChartLap => ({
    name: isRest ? "Rest" : "Rep",
    startTime: start,
    endTime: end,
    startDistance: start * 3,
    endDistance: end * 3,
    distance: (end - start) * 3,
    isRest,
  });

  it("places the laps in the window and shades the rests alone", () => {
    const laps = [lap(0, 100), lap(100, 150, true), lap(150, 250)];
    expect(lapMarks(laps, "time", [50, 150], 400)).toEqual([
      { id: "0-Rep", from: 0, to: 0.5, label: "Rep", shade: null },
      { id: "1-Rest", from: 0.5, to: 1, label: "Rest", shade: "rest" },
    ]);
  });

  it("shades every second lap when none is a rest", () => {
    const laps = [lap(0, 100), lap(100, 200), lap(200, 300)];
    expect(
      lapMarks(laps, "distance", [0, 900], 400).map((mark) => mark.shade),
    ).toEqual([null, "lap", null]);
  });

  it("has no mark for a window with no width", () => {
    expect(lapMarks([lap(0, 100)], "time", [50, 50], 400)).toEqual([]);
  });
});
