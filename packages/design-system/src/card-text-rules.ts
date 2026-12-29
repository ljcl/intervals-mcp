/** The wording rules of a card ("Card anatomy" in docs/mcp-apps.md). */

const MONTHS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec";

/** The breaches of the wording rules in one piece of visible text. */
export function textProblems(text: string): string[] {
  const problems: string[] = [];
  const say = (pattern: RegExp, what: string) => {
    const found = text.match(pattern);
    if (found) problems.push(`${what}: "${found[0]}"`);
  };
  say(/\b\d{4}[-/]\d{2}[-/]\d{2}\b/, "an ISO date");
  // Not "1 Jun 26 km" or "1 Jun 10:30", where the number is another thing.
  say(
    new RegExp(`\\b\\d{1,2} (?:${MONTHS}) \\d{2}(?![\\d:.]|\\s*[a-z%°/])`),
    "a year of two digits",
  );
  say(/\d'\d{2}/, "a pace that is not m:ss");
  say(
    /\d(?:km\/h|\/?km|bpm|spm|ms|kg|°C|W)\b|\d\.\d+[hm]\b|(?<!\/)\b(?:[6-9]\d|\d{3,})m\b/,
    "a number joined to its unit",
  );
  return problems;
}
