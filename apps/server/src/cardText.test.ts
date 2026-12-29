import { describe, expect, it } from "vitest";
import { cardDates, cardNotes, sameNote, textNotes } from "./cardText";

describe("card text", () => {
  const notes = [
    { text: "endDate is 2026-03-02.", card: "The window ends on 2 Mar." },
    { text: "For the model only.", card: null },
    { text: null, card: "Always true.", standing: true },
    sameNote("The plan ends on 2026-03-05."),
  ];

  it("splits the card's notes into this reading's and the standing ones", () => {
    expect(cardNotes(notes)).toEqual({
      notices: ["The window ends on 2 Mar.", "The plan ends on 5 Mar."],
      about: ["Always true."],
    });
    expect(cardNotes([])).toEqual({ notices: [], about: [] });
  });

  it("keeps the text tool's own wording and order", () => {
    expect(textNotes(notes)).toEqual([
      "endDate is 2026-03-02.",
      "For the model only.",
      "The plan ends on 2026-03-05.",
    ]);
  });

  it("writes every ISO date as the cards do", () => {
    expect(cardDates("From 2026-12-31 to 2027-01-04.")).toBe(
      "From 31 Dec to 4 Jan.",
    );
  });
});
