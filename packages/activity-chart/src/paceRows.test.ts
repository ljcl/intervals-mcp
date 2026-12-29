import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  fiveReps,
  fiveRepsWithSimilar,
  hillyTen,
  marathon,
  noneFound,
  treadmill,
} from "./__fixtures__/run-views";
import {
  describeRep,
  describeSplit,
  extremesText,
  paceScale,
  repsSummary,
  sentence,
  splitLabel,
  splitName,
  splitsSummary,
} from "./paceRows";
import { deltaText } from "./SimilarSessions";
import { type ChartSplitRow } from "./types";

const run = speedDisplay("Run");
const row = (startM: number, endM: number, partial = false) =>
  ({
    ...hillyTen.splits!.rows[0]!,
    startM,
    endM,
    distanceM: endM - startM,
    partial,
  }) satisfies ChartSplitRow;

describe("paceScale", () => {
  it("draws the fastest pace longest and keeps the slowest visible", () => {
    const at = paceScale([240, 300, 480]);
    expect(at(240)).toBe(1);
    expect(at(480)).toBeCloseTo(0.3);
    expect(at(300)).toBeGreaterThan(0.3);
  });

  it("does not stretch an even run over the whole track", () => {
    const at = paceScale([300, 303]);
    expect(at(303)).toBeGreaterThan(0.9);
  });

  it("has no length for a missing pace", () => {
    expect(paceScale([300, null])(null)).toBeNull();
    expect(paceScale([])(300)).toBeNull();
  });
});

describe("splitLabel", () => {
  it.each([
    [row(4000, 5000), "5"],
    [row(9000, 9600, true), "0.6 km"],
    // Under 1 m short: the server counts it as a full km.
    [row(4000, 4999), "5"],
    // A sliver the server folded into the last km.
    [row(5000, 6049), "6"],
    [row(5000, 10000), "6–10"],
    [row(40000, 42195, true), "41–42.2"],
    [row(40000, 41000, true), "41"],
  ])("labels %o as %s", (r, label) => {
    expect(splitLabel(r)).toBe(label);
  });
});

describe("splitName", () => {
  it("names a km, a group and what is left at the end", () => {
    expect(splitName(row(4000, 5000))).toBe("Km 5");
    expect(splitName(row(5000, 10000))).toBe("Km 6–10");
    expect(splitName(row(9000, 9600, true))).toBe("Last 0.6 km");
  });
});

describe("sentence", () => {
  it("starts and ends a server clause as a sentence, and only once", () => {
    expect(sentence("rep 5 was slower")).toBe("Rep 5 was slower.");
    expect(sentence("Pace held.")).toBe("Pace held.");
  });
});

describe("narration", () => {
  it("reads a split with its mark, and says a part km is partial", () => {
    const rows = hillyTen.splits!.rows;
    expect(describeSplit(rows[4]!, run, "slowest")).toBe(
      `Km 5, slowest, 5:58 per km, grade-adjusted 5:22, 159 bpm, elevation +31 m`,
    );
    expect(describeSplit(rows[9]!, run, null)).toMatch(
      /^Last 0\.6 km, partial, /,
    );
  });

  it("leaves out what a treadmill run does not have", () => {
    expect(describeSplit(treadmill.splits!.rows[0]!, run, null)).toBe(
      `Km 1, 5:30 per km`,
    );
  });

  it("reads a rep", () => {
    expect(describeRep(fiveReps.reps[0]!, run)).toBe(
      `Rep 1, 1000 m, 4:12 per km, 162 bpm`,
    );
  });

  it("names the difference to this session", () => {
    expect(deltaText(4)).toBe("4 s/km slower than this session");
    expect(deltaText(-4)).toBe("4 s/km faster than this session");
    expect(deltaText(0)).toBe("same pace as this session");
    expect(deltaText(null)).toBeNull();
  });
});

describe("model context", () => {
  it("names the fastest and slowest km", () => {
    expect(extremesText(hillyTen.splits!, run)).toBe(
      `Fastest km 9 (5:18), slowest km 5 (5:58).`,
    );
    expect(
      extremesText({ ...hillyTen.splits!, fastest: 1, slowest: 1 }, run),
    ).toBeNull();
  });

  it("says which rows are on screen", () => {
    expect(splitsSummary(marathon.splits!, true, run)).toMatch(
      /^On screen: 5 km groups, 43 km splits\. Fastest km .* fade, not terrain\.$/,
    );
  });

  it("describes the reps and the search below them", () => {
    expect(repsSummary(null, null, run)).toContain("still loading");
    expect(repsSummary(fiveReps, fiveRepsWithSimilar.similar!, run)).toBe(
      `On screen: 5 reps, average 4:11 per km. Rep 5 was 0.8% slower, at 8 bpm higher HR than rep 1. Below them, 5 earlier sessions with the same reps.`,
    );
    expect(repsSummary(fiveReps, noneFound.similar!, run)).toContain(
      noneFound.similar!.reason,
    );
  });
});
