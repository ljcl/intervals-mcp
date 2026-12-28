import { useCallback, useRef, useState } from "react";

/**
 * The part of the ext-apps `App` that puts a message in the chat. Structural,
 * so the real App and a test double both fit.
 */
export interface MessageApp {
  getHostCapabilities(): { message?: unknown } | undefined;
  sendMessage(params: {
    role: "user";
    content: Array<{ type: "text"; text: string }>;
  }): Promise<{ isError?: boolean }>;
}

/** True when the host takes messages from a card. */
export function canMessage(app: MessageApp | null | undefined): boolean {
  return Boolean(app?.getHostCapabilities()?.message);
}

/**
 * Sends `text` to the chat as the athlete's message. `refused` is the host's
 * own no. `unknown` is a timeout or a lost connection: the message can still
 * arrive, as when the athlete is slow to confirm it. `sent` says only that the
 * host took it, never that Claude did what it asks.
 */
export async function sendToChat(
  app: MessageApp,
  text: string,
): Promise<"sent" | "refused" | "unknown" | "unsupported"> {
  if (!canMessage(app)) return "unsupported";
  try {
    const result = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    return result.isError ? "refused" : "sent";
  } catch {
    return "unknown";
  }
}

export const ASK_NOTES = {
  sent: "Continue in the chat.",
  refused: "The message did not go to the chat. Try again.",
  unknown: "No answer from the chat. Look there before you try again.",
  unsupported: "This app does not take messages from a card.",
};

export interface AskClaude {
  /** False when the host takes no messages: then show no ask button. */
  available: boolean;
  /** What to show after a tap (`AskNote`), or null. */
  note: string | null;
  ask: (text: string) => void;
}

/**
 * One card's way to ask Claude for the next thing (#623). `about` names what
 * is chosen on the card. The note belongs to the choice it was sent for, so it
 * goes when another day, week or scope is chosen.
 */
export function useAskClaude(
  app: MessageApp | null | undefined,
  about: string,
): AskClaude {
  const [note, setNote] = useState<{ about: string; text: string } | null>(
    null,
  );
  // A second tap before the host answers must not send the message twice.
  const inFlight = useRef(false);
  const ask = useCallback(
    (text: string) => {
      if (!app || inFlight.current) return;
      inFlight.current = true;
      setNote(null);
      void sendToChat(app, text).then((outcome) => {
        inFlight.current = false;
        setNote({ about, text: ASK_NOTES[outcome] });
      });
    },
    [app, about],
  );
  return {
    available: canMessage(app),
    note: note?.about === about ? note.text : null,
    ask,
  };
}
