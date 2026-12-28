import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  ASK_NOTES,
  type MessageApp,
  sendToChat,
  useAskClaude,
} from "./askClaude";
import { renderHook } from "./renderHook";

const host = (
  sendMessage: MessageApp["sendMessage"],
  message: unknown = {},
): MessageApp => ({ getHostCapabilities: () => ({ message }), sendMessage });

describe("sendToChat", () => {
  it("sends the text as the athlete's message", async () => {
    const send = vi.fn(async () => ({}));
    expect(await sendToChat(host(send), "Open it")).toBe("sent");
    expect(send).toHaveBeenCalledWith({
      role: "user",
      content: [{ type: "text", text: "Open it" }],
    });
  });

  it("tells a refusal and a lost connection from a sent message", async () => {
    const refused = host(async () => ({ isError: true }));
    const lost = host(async () => Promise.reject(new Error("closed")));
    expect(await sendToChat(refused, "x")).toBe("refused");
    expect(await sendToChat(lost, "x")).toBe("unknown");
  });

  it("sends nothing when the host takes no messages", async () => {
    const send = vi.fn(async () => ({}));
    const none = { getHostCapabilities: () => undefined, sendMessage: send };
    expect(await sendToChat(none, "x")).toBe("unsupported");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("useAskClaude", () => {
  it("sends once for a double tap, and can send again after the answer", async () => {
    let answer!: (result: { isError?: boolean }) => void;
    const send = vi.fn(
      () =>
        new Promise<{ isError?: boolean }>((resolve) => {
          answer = resolve;
        }),
    );
    const app = host(send);
    const harness = await renderHook(
      () => useAskClaude(app, "day 1"),
      undefined,
    );
    expect(harness.current()).toMatchObject({ available: true, note: null });

    await act(async () => {
      harness.current().ask("one");
      harness.current().ask("one");
    });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => answer({}));
    expect(harness.current().note).toBe(ASK_NOTES.sent);

    await act(async () => harness.current().ask("two"));
    expect(harness.current().note).toBeNull();
    await act(async () => answer({ isError: true }));
    expect(harness.current().note).toBe(ASK_NOTES.refused);
    expect(send).toHaveBeenCalledTimes(2);
    await harness.unmount();
  });

  it("shows the note only for the choice it was sent for", async () => {
    const app = host(async () => ({}));
    const harness = await renderHook(
      (day: string) => useAskClaude(app, day),
      "5 Jan" as string,
    );
    await act(async () => harness.current().ask("x"));
    expect(harness.current().note).toBe(ASK_NOTES.sent);
    await harness.rerender("6 Jan");
    expect(harness.current().note).toBeNull();
    await harness.unmount();
  });

  it("is not available without an app", async () => {
    const harness = await renderHook(() => useAskClaude(null, ""), undefined);
    expect(harness.current().available).toBe(false);
    await act(async () => harness.current().ask("x"));
    expect(harness.current().note).toBeNull();
    await harness.unmount();
  });
});
