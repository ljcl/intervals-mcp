import { formatKm, formatTime } from "@intervals-mcp/data";
import { type XKey } from "./axis";
import { type Metric, metricName, readMetric } from "./metrics";
import { type ActivityMeta, type ChartDataPoint } from "./types";

const metres = (m: number) => `${Math.round(m)} m`;

/** A label of the X axis. */
export const formatX = (x: number, xKey: XKey) =>
  xKey === "time" ? formatTime(x) : metres(x);

/** Where a point is: "7.20 km · 38:10", and in metres for a swim. */
export function pointPosition(
  { distance, time }: ChartDataPoint,
  meta: ActivityMeta,
): string {
  const at = formatTime(time);
  if (distance === undefined) return at;
  return `${meta.isSwimming ? metres(distance) : formatKm(distance)} · ${at}`;
}

/**
 * A point and every value on screen, for a screen reader. A gap is left out,
 * and a 0 is a reading: 0 W is coasting.
 */
export function describePoint(
  point: ChartDataPoint,
  metrics: readonly Metric[],
  meta: ActivityMeta,
): string {
  const values = metrics.flatMap((metric) => {
    const value = point[metric.key];
    return value == null
      ? []
      : [
          `${metricName(metric, meta.speed)} ${readMetric(metric, value, meta)}`,
        ];
  });
  return [pointPosition(point, meta), ...values].join(", ");
}

/** The two ends of the window, in the unit of the X axis: "22:20–28:00". */
export function windowSpan(
  from: ChartDataPoint | undefined,
  to: ChartDataPoint | undefined,
  xKey: XKey,
): string | null {
  const [start, end] = [from?.[xKey], to?.[xKey]];
  if (start === undefined || end === undefined) return null;
  return xKey === "time"
    ? `${formatTime(start)}–${formatTime(end)}`
    : `${Math.round(start)}–${Math.round(end)} m`;
}
