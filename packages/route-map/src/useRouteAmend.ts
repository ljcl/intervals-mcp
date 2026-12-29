import { type MessageApp, sendToChat } from "@intervals-mcp/ui";
import { useRef, useState } from "react";
import {
  type AmendOperation,
  type AmendRequest,
  type AmendToolResult,
  describeOperation,
  fallbackMessage,
  readAmendResult,
} from "./routeEdit";
import { type RouteMapRoute } from "./types";

/**
 * The part of the ext-apps `App` a route edit uses. Structural, so the real
 * App and a test double both fit.
 */
export interface RouteEditApp extends MessageApp {
  callServerTool(params: {
    name: string;
    arguments: Record<string, unknown>;
  }): Promise<AmendToolResult>;
}

/** What the edit controls show above them after a call. */
export interface EditNotice {
  tone: "info" | "success" | "warning" | "error";
  text: string;
}

export interface RouteAmend {
  /** True while a change is with the server (or the chat). */
  busy: boolean;
  notice: EditNotice | null;
  amend: (op: AmendOperation) => void;
}

/**
 * Sends one map edit to amend-route, from the shown version (which must be
 * the latest), and says what happened. A new version goes to `onApplied`,
 * which loads it. A client that may not run writes (the server refuses a
 * 2025-revision client), or a call that fails in transport, sends the same
 * operations to the chat as a user message when the host takes messages.
 * In that case the note says the chat will make the change, never that it
 * is made; amend-route refuses a second copy, because its base version is
 * then no longer the latest.
 */
export function useRouteAmend(
  app: RouteEditApp | undefined,
  route: RouteMapRoute | undefined,
  onApplied: (version: number, summary: string) => void,
): RouteAmend {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<EditNotice | null>(null);
  // A second tap before the first state update lands must not send twice.
  const inFlight = useRef(false);
  const onAppliedRef = useRef(onApplied);
  onAppliedRef.current = onApplied;

  const askChat = async (
    host: RouteEditApp,
    request: AmendRequest,
    op: AmendOperation,
  ): Promise<EditNotice> => {
    const cannot = "This card cannot save the change here.";
    const outcome = await sendToChat(host, fallbackMessage(request));
    if (outcome === "sent") {
      return {
        tone: "info",
        text: `${cannot} It went to the chat. This map stays on version ${request.base_version}: open the route again after the chat has made the change.`,
      };
    }
    const failed =
      outcome === "unsupported" ? "" : " The message to the chat failed too.";
    return {
      tone: "error",
      text: `${cannot}${failed} Ask in the chat: ${describeOperation(op)}.`,
    };
  };

  const run = async (op: AmendOperation) => {
    if (!app || !route) return;
    const request: AmendRequest = {
      route_id: route.route_id,
      base_version: route.version,
      operations: [op],
    };
    let result: AmendToolResult | null;
    try {
      result = await app.callServerTool({
        name: "amend-route",
        arguments: { ...request },
      });
    } catch {
      result = null;
    }
    const outcome = result
      ? readAmendResult(result, route.route_id)
      : ({ kind: "legacy_refused", text: "" } as const);
    switch (outcome.kind) {
      case "applied":
        setNotice({
          tone: "success",
          text: [outcome.summary, ...outcome.warnings].join(" "),
        });
        onAppliedRef.current(outcome.version, outcome.summary);
        return;
      case "not_applied":
        setNotice({ tone: "warning", text: outcome.warnings.join(" ") });
        return;
      case "error":
        setNotice({ tone: "error", text: outcome.text });
        return;
      case "legacy_refused":
        setNotice(await askChat(app, request, op));
        return;
    }
  };

  const amend = (op: AmendOperation) => {
    if (inFlight.current || !app || !route?.editable) return;
    inFlight.current = true;
    setBusy(true);
    setNotice({ tone: "info", text: "Sending the change…" });
    void run(op).finally(() => {
      inFlight.current = false;
      setBusy(false);
    });
  };

  return { busy, notice, amend };
}
