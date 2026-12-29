import { formatKm, formatTime } from "@intervals-mcp/data";
import { type MetricSeries } from "./metrics";
import { type RouteStreams } from "./types";

export interface Reading {
  /** How far along the route, and how long into the run. */
  where: string;
  values: Array<{ key: MetricSeries["key"]; label: string; text: string }>;
}

/** Everything that is known about one point of the route. */
export function readingAt(
  index: number,
  streams: RouteStreams | undefined,
  series: MetricSeries[],
): Reading {
  const metres = streams?.distance?.[index];
  const seconds = streams?.time?.[index];
  return {
    where: [
      metres != null && formatKm(metres),
      seconds != null && formatTime(seconds),
    ]
      .filter(Boolean)
      .join(" · "),
    // A gap in one stream leaves out that value alone.
    values: series.flatMap(({ key, shortLabel, values, format }) => {
      const value = values[index];
      if (value == null) return [];
      const text = format(value);
      return text === "—" ? [] : [{ key, label: shortLabel, text }];
    }),
  };
}

/** The reading in one line, for a screen reader. */
export function readingText({ where, values }: Reading): string {
  return [where, ...values.map((v) => `${v.label} ${v.text}`)]
    .filter(Boolean)
    .join(", ");
}
