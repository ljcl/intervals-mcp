/**
 * The sentences of an MCP App card: the takeaway above its numbers, the
 * notices under its chart and the standing notes behind "About these
 * numbers". A card names no tool and no argument, and it writes a date as
 * "2 Mar", so a warning that breaks one of those rules in a text tool has a
 * second wording here, from the same facts.
 */
import {
  type CardNotice,
  type CardTakeaway,
  formatShortDate,
} from "@intervals-mcp/data";

/** The card sentences an app feed can carry. */
export interface CardText {
  /** Absent when there is nothing to say (no data in the window). */
  takeaway?: CardTakeaway;
  /** Changes how the card reads for this call. Empty when nothing does. */
  notices: CardNotice[];
  /** True on every call of this scope. */
  about: string[];
}

/** One fact for the reader, in the words of the text tool and of the card. */
export interface CardNote {
  /** The text tool's warning; null when only the card says it. */
  text: string | null;
  /** The card's sentence; null when the card shows it another way. */
  card: string | null;
  /** True on every call of this scope: it goes to `about`, not `notices`. */
  standing?: boolean;
  /** Data is missing, so a number on the card is wrong or absent. */
  care?: boolean;
}

/** A sentence with each date as the card writes it: "2 Mar". */
export const cardDates = (text: string): string =>
  text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => formatShortDate(date));

/** A warning that names no tool or argument: the card says the same. */
export const sameNote = (text: string, care = false): CardNote => ({
  text,
  card: cardDates(text),
  care,
});

/** The card's share of `notes`. */
export function cardNotes(
  notes: readonly CardNote[],
): Pick<CardText, "notices" | "about"> {
  const notices: CardNotice[] = [];
  const about: string[] = [];
  for (const { card, standing, care } of notes) {
    if (card === null) continue;
    if (standing) about.push(card);
    else notices.push({ text: card, level: care ? "care" : "info" });
  }
  return { notices, about };
}

/** The text tool's share of `notes`. */
export const textNotes = (notes: readonly CardNote[]): string[] =>
  notes.flatMap(({ text }) => (text === null ? [] : [text]));
