import { comparisonTitle, type RunSide, type SideInput } from "./runSides";
import { type CompareData } from "./types";

/**
 * The feed has the sentences of the text tool, which counts "activity 1" and
 * "activity 2". The table and the bars name the same two "Run 1" and "Run 2".
 */
export function withSideNames(
  text: string,
  sides: readonly [RunSide, RunSide],
): string {
  return text.replace(/\b[Aa]ctivity ([12])\b/g, (_, number: string) =>
    number === "1" ? sides[0].label : sides[1].label,
  );
}

/**
 * The warnings that the card must give. With two activities of one sport that
 * is no run, its title says so ("Walk comparison"), and each number shown is
 * one that the sport has.
 */
export function cardWarnings({
  warnings = [],
  activity_1,
  activity_2,
}: Pick<CompareData, "warnings"> & {
  activity_1: SideInput;
  activity_2: SideInput;
}): string[] {
  if (comparisonTitle(activity_1, activity_2) === "Activity comparison")
    return warnings;
  return warnings.filter((text) => !/ is not a running activity \(/.test(text));
}

/**
 * The notes on the elevation of the two: of the whole activity, and of the
 * table by km without the sentence that says the same for each km.
 */
export function elevationNotes(
  whole: string | null | undefined,
  byKm: string | null | undefined,
): string[] {
  const repeated = whole?.replace("elevation gain", "per-km elevation");
  const rest = repeated ? byKm?.replace(repeated, "").trim() : byKm;
  return [whole, rest].filter(
    (note) => note != null && note !== "",
  ) as string[];
}
