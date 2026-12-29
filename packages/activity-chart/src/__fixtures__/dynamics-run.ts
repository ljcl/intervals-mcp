import { type ActivityStreamData } from "../types";
import { streamsOf, summaryOf } from "./build-run";

/**
 * An invented steady run with the four running dynamics. They drift as the run
 * goes on, and they have a gap where the footpod lost its connection.
 */
const { streams, laps } = streamsOf([
  { name: "Steady", seconds: 3000, pace: 312, hr: 152 },
]);
const time = streams.time ?? [];

const drift = (from: number, perHour: number, noise: number, decimals = 0) =>
  time.map((t, i) =>
    i >= 100 && i < 106
      ? null
      : Number(
          (
            from +
            (perHour * t) / 3600 +
            noise * Math.sin(i * 1.3) * Math.cos(i * 0.37)
          ).toFixed(decimals),
        ),
  );

export const dynamicsRun: ActivityStreamData = {
  activityId: "9990002",
  activityType: "Run",
  name: "Steady run with a footpod",
  summary: summaryOf("2026-07-06", streams),
  streams: {
    ...streams,
    stance_time: drift(244, 12, 4),
    vertical_oscillation: drift(82, 5, 2, 1),
    vertical_ratio: drift(7.1, 0.5, 0.15, 2),
    step_length: drift(1180, -50, 25),
  },
  laps,
};
