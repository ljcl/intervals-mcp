import { formatShortDate, speedSport } from "@intervals-mcp/data";

/** One activity of the pair, as the card names it. */
export interface RunSide {
  key: "a" | "b";
  /** "Run 1": the server's sentences count the two the same way. */
  label: string;
  name: string;
  /** False when both have this name: the card then says it once, in its header. */
  showName: boolean;
  /** "1 Jun", or "1 Jun 2025" when a date of the pair is not of this year. Null before the server says it. */
  date: string | null;
  /** For a screen reader: "Run 1, Bay Run, 1 Jun 2026". */
  fullName: string;
  color: string;
}

export interface SideInput {
  name: string;
  /** The intervals.icu type: "Run", "TrailRun", "Ride". */
  type: string;
  /** YYYY-MM-DD. */
  date?: string | null;
}

/** "Run", "Walk", "Ride"; "Activity" for a type of more than one word. */
function noun(type: string): string {
  if (speedSport(type) === "run") return "Run";
  return /^[A-Z][a-z]+$/.test(type) ? type : "Activity";
}

/** "Run comparison", or "Activity comparison" for two sports. */
export function comparisonTitle(a: SideInput, b: SideInput): string {
  const word = noun(a.type) === noun(b.type) ? noun(a.type) : "Activity";
  return `${word} comparison`;
}

/**
 * The names of the two sides. The number and the date keep two runs of one
 * route apart, because they often have the same name. The dates have their year
 * when one of them is not of `thisYear`.
 */
export function runSides(
  a: SideInput,
  b: SideInput,
  thisYear: number,
): [RunSide, RunSide] {
  const year = [a, b].some(
    ({ date }) => date && Number(date.slice(0, 4)) !== thisYear,
  )
    ? "full"
    : "none";
  const side = (
    key: "a" | "b",
    number: number,
    color: string,
    { name, type, date }: SideInput,
  ): RunSide => ({
    key,
    label: `${noun(type)} ${number}`,
    name,
    showName: a.name !== b.name,
    date: date ? formatShortDate(date, year) : null,
    fullName: [
      `${noun(type)} ${number}`,
      name,
      ...(date ? [formatShortDate(date, "full")] : []),
    ].join(", "),
    color,
  });
  return [
    side("a", 1, "var(--chart-run-a)", a),
    side("b", 2, "var(--chart-run-b)", b),
  ];
}
