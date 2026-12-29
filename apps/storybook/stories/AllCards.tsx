import { type CSSProperties, useEffect, useRef, useState } from "react";
import styles from "./AllCards.module.css";
import {
  errorCardText,
  isSettled,
  openCard,
  type ShippedCard,
} from "./fakeHost";
import { SHIPPED_CARDS } from "./shippedCards";

/**
 * The built pages. A glob, so that a package that is not built is an absent
 * key and not a failed import.
 */
const BUILT_PAGES = import.meta.glob<string>(
  "../../../packages/*/dist/app.html",
  { query: "?raw", import: "default" },
);

interface CardFrameProps {
  card: ShippedCard;
  width: number;
  dark: boolean;
  variables: Record<string, string>;
  waiting: boolean;
}

/** `loading` until the card has drawn, `missing` when its page is not built. */
type CardState = "loading" | "ready" | "missing";

function CardFrame({ card, width, dark, variables, waiting }: CardFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<CardState>("loading");
  const [problems, setProblems] = useState<string[]>([]);
  const [sent, setSent] = useState("");
  const [height, setHeight] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const page = BUILT_PAGES[`../../../packages/${card.app}/dist/app.html`];

  useEffect(() => {
    if (!page) {
      setState("missing");
      return;
    }
    const element = frame.current!;
    const addProblem = (text: string) => setProblems((all) => [...all, text]);
    let close: (() => void) | undefined;
    let stopped = false;
    void page().then((html) => {
      if (stopped) return;
      close = openCard(element, {
        card,
        html,
        width,
        dark,
        variables,
        waiting,
        onHeight: setHeight,
        onDisplayMode: (mode) => setFullscreen(mode === "fullscreen"),
        onMessage: setSent,
        onProblem: addProblem,
      });
    });
    const poll = setInterval(() => {
      if (!isSettled(element, waiting)) return;
      clearInterval(poll);
      const error = errorCardText(element);
      if (error) addProblem(error);
      setState("ready");
    }, 100);
    return () => {
      stopped = true;
      clearInterval(poll);
      close?.();
    };
  }, [page, card, width, dark, variables, waiting]);

  const name = card.example ? `${card.tool}, ${card.example}` : card.tool;
  return (
    <figure className={styles.card} data-card={name} data-card-state={state}>
      <figcaption className={styles.name}>{name}</figcaption>
      {state === "missing" ? (
        <p className={styles.missing}>
          This card is not built. Run <code>bun run build</code>, then open this
          page again.
        </p>
      ) : (
        <iframe
          ref={frame}
          title={name}
          className={styles.frame}
          data-fullscreen={fullscreen || undefined}
          style={{ "--card-height": `${height}px` } as CSSProperties}
        />
      )}
      {sent && <p className={styles.sent}>Sent to Claude: {sent}</p>}
      {problems.map((problem) => (
        <p key={problem} className={styles.problem} data-card-problem>
          {problem}
        </p>
      ))}
    </figure>
  );
}

export interface AllCardsProps {
  /** The width that the chat gives a card, in px. Under 500 it is a phone. */
  width: number;
  /** Connect and send no input, so that every card shows its placeholder. */
  waiting?: boolean;
  dark?: boolean;
  /** The host's style variables. */
  variables?: Record<string, string>;
}

const NO_VARIABLES: Record<string, string> = {};

/**
 * Every card that ships, on one page. Each is the package's built
 * `dist/app.html` in an iframe, with a host that speaks the real protocol and
 * answers with invented data. Look here for what differs between the cards:
 * the header, the first line, the left edge, the order of the parts, a color.
 *
 * The cards work: change a view, open one in fullscreen, ask Claude. What a
 * card sends to the chat is printed below it. The Host Theme and Backgrounds
 * tools in the toolbar apply to the cards too.
 */
export function AllCards({
  width,
  waiting = false,
  dark = false,
  variables = NO_VARIABLES,
}: AllCardsProps) {
  return (
    <div
      className={styles.page}
      style={{ "--card-width": `${width}px` } as CSSProperties}
    >
      {SHIPPED_CARDS.map((card) => (
        <CardFrame
          key={`${card.tool} ${card.example}`}
          card={card}
          width={width}
          dark={dark}
          variables={variables}
          waiting={waiting}
        />
      ))}
    </div>
  );
}
