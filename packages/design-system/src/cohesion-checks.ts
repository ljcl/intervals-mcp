/**
 * What makes eleven views one set of cards, measured after every story that
 * shows a card (`preview.tsx`):
 *
 * - the card is a `CardStack` with a `CardHeader`, also when it shows only an
 *   error. A story of one part of a card says so in `parameters.cardPart`;
 * - every part starts at the card's one left edge;
 * - text has a size from the scale: 12, 14, 16 or 20 px, and 11 px in a plot;
 * - no ISO date, no year of two digits, no pace as 5'16", no number joined to
 *   its unit. Minutes and hours are joined ("1h 07m"), and so "12m" passes: it
 *   can be a time. From 60 up, and with a decimal, it cannot. "/100m" is the
 *   unit of a swim's pace, written as the text tools write it;
 * - an inline phone card is not taller than one screen of the chat. A card
 *   that must be says why in `parameters.tallCard`.
 *
 * The rules are the ones of "Card anatomy" in docs/mcp-apps.md.
 */

import { textProblems } from "./card-text-rules";

/** About what Claude iOS shows of a card before it clips or scrolls. */
export const MAX_PHONE_CARD_PX = 720;

const TEXT_SIZES_PX = [12, 14, 16, 20];
const PLOT_TEXT_PX = 11;
const EDGE_TOLERANCE_PX = 1;

/** The parts of the stack, through a wrapper that has no box of its own. */
function partsOf(el: Element): Element[] {
  return [...el.children].flatMap((child) =>
    getComputedStyle(child).display === "contents" ? partsOf(child) : [child],
  );
}

function edgeProblems(stack: Element): string[] {
  const left = stack.getBoundingClientRect().left;
  return partsOf(stack).flatMap((part) => {
    const box = part.getBoundingClientRect();
    const off = box.left - left;
    if (box.width === 0 || Math.abs(off) <= EDGE_TOLERANCE_PX) return [];
    const name = part.textContent?.trim().slice(0, 24);
    return [`"${name}" starts ${off.toFixed(1)} px off the left edge`];
  });
}

function visibleText(stack: Element): { text: string; parent: Element }[] {
  const walker = document.createTreeWalker(stack, NodeFilter.SHOW_TEXT);
  const found: { text: string; parent: Element }[] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim();
    const parent = walker.currentNode.parentElement;
    // MapLibre draws its own controls and credit.
    if (
      !text ||
      !parent ||
      parent.closest('[class*="maplibregl-"], title, desc')
    )
      continue;
    // Hidden text is 1 px: it is for a screen reader and has no size.
    const box = parent.getBoundingClientRect();
    if (box.width > 1 && box.height > 1) found.push({ text, parent });
  }
  return found;
}

/** A placeholder has no title yet: the card waits for its data. */
const isWaiting = (card: Element) =>
  card.querySelector(':scope > [role="status"]') !== null;

/**
 * Throws when a card breaks a rule above. `tall` is the declared reason, and
 * `part` is true for a story that shows one part and not a whole card.
 */
export function checkCohesion(
  root: HTMLElement,
  { phone, tall, part }: { phone: boolean; tall?: string; part?: boolean },
): void {
  const problems = new Set<string>();
  if (!part)
    for (const card of root.querySelectorAll("[data-app-mode]"))
      if (!card.querySelector("[data-card-stack] h2") && !isWaiting(card))
        problems.add("the card is not a CardStack with a CardHeader");
  for (const stack of root.querySelectorAll("[data-card-stack]")) {
    const card = stack.closest<HTMLElement>("[data-app-mode]");
    const wide = card?.dataset.fill === "wide";
    // In a low, wide card the parts share rows.
    if (!wide) for (const p of edgeProblems(stack)) problems.add(p);
    for (const { text, parent } of visibleText(stack)) {
      const size = Number.parseFloat(getComputedStyle(parent).fontSize);
      const inPlot = parent.closest("svg") !== null;
      if (!TEXT_SIZES_PX.includes(size) && !(inPlot && size === PLOT_TEXT_PX))
        problems.add(`"${text.slice(0, 24)}" is ${size} px`);
      // A value and its unit can be two nodes, so read the parent as a whole.
      for (const p of textProblems(parent.textContent ?? "")) problems.add(p);
    }
    const height = card?.getBoundingClientRect().height ?? 0;
    if (phone && !card?.dataset.fill && !tall && height > MAX_PHONE_CARD_PX)
      problems.add(
        `the card is ${Math.round(height)} px high on a phone, over ${MAX_PHONE_CARD_PX}`,
      );
  }
  if (problems.size > 0)
    throw new Error(`Card cohesion:\n- ${[...problems].join("\n- ")}`);
}
