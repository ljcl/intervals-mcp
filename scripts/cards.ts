/**
 * `bun run cards`: every shipped card on one picture, to look at the cards
 * together or to send to somebody. It photographs the "Cards / All" page of
 * Storybook, which runs the built dist/app.html of each package.
 *
 *   bun run cards                 phone, phone-dark, desktop and waiting
 *   bun run cards --dark          the same sheets, all dark
 *   bun run cards --width 320     one sheet with cards of that width
 *   bun run cards --out DIR       another folder than story-shots/cards
 *   bun run cards --url ORIGIN    a running Storybook, with no build
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  buildStorybook,
  fitHeight,
  launchBrowser,
  repoRoot,
  serveStorybook,
  steadyPicture,
  storyUrl,
} from "./storybook-browser";

export interface Sheet {
  name: string;
  story: string;
  dark: boolean;
  cardWidth: number;
  columns: number;
}

export interface CardsOptions {
  outDir: string;
  url?: string;
  sheets: Sheet[];
}

const PHONE = 360;
const DESKTOP = 760;

const sheet = (name: string, cardWidth: number, dark = false): Sheet => ({
  name: dark ? `${name}-dark` : name,
  story: name === "waiting" ? "cards-all--waiting" : "cards-all--phone",
  dark,
  cardWidth,
  columns: cardWidth > 500 ? 3 : 6,
});

export function parseCardsArgs(argv: string[]): CardsOptions {
  let outDir = path.join(repoRoot, "story-shots/cards");
  let url: string | undefined;
  let dark = false;
  let width: number | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === "--dark") {
      dark = true;
      continue;
    }
    const value = argv[i + 1];
    if (!["--out", "--url", "--width"].includes(flag))
      throw new Error(`Unknown argument: ${flag}`);
    if (value === undefined) throw new Error(`${flag} needs a value`);
    i += 1;
    if (flag === "--out") outDir = path.resolve(repoRoot, value);
    if (flag === "--url") url = value.replace(/\/$/, "");
    if (flag === "--width") {
      width = Number(value);
      if (!(width >= 200 && width <= 2000))
        throw new Error("--width is the width of one card, 200 to 2000 px");
    }
  }
  const sheets =
    width !== undefined
      ? [sheet(`cards-${width}`, width, dark)]
      : [
          sheet("phone", PHONE, dark),
          ...(dark ? [] : [sheet("phone", PHONE, true)]),
          sheet("desktop", DESKTOP, dark),
          sheet("waiting", PHONE, dark),
        ];
  return { outDir, url, sheets };
}

/** The space round each card on the page (`--space-4`). */
const GAP = 16;

async function main(): Promise<void> {
  const { outDir, url, sheets } = parseCardsArgs(process.argv.slice(2));
  if (!url) buildStorybook();
  const served = url ? { origin: url, stop: () => {} } : serveStorybook();
  mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();
  try {
    for (const { name, story, dark, cardWidth, columns } of sheets) {
      const page = await browser.newPage({
        viewport: { width: columns * (cardWidth + GAP) + GAP, height: 400 },
        reducedMotion: "reduce",
      });
      await page.goto(
        storyUrl(served.origin, story, {
          args: [`width:${cardWidth}`],
          globals: dark ? ["backgrounds.value:dark"] : [],
        }),
      );
      await page.waitForSelector("[data-card]");
      await page.waitForFunction(
        () => !document.querySelector('[data-card-state="loading"]'),
        undefined,
        { timeout: 60_000 },
      );
      const wrong = await page.$$eval(
        '[data-card-problem], [data-card-state="missing"]',
        (found) => found.map((el) => el.textContent ?? ""),
      );
      for (const problem of wrong) {
        console.error(`  ${name}: ${problem}`);
        process.exitCode = 1;
      }
      await page.waitForLoadState("networkidle").catch(() => {});
      await fitHeight(page);
      const file = path.join(outDir, `${name}.png`);
      await Bun.write(file, await steadyPicture(page));
      await page.close();
      console.log(path.relative(process.cwd(), file));
    }
  } finally {
    await browser.close();
    served.stop();
  }
}

if (import.meta.main) await main();
