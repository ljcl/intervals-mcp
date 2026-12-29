import { HOST_THEMES } from "@intervals-mcp/design-system/host-themes";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { expect, waitFor } from "storybook/test";
import { AllCards } from "./AllCards";
import { SHIPPED_CARDS } from "./shippedCards";

/** Below Vitest's 15 s for one test, so that the message names the card. */
const SETTLE_MS = 12_000;

/**
 * Every card reaches its content, none throws, and none calls a tool with no
 * answer. A card that is not built passes here and says so on the page: a run
 * of one story file must not need a build.
 */
async function everyCardDraws({ canvasElement }: { canvasElement: Element }) {
  const all = (selector: string) => [
    ...canvasElement.querySelectorAll<HTMLElement>(selector),
  ];
  await expect(all("[data-card]")).toHaveLength(SHIPPED_CARDS.length);
  await waitFor(
    () =>
      expect({
        stillLoading: all('[data-card-state="loading"]').map(
          (card) => card.dataset.card,
        ),
        problems: all("[data-card-problem]").map((p) => p.textContent),
      }).toEqual({ stillLoading: [], problems: [] }),
    // As it is: `waitFor` would add the whole page to the message.
    { timeout: SETTLE_MS, onTimeout: (error) => error },
  );
}

/** The bridge logs every message, which buries the reason of a failed test. */
function muteBridgeLog() {
  const { debug } = console;
  console.debug = (...args: unknown[]) => {
    if (!/^(Parsed|Sending|Ignoring) /.test(String(args[0]))) debug(...args);
  };
  return () => {
    console.debug = debug;
  };
}

const meta = preview.meta({
  title: "Cards/All",
  component: AllCards,
  parameters: { layout: "fullscreen" },
  argTypes: {
    dark: { table: { disable: true } },
    variables: { table: { disable: true } },
  },
  render: (args, { globals }) => {
    const dark = globals.backgrounds?.value === "dark";
    const theme = HOST_THEMES[String(globals.hostTheme)];
    return (
      <AllCards
        {...args}
        dark={dark}
        variables={theme?.[dark ? "dark" : "light"]}
      />
    );
  },
  beforeEach: muteBridgeLog,
  play: everyCardDraws,
});

/** Claude on a phone, light. */
export const Phone = meta.story({ args: { width: 360 } });

/** Claude on a phone, dark. */
export const PhoneDark = meta.story({
  args: { width: 360 },
  globals: darkGlobals,
  tags: ["!autodocs"],
});

/** Claude on the web. */
export const Desktop = meta.story({
  args: { width: 760 },
  tags: ["!autodocs"],
});

/** What each card shows before the tool input arrives. */
export const Waiting = meta.story({
  args: { width: 360, waiting: true },
  tags: ["!autodocs"],
});
