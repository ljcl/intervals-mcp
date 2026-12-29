import { type Stat } from "@intervals-mcp/ui";
import { stat } from "./activityCard";
import { readableDates } from "./serverText";
import { type RouteSuggestionsData, type SuggestionStats } from "./types";

const km = (metres: number) => (metres / 1000).toFixed(1);
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** What to compare the options on, rounded as suggest-run-route's text. */
export function suggestionStats(s: SuggestionStats): Stat[] {
  const off = km(Math.abs(s.distance_diff_m));
  const sign = s.distance_diff_m >= 0 ? "+" : "−";
  return [
    {
      ...stat("Distance", `${km(s.distance_m)} km`),
      delta: {
        text: off === "0.0" ? "as planned" : `${sign}${off} km on plan`,
      },
    },
    {
      ...stat("Climb", `${s.climb_m} m`),
      note: `${s.climb_per_km} m/km`,
    },
    { ...stat("Score", String(s.score)), note: "of 100" },
  ];
}

/**
 * The parts of the score that are about the ground. A number the server could
 * not work out is left out.
 */
export function suggestionFacts(s: SuggestionStats): string[] {
  const split = s.waterfront_share != null && s.park_share != null;
  return [
    s.path_share !== null && `Paths ${percent(s.path_share)}`,
    split && `Waterfront ${percent(s.waterfront_share!)}`,
    split && `Parks ${percent(s.park_share!)}`,
    !split &&
      s.green_share !== null &&
      `Parks or water ${percent(s.green_share)}`,
    s.crossings_per_km !== null && `Crossings ${s.crossings_per_km} /km`,
    s.signals_per_km !== null && `Signals ${s.signals_per_km} /km`,
    s.main_road_km !== null && `Main roads ${s.main_road_km} km`,
  ].filter((fact) => fact !== false);
}

/** What lost the score points, as the text says it, or null when none did. */
export function scoreLossText(s: SuggestionStats): string | null {
  return s.losses.length > 0
    ? `Score lost: ${s.losses.map((l) => `${l.label} ${l.points}`).join(", ")}.`
    : null;
}

/** The planned run: "20 Oct 2026 · 6.0 km planned". */
export function suggestionSubtitle({
  date,
  distance_m,
}: RouteSuggestionsData): string | undefined {
  const parts = [
    date && readableDates(date),
    distance_m != null && `${km(distance_m)} km planned`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** Where the routes start, how that was chosen, and where they end. */
export function suggestionPlaces({
  startLabel,
  startSource,
  endLabel,
}: RouteSuggestionsData): string | null {
  if (!startLabel) return null;
  return `From ${startLabel}${startSource ? ` (${startSource})` : ""}${endLabel ? ` to ${endLabel}` : ""}.`;
}

/** An option's name on its pill: its score is a stat. */
export function optionName(label: string): string {
  return readableDates(label.replace(/, score \d+$/, ""));
}
