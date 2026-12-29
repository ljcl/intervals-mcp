import { startStoryClock } from "@intervals-mcp/design-system/preview";
import {
  AppBridge,
  type McpUiDisplayMode,
  type McpUiHostContext,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

/** What the page needs to know about one shipped card. */
export interface ShippedCard {
  /** The tool that opens it, as the athlete's chat names it. */
  tool: string;
  /** What the example shows, where two cards share a tool. */
  example?: string;
  /** The package that holds its dist/app.html. */
  app: string;
  /** The server's `data-view` on the html element (`APP_RESOURCES`). */
  view?: string;
  args: Record<string, unknown>;
  /** The answer to each feed that the card calls. */
  feeds: Record<string, (args: Record<string, unknown>) => unknown>;
}

export interface FakeHostOptions {
  card: ShippedCard;
  html: string;
  width: number;
  dark: boolean;
  /** The host's style variables, or none for a host that sends no theme. */
  variables: Record<string, string>;
  /** Connect, then never send the tool input, so that the skeleton stays. */
  waiting: boolean;
  onHeight: (height: number) => void;
  onDisplayMode: (mode: McpUiDisplayMode) => void;
  /** A message that the card sent to the chat. */
  onMessage: (text: string) => void;
  /** The card failed, or called a tool that has no answer. */
  onProblem: (text: string) => void;
}

/** The marks of a loading placeholder (`Skeleton` in packages/ui). */
const SKELETON = '[aria-hidden="true"][data-variant]';

/** Whether the card in `frame` has drawn what it was sent. */
export function isSettled(frame: HTMLIFrameElement, waiting: boolean): boolean {
  const card = frame.contentDocument?.querySelector("[data-app-mode]");
  return card != null && (card.querySelector(SKELETON) !== null) === waiting;
}

/** The text of an error card, which has no skeleton either. */
export function errorCardText(frame: HTMLIFrameElement): string | undefined {
  return (
    frame.contentDocument
      ?.querySelector('[data-app-mode] [role="alert"] > :first-child')
      ?.textContent?.trim() || undefined
  );
}

const text = (value: string, isError = false) => ({
  content: [{ type: "text" as const, text: value }],
  isError,
});

/**
 * Runs a shipped card in `frame` as a host does: the SDK's own bridge over
 * postMessage, the theme, the tool input, and an answer for each feed. The
 * returned function disconnects it.
 */
export function openCard(
  frame: HTMLIFrameElement,
  { card, html, width, dark, variables, waiting, ...on }: FakeHostOptions,
): () => void {
  const hostContext = {
    theme: dark ? "dark" : "light",
    displayMode: "inline",
    availableDisplayModes: ["inline", "fullscreen"],
    containerDimensions: { maxWidth: width },
    platform: width < 500 ? "mobile" : "web",
    styles: { variables: variables as never },
  } satisfies McpUiHostContext;
  const bridge = new AppBridge(
    null,
    { name: "Storybook", version: "1.0.0" },
    { serverTools: {}, updateModelContext: {}, message: {} },
    { hostContext },
  );
  bridge.oncalltool = async ({ name, arguments: args = {} }) => {
    const feed = card.feeds[name];
    try {
      if (!feed) throw new Error("this page has no answer for it");
      return text(JSON.stringify(feed(args)));
    } catch (error) {
      const problem = `${name}: ${(error as Error).message}`;
      on.onProblem(problem);
      return text(problem, true);
    }
  };
  bridge.onmessage = async ({ content }) => {
    on.onMessage(content.map((c) => ("text" in c ? c.text : "")).join(" "));
    return {};
  };
  bridge.onrequestdisplaymode = async ({ mode }) => {
    on.onDisplayMode(mode);
    bridge.setHostContext({ ...hostContext, displayMode: mode });
    return { mode };
  };
  bridge.onsizechange = ({ height }) => {
    if (height) on.onHeight(height);
  };
  bridge.oninitialized = () => {
    if (waiting) return;
    void bridge.sendToolInput({ arguments: card.args });
    void bridge.sendToolResult(text("ok"));
  };

  // The frame has this page's origin, so a script before the card's own can
  // hand its window over: for the clock of the stories, and for what throws.
  const host = window as unknown as Record<string, unknown>;
  const hook = `card_${crypto.randomUUID().replaceAll("-", "")}`;
  host[hook] = (cardWindow: Window & typeof globalThis) => {
    startStoryClock(cardWindow);
    cardWindow.addEventListener("error", (event) =>
      on.onProblem(event.message),
    );
  };
  // The frame keeps its window when `srcdoc` loads, so the bridge can listen
  // before the card connects.
  const target = frame.contentWindow!;
  let closed = false;
  void bridge.connect(new PostMessageTransport(target, target)).then(() => {
    if (closed) return;
    frame.srcdoc = html
      .replace("<html", card.view ? `<html data-view="${card.view}"` : "<html")
      .replace("<head>", `<head><script>parent["${hook}"]?.(window)</script>`);
  });
  return () => {
    closed = true;
    delete host[hook];
    void bridge.close();
  };
}
