import { describe, expect, it } from "vitest";
import {
  CONFIRM_INPUT_KEY,
  confirmWrite,
  quoteForConfirmation,
} from "./_confirm";

const REQUEST = {
  message: "Replace it?",
  label: "Replace the description",
  change: { id: "555", patch: { description: "new" } },
};

/** The requestState an ask round mints for {@link REQUEST}. */
function mintedState(): string {
  const outcome = confirmWrite({ clientElicitation: true }, REQUEST);
  if (outcome.status !== "ask") throw new Error("expected an ask");
  return outcome.result.requestState as string;
}

function answer(response: unknown, requestState = mintedState()) {
  return confirmWrite(
    {
      clientElicitation: true,
      inputResponses: { [CONFIRM_INPUT_KEY]: response },
      requestState,
    },
    REQUEST,
  );
}

describe("confirmWrite", () => {
  it("is unavailable without the client's elicitation capability", () => {
    expect(confirmWrite(undefined, REQUEST)).toEqual({
      status: "unavailable",
    });
    expect(confirmWrite({ clientElicitation: false }, REQUEST)).toEqual({
      status: "unavailable",
    });
  });

  it("asks with a form-mode elicitation and a state bound to the change", () => {
    const outcome = confirmWrite({ clientElicitation: true }, REQUEST);
    expect(outcome.status).toBe("ask");
    if (outcome.status !== "ask") return;
    expect(outcome.result.resultType).toBe("input_required");
    expect(outcome.result.inputRequests?.[CONFIRM_INPUT_KEY]).toMatchObject({
      method: "elicitation/create",
      params: {
        message: "Replace it?",
        requestedSchema: {
          type: "object",
          properties: {
            confirm: { type: "boolean", title: "Replace the description" },
          },
        },
      },
    });
    // Hosts treat a required boolean differently, so it is not required.
    expect(JSON.stringify(outcome.result.inputRequests)).not.toContain(
      '"required"',
    );
    expect(outcome.result.requestState).toMatch(/^[0-9a-f]{64}$/);
  });

  it("accepts a ticked accept for the same change", () => {
    expect(answer({ action: "accept", content: { confirm: true } })).toEqual({
      status: "accepted",
    });
  });

  it.each([
    ["a decline", { action: "decline" }],
    ["an unticked accept", { action: "accept", content: { confirm: false } }],
    ["an accept with no value", { action: "accept" }],
  ])("treats %s as a no", (_label, response) => {
    expect(answer(response)).toMatchObject({
      status: "declined",
      warning: expect.stringContaining("came back declined"),
    });
  });

  it("treats a cancel as no answer, never as a refusal", () => {
    const outcome = answer({ action: "cancel" });
    expect(outcome).toMatchObject({
      status: "unanswered",
      warning: expect.stringContaining("was not answered"),
      advice: expect.stringContaining("scheduled run"),
    });
    expect(JSON.stringify(outcome)).not.toContain("declined");
  });

  it("asks again when the accept was for a different change", () => {
    const outcome = answer(
      { action: "accept", content: { confirm: true } },
      "f".repeat(64),
    );
    expect(outcome.status).toBe("ask");
  });

  it("asks again when no state came back", () => {
    const outcome = confirmWrite(
      {
        clientElicitation: true,
        inputResponses: {
          [CONFIRM_INPUT_KEY]: { action: "accept", content: { confirm: true } },
        },
      },
      REQUEST,
    );
    expect(outcome.status).toBe("ask");
  });

  it("asks when the retry carried no answer for its key", () => {
    const outcome = confirmWrite(
      {
        clientElicitation: true,
        inputResponses: { other: { action: "accept" } },
        requestState: mintedState(),
      },
      REQUEST,
    );
    expect(outcome.status).toBe("ask");
  });
});

describe("quoteForConfirmation", () => {
  it("names an empty text", () => {
    expect(quoteForConfirmation(null)).toBe("(empty)");
    expect(quoteForConfirmation("  ")).toBe("(empty)");
  });

  it("keeps a short text whole and cuts a long one with a count", () => {
    expect(quoteForConfirmation("notes")).toBe("notes");
    const long = "a".repeat(1600);
    expect(quoteForConfirmation(long)).toBe(
      `${"a".repeat(1500)}… (100 more characters)`,
    );
  });
});
