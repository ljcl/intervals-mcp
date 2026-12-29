/** Unit tests for cards.ts. Runs on `bun test scripts`. */
import { describe, expect, test } from "bun:test";
import { parseCardsArgs } from "./cards";

const names = (...argv: string[]) =>
  parseCardsArgs(argv).sheets.map((sheet) => sheet.name);

describe("parseCardsArgs", () => {
  test("writes four sheets when nothing is asked", () => {
    expect(names()).toEqual(["phone", "phone-dark", "desktop", "waiting"]);
  });

  test("--dark writes each view once, dark", () => {
    expect(names("--dark")).toEqual([
      "phone-dark",
      "desktop-dark",
      "waiting-dark",
    ]);
    expect(parseCardsArgs(["--dark"]).sheets.every((s) => s.dark)).toBe(true);
  });

  test("--width writes one sheet of cards at that width", () => {
    expect(parseCardsArgs(["--width", "320"]).sheets).toEqual([
      {
        name: "cards-320",
        story: "cards-all--phone",
        dark: false,
        cardWidth: 320,
        columns: 6,
      },
    ]);
    expect(parseCardsArgs(["--width", "760"]).sheets[0]!.columns).toBe(3);
  });

  test("the waiting sheet uses the story that sends no input", () => {
    expect(parseCardsArgs([]).sheets.at(-1)!.story).toBe("cards-all--waiting");
  });

  test("refuses what it does not know", () => {
    expect(() => parseCardsArgs(["--widht", "320"])).toThrow(
      "Unknown argument: --widht",
    );
    expect(() => parseCardsArgs(["--width"])).toThrow("--width needs a value");
    expect(() => parseCardsArgs(["--width", "wide"])).toThrow("200 to 2000 px");
  });
});
