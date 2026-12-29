import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { type ReactNode, useState } from "react";
import { ViewToolRegistry, type ViewToolResult } from "./viewTools";

type HostApp = NonNullable<ReturnType<typeof useApp>["app"]>;

/** What the asking host was sent; each story clears it. */
export const asked: string[] = [];

/** A host that takes messages, or with `refuses`, one that turns them down. */
export const askingApp = (refuses = false) =>
  ({
    getHostCapabilities: () => ({ message: {} }),
    sendMessage: async (params: { content: Array<{ text: string }> }) => {
      asked.push(params.content[0]!.text);
      return refuses ? { isError: true } : {};
    },
  }) as unknown as HostApp;

/** A call a model-driven story makes: its button's test id, text and args. */
export interface ToolCall {
  id: string;
  label: string;
  args: Record<string, unknown>;
}

/**
 * The card driven the way a host drives it: a button per call of the view
 * tool `tool` through a real registry, the latest reply, and the context
 * summary the model is told. `host` answers the card's data fetches.
 */
export function ModelDriven({
  tool,
  calls,
  host,
  children,
}: {
  tool: string;
  calls: ToolCall[];
  host?: Pick<HostApp, "callServerTool"> | null;
  children: (app: HostApp, registry: ViewToolRegistry) => ReactNode;
}) {
  // Stable across renders: a registry rebuilt each render would have the
  // handler installed on an instance the buttons no longer hold.
  const [registry] = useState(() => new ViewToolRegistry());
  const [reply, setReply] = useState<ViewToolResult | null>(null);
  const [summary, setSummary] = useState("");
  const [app] = useState(
    () =>
      ({
        callServerTool: (...call: Parameters<HostApp["callServerTool"]>) =>
          host!.callServerTool(...call),
        getHostCapabilities: () => ({ updateModelContext: {} }),
        updateModelContext: async ({
          content,
        }: {
          content: Array<{ type: string; text?: string }>;
        }) => {
          setSummary(content.map((c) => c.text ?? "").join(""));
        },
      }) as unknown as HostApp,
  );
  return (
    <>
      {children(app, registry)}
      {calls.map(({ id, label, args }) => (
        <button
          key={id}
          type="button"
          data-testid={id}
          onClick={() => void registry.invoke(tool, args).then(setReply)}
        >
          {label}
        </button>
      ))}
      <p data-testid="tool-said" data-error={reply?.isError || undefined}>
        {reply?.text}
      </p>
      <p data-testid="context-summary">{summary}</p>
    </>
  );
}

/** What a model-driven story reads the page through. */
export function modelDrivenProbes(canvasElement: HTMLElement) {
  const find = <T extends HTMLElement>(testId: string) =>
    canvasElement.querySelector<T>(`[data-testid='${testId}']`);
  return {
    said: () => find("tool-said")?.textContent,
    summary: () => find("context-summary")?.textContent,
    isError: () => find("tool-said")?.hasAttribute("data-error"),
    button: (testId: string) => find<HTMLButtonElement>(testId)!,
  };
}
