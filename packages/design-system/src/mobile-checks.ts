/**
 * Layout checks that run after every story in the `claudeIosCard` viewport
 * (`preview.tsx`), so a new mobile story is covered without naming them:
 *
 * - no axis tick label crosses the edge of its chart. A clipped "172" reads
 *   as "72", which is worse than no label (#621);
 * - no two axis labels of one chart run into each other;
 * - no control ends outside the card. A strip that scrolls sideways is
 *   measured by its own box;
 * - each control answers a tap over at least 44 px of height. This asks the
 *   browser which element is at each point, so an area that a neighbour
 *   covers, or that an `overflow` clips, does not count. Data marks in a
 *   chart are not controls here: each has a list or a button that does the same.
 */

/** Claude's design guidelines: tap targets of at least 44 pt. */
export const MIN_TAP_HEIGHT_PX = 44;

const CONTROLS =
  'button, input, select, summary, [role="button"], [role="radio"], [role="slider"]';
const TICKS = "text.recharts-cartesian-axis-tick-value";
/** Sub-pixel text layout, not a cut glyph. */
const TOLERANCE_PX = 0.75;
const SETTLE_TIMEOUT_MS = 3000;

const nameOf = (el: Element) =>
  `"${el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName}"`;

const isShown = (el: Element) => {
  const box = el.getBoundingClientRect();
  // What a closed `details` holds has a box and cannot be tapped.
  return box.width > 0 && box.height > 0 && el.checkVisibility();
};

function cutTicks(root: HTMLElement): string[] {
  return [...root.querySelectorAll(TICKS)].filter(isShown).flatMap((tick) => {
    const chart = tick.closest("svg")?.getBoundingClientRect();
    if (!chart) return [];
    const box = tick.getBoundingClientRect();
    const cut = Math.max(chart.left - box.left, box.right - chart.right);
    return cut > TOLERANCE_PX
      ? [`axis label ${nameOf(tick)} is cut by ${cut.toFixed(1)} px`]
      : [];
  });
}

/** A label's box is higher than its digits: this much of it is empty. */
const LABEL_AIR_PX = 3;

/** The axis labels that lie on another label of their chart. */
export function crowdedTicks(root: HTMLElement): string[] {
  return [...root.querySelectorAll("svg")].flatMap((chart) => {
    const labels = [...chart.querySelectorAll(TICKS)]
      .filter(isShown)
      .map((tick) => ({ tick, box: tick.getBoundingClientRect() }));
    return labels.flatMap(({ tick, box }, i) =>
      labels.slice(i + 1).flatMap(({ tick: other, box: b }) => {
        const x = Math.min(box.right, b.right) - Math.max(box.left, b.left);
        const y = Math.min(box.bottom, b.bottom) - Math.max(box.top, b.top);
        return x > TOLERANCE_PX && y > LABEL_AIR_PX
          ? [`axis labels ${nameOf(tick)} and ${nameOf(other)} overlap`]
          : [];
      }),
    );
  });
}

function scrollsSideways(el: Element, root: HTMLElement): boolean {
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true;
  }
  return false;
}

/** Tappable height through the control's middle, in px. */
function tapHeight(el: Element): number {
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const middle = box.top + box.height / 2;
  const hits = (y: number) => {
    const hit = document.elementFromPoint(x, y);
    // A label passes its tap on to its input.
    return (
      hit !== null &&
      (el.contains(hit) || (hit.closest("label")?.contains(el) ?? false))
    );
  };
  const reach = (step: 1 | -1) => {
    let d = 0;
    while (d < MIN_TAP_HEIGHT_PX && hits(middle + step * (d + 0.5))) d += 1;
    return d;
  };
  return reach(1) + reach(-1);
}

function badControls(root: HTMLElement): string[] {
  const width = document.documentElement.clientWidth;
  return [...root.querySelectorAll(CONTROLS)].filter(isShown).flatMap((el) => {
    const problems: string[] = [];
    const box = el.getBoundingClientRect();
    const past = Math.max(box.right - width, -box.left);
    // A fullscreen card scrolls itself, not the page.
    if (scrollsSideways(el, root) || el.closest("[data-fill]")) {
      el.scrollIntoView({ block: "center", inline: "center" });
    } else {
      // Vertical only: a sideways scroll also moves an `overflow: hidden`
      // card, which would bring a control into view that no user can reach.
      window.scrollBy(0, box.top + box.height / 2 - window.innerHeight / 2);
    }
    if (past > TOLERANCE_PX && !scrollsSideways(el, root)) {
      problems.push(`${nameOf(el)} ends ${past.toFixed(1)} px off the card`);
    }
    const height = tapHeight(el);
    // The probe steps in whole pixels, so allow one for the rounding.
    if (height < MIN_TAP_HEIGHT_PX - 1) {
      problems.push(`${nameOf(el)} has a tap area ${height} px high`);
    }
    return problems;
  });
}

const pendingCharts = (root: HTMLElement) =>
  [...root.querySelectorAll(".recharts-responsive-container")].some(
    (chart) => !chart.querySelector("svg"),
  );

/** Throws when the story breaks a rule above. Waits for charts to lay out. */
export async function checkMobileLayout(root: HTMLElement): Promise<void> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  for (;;) {
    const problems = pendingCharts(root)
      ? ["a chart did not mount"]
      : [...cutTicks(root), ...crowdedTicks(root), ...badControls(root)];
    if (problems.length === 0) break;
    if (Date.now() > deadline) {
      throw new Error(`Mobile layout:\n- ${problems.join("\n- ")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  window.scrollTo(0, 0);
  root.querySelector("[data-fill]")?.scrollTo(0, 0);
}

/**
 * A fullscreen card fits its window, and its chart has at least half of a tall
 * one (#625). A story whose card holds a list under the chart sets
 * `parameters.fillScrolls`: the card may then scroll, but the page may not.
 */
export function checkFill(root: HTMLElement, scrolls: boolean): void {
  const card = root.querySelector<HTMLElement>("[data-fill]");
  if (!card) throw new Error("Fullscreen layout: no card fills the window");
  const problems: string[] = [];
  const page = document.documentElement.scrollHeight - window.innerHeight;
  if (page > 1) problems.push(`the page is ${page} px too high`);
  const over = card.scrollHeight - card.clientHeight;
  if (over > 1 && !scrolls) problems.push(`the card overflows by ${over} px`);
  const chart = card.querySelector("[data-fill-chart]");
  const share = chart
    ? chart.getBoundingClientRect().height / window.innerHeight
    : 0;
  if (chart && card.dataset.fill === "tall" && share < 0.5) {
    problems.push(`the chart has ${Math.round(share * 100)}% of the height`);
  }
  if (problems.length > 0) {
    throw new Error(`Fullscreen layout:\n- ${problems.join("\n- ")}`);
  }
}
