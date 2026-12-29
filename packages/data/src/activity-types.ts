const RUNNING_TYPES = new Set([
  "Run",
  "VirtualRun",
  "TrailRun",
  "Walk",
  "Hike",
]);

/**
 * The run types: the only types that get a pace per km, in the text tools
 * and the MCP Apps alike. Walk and Hike are not here: they show km/h
 * everywhere (#172), while {@link isRunning} still counts them for their
 * step cadence. The one home for this set; the server re-exports it from
 * `utils/running.ts`.
 */
export const PACE_ACTIVITY_TYPES: ReadonlySet<string> = new Set([
  "Run",
  "TrailRun",
  "VirtualRun",
]);

const SWIMMING_TYPES = new Set(["Swim", "OpenWaterSwim"]);

export function isRunning(activityType: string): boolean {
  return RUNNING_TYPES.has(activityType);
}

export function isSwimming(activityType: string): boolean {
  return SWIMMING_TYPES.has(activityType);
}

/** A cadence unit label: steps, strokes or revolutions per minute. */
export type CadenceLabel = "spm" | "strokes/min" | "rpm";

/**
 * The label for a type's cadence, in the unit the text tools and the MCP
 * Apps show it: steps per minute for the step-cadence types
 * ({@link isRunning}; doubled from intervals.icu's strides per minute),
 * strokes per minute for a swim (intervals.icu's `average_cadence` and
 * cadence stream count strokes there, docs/api-notes.md), rpm otherwise.
 * The one home for this label: the server's `cadenceLabel`
 * (`intervalLaps.ts`) re-exports it.
 */
export function cadenceLabel(activityType: string): CadenceLabel {
  if (isRunning(activityType)) return "spm";
  return isSwimming(activityType) ? "strokes/min" : "rpm";
}

/** "VirtualRun" as a person writes it: "Virtual run". */
export function activityTypeName(type: string): string {
  return type.replace(
    /(?<=[a-z])[A-Z]/g,
    (letter) => ` ${letter.toLowerCase()}`,
  );
}
