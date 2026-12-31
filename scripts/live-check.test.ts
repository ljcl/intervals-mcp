/**
 * Keeps the claim of live-check.ts true: it calls every read-only text tool
 * (#714). Reads the source, because an import would run the
 * check. Runs on `bun test scripts`.
 */
import { describe, expect, test } from "bun:test";
import path from "node:path";
import lock from "../apps/server/tool-surface.lock.json";

const source = await Bun.file(
  path.join(import.meta.dirname, "live-check.ts"),
).text();

/** Tools that the script does not call, with the reason for each. */
const LEFT_OUT: Record<string, string> = {
  "log-activity": "writes",
  "update-activity": "writes",
  "update-gear": "writes",
  "update-wellness": "writes",
  "manage-corridors": "writes",
  "stitch-route": "writes",
  "amend-route": "writes",
  "view-activity-chart": "its data feed is called",
  "view-activity-zones": "its text twin is called",
  "view-cadence-trends": "its data feed is called",
  "view-compare-activities": "its text twin and data feed are called",
  "view-fitness-trend": "its text twin and data feed are called",
  "view-route-map": "its data feed is called",
  "view-route-suggestions": "its text twin is called",
  "view-training-load": "its text twin is called",
  "view-wellness": "its text twin is called",
  "get-activity-reps-data": "get-interval-analysis's result",
  "get-activity-zones-data": "get-activity-zones reads the same",
  "get-route-suggestions-data": "suggest-run-route reads the same",
  "get-run-heatmap-data": "view-run-heatmap is called",
  "get-training-load-data": "get-training-load reads the same",
  "get-wellness-trend-data": "get-wellness reads the same",
};

/** A check names its tool first: `name = "get-wellness"`, or with a variant after it. */
const isCalled = (tool: string) =>
  new RegExp(`name = ["\`]${tool}["\` ]`).test(source);

const tools = Object.keys(lock.tools);

describe("live-check.ts", () => {
  test("calls every tool that is not in the left-out list", () => {
    const missing = tools.filter((t) => !(t in LEFT_OUT) && !isCalled(t));
    expect(missing).toEqual([]);
  });

  test("the left-out list names only real tools that are not called", () => {
    const wrong = Object.keys(LEFT_OUT).filter(
      (t) => !tools.includes(t) || isCalled(t),
    );
    expect(wrong).toEqual([]);
  });
});
