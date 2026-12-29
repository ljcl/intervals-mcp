/**
 * Rounds `value` to `dp` decimal places (default 0). The one home for the
 * round-to-N-decimals helper the intervals.icu read tools each hand-rolled
 * an identical copy of (get-activity, get-activity-streams, list-gear,
 * get-wellness).
 */
export function round(value: number, dp = 0): number {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}

/** {@link round} for a value that can be missing: null stays null. */
export function roundOrNull(
  value: number | null | undefined,
  dp = 0,
): number | null {
  return value == null ? null : round(value, dp);
}

/** A count with its noun: "1 run", "3 runs". `many` is an irregular plural. */
export const plural = (n: number, word: string, many = `${word}s`): string =>
  `${n} ${n === 1 ? word : many}`;

/** A clause as the start of a sentence. */
export const upperFirst = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** "a", "a and b", "a, b and c". */
export const listed = (items: string[]): string =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * The line a text tool prints for an indoor activity (`isIndoor`,
 * `utils/running.ts`), so the reader knows why there is no elevation, no
 * grade-adjusted pace and no weather (#517).
 */
export const INDOOR_NOTE =
  "Indoor activity (treadmill or trainer): no GPS, elevation, grade-adjusted pace or weather.";

/**
 * Note appended when an activity's `source` is `"STRAVA"`: intervals.icu has
 * no further detail for it through this API (see docs/api-notes.md's Strava
 * stub spike). Shared by list-activities and get-activity so the wording
 * matches in both places.
 */
export const STRAVA_STUB_NOTE =
  "stub: details unavailable through the API; use the HealthFit copy.";

/**
 * The activity's display name: its own `name`, else its `type`, else
 * "Workout" for an activity with neither. The one home for a fallback every
 * app/text surface reading an activity's name had its own copy of
 * (`server.ts`, `activityChartData.ts`, `routeMapData.ts`).
 */
export function activityDisplayName(activity: {
  name?: string | null;
  type?: string | null;
}): string {
  return activity.name ?? activity.type ?? "Workout";
}

/**
 * A feel value with intervals.icu's scale, so a bare "feel 1" is not read as
 * the worst. On intervals.icu 1 is "Strong", the strongest feeling, and 5 is
 * the weakest (docs/api-notes.md). Only the two ends are verified, so the
 * text names the scale, not a label for each value. The one home for this
 * text: get-activity and get-running-summary both print it through
 * `formatLoadLine`.
 */
export function formatFeel(feel: number): string {
  return `feel ${feel} (1 strongest to 5 weakest)`;
}

/**
 * `value` with an explicit "+" when it is above zero: "+4.2", "0", "-9".
 * With `fractionDigits` it is fixed to that many decimals and the sign
 * follows what is shown, so 0.04 prints "0.0", never "+0.0" or "-0.0".
 * Zero has no sign, as in the apps' `formatSignedTsb`, so a text tool and
 * its app agree. The one home for a signed number in the server's texts
 * (#146); a delta, form (TSB) or drift only reads correctly with its sign.
 */
export function formatSigned(value: number, fractionDigits?: number): string {
  const text =
    fractionDigits === undefined
      ? String(value)
      : value.toFixed(fractionDigits);
  const shown = Number(text);
  if (shown === 0)
    return fractionDigits === undefined ? "0" : (0).toFixed(fractionDigits);
  return shown > 0 ? `+${text}` : text;
}

/**
 * Format duration in seconds to HH:MM:SS or MM:SS string.
 */
export function formatDuration(seconds: number | null | undefined): string {
  if (
    seconds === null ||
    seconds === undefined ||
    Number.isNaN(seconds) ||
    seconds < 0
  ) {
    return "N/A";
  }

  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
