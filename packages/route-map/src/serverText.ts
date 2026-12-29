import { formatShortDate } from "@intervals-mcp/data";

/** A server sentence with its YYYY-MM-DD dates as the card writes dates. */
export function readableDates(text: string): string {
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) =>
    formatShortDate(date, "full"),
  );
}
