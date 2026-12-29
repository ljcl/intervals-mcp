import { describe, expect, it } from "vitest";
import { describeLanding, scopeLanding, settleSetScope } from "./setScope";

const SERIES = ["a", "b"] as const;

describe("scopeLanding", () => {
  it("prefers a loaded payload over an error", () => {
    expect(scopeLanding("runOnly", false, "Error: boom")).toEqual({
      scope: "runOnly",
      status: "empty",
    });
    expect(scopeLanding("wholeBody", null, "Error: boom")).toEqual({
      scope: "wholeBody",
      status: "failed",
      error: "Error: boom",
    });
    expect(scopeLanding("wholeBody", null, null)).toEqual({
      scope: "wholeBody",
      status: "loading",
    });
  });
});

describe("settleSetScope", () => {
  it("refuses a call that names nothing before the card's own refusal", () => {
    const result = settleSetScope({}, SERIES, "refused", []);
    expect(result).toEqual({
      kind: "error",
      text: "Pass scope (wholeBody or runOnly), or name series (a, b) in show or hide.",
    });
  });

  it("shows and hides the series named, once each, leaving the scope alone", () => {
    expect(
      settleSetScope({ show: ["a"], hide: ["b", "b"] }, SERIES, null, []),
    ).toEqual({
      kind: "ok",
      scope: undefined,
      visible: { a: true, b: false },
    });
  });

  it("accepts the scope on its own", () => {
    expect(settleSetScope({ scope: "wholeBody" }, SERIES, null, [])).toEqual({
      kind: "ok",
      scope: "wholeBody",
      visible: {},
    });
  });

  it("refuses the whole call for series both shown and hidden, in chart order", () => {
    expect(
      settleSetScope(
        { scope: "runOnly", show: ["b", "a"], hide: ["b", "a"] },
        SERIES,
        null,
        [],
      ),
    ).toEqual({ kind: "error", text: "Cannot both show and hide a, b." });
  });

  it("joins a both-ways series with the card's problems", () => {
    const result = settleSetScope({ show: ["a"], hide: ["a"] }, SERIES, null, [
      "No b.",
    ]);
    expect(result).toEqual({
      kind: "error",
      text: "Cannot both show and hide a. No b.",
    });
  });

  it("returns only the named series", () => {
    expect(
      settleSetScope({ scope: "runOnly", hide: ["b"] }, SERIES, null, []),
    ).toEqual({ kind: "ok", scope: "runOnly", visible: { b: false } });
  });
});

describe("describeLanding", () => {
  it.each([
    ["drawn", ["a", "b"], "Showing runs only. Hidden: a, b."],
    ["drawn", [], "Showing runs only. Nothing hidden."],
    [
      "loading",
      ["a"],
      "Switching to runs only; it is still loading. Hidden: a.",
    ],
    [
      "loading",
      [],
      "Switching to runs only; it is still loading. Nothing hidden.",
    ],
  ] as const)("says %s with %j hidden", (status, hidden, text) => {
    expect(describeLanding({ scope: "runOnly", status }, [...hidden])).toBe(
      text,
    );
  });

  it("quotes a failure without its Error prefix or stop", () => {
    expect(
      describeLanding(
        { scope: "runOnly", status: "failed", error: "Error: down." },
        ["a"],
      ),
    ).toBe(
      "Runs only failed to load: down. The card shows the error with a retry. Hidden: a.",
    );
  });

  it("strips a long run of closing stops", () => {
    expect(
      describeLanding(
        {
          scope: "wholeBody",
          status: "failed",
          error: `down${".".repeat(50_000)}`,
        },
        [],
      ),
    ).toBe(
      "Whole body failed to load: down. The card shows the error with a retry. Nothing hidden.",
    );
  });
});
