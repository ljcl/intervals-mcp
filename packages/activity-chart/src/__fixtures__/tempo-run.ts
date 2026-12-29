import { type ActivityStreamData } from "../types";
import { splitRowsOf, streamsOf, summaryOf } from "./build-run";

const { streams, laps } = streamsOf(
  [
    { name: "Warmup", seconds: 540, pace: 345, hr: 138 },
    { name: "Tempo 3k", seconds: 840, pace: 280, hr: 168 },
    { name: "Recovery", seconds: 180, pace: 780, hr: 126, rest: true },
    { name: "Tempo 2k", seconds: 550, pace: 275, hr: 172 },
    { name: "Recovery", seconds: 150, pace: 800, hr: 130, rest: true },
    { name: "Tempo 1k", seconds: 270, pace: 270, hr: 176 },
    { name: "Recovery", seconds: 150, pace: 780, hr: 134, rest: true },
    { name: "Cooldown", seconds: 540, pace: 350, hr: 146 },
  ],
  { power: true, dropoutAt: 78 },
);

const rows = splitRowsOf(streams);

/**
 * A whole feed of an invented tempo session, as the server sends it: rests by
 * their type, a heart rate dropout as `null`, the summary and the splits.
 */
export const tempoRun: ActivityStreamData = {
  activityId: "i1001",
  activityType: "Run",
  name: "Tempo 3-2-1",
  summary: summaryOf("2026-07-10", streams),
  streams,
  laps,
  splits: {
    verdict:
      "Second half 2.1% slower on the clock but only 0.4% slower grade-adjusted: the terrain explains most of it.",
    rows,
    groups: rows,
    fastest: 4,
    slowest: 6,
  },
};
