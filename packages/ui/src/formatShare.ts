/**
 * A share of 0 to 100 as a card prints it: whole percents, and "<1%" for one
 * that is not zero, so that the intensity bar and the zone rows agree.
 */
export function formatShare(pct: number): string {
  return pct > 0 && pct < 0.5 ? "<1%" : `${Math.round(pct)}%`;
}
