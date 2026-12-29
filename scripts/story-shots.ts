/**
 * Screenshot Storybook stories to PNGs, for looking at UI work without a
 * browser in the loop — a `bun run storybook` tab is not reachable from a
 * Claude Code cloud session, and the Vitest story tests only assert DOM and
 * accessibility, never pixels.
 *
 * This is a *look at it* tool, not a gate, also with `--compare` (see the "no
 * pixel-level visual-regression gate" note in docs/development.md): its job is
 * to put a rendered view in front of a human or an agent so the judgement
 * calls a DOM assertion cannot make — an axis that misleads, a clipped label,
 * a chart that says the wrong thing — get made.
 *
 *   bun run shots --list
 *   bun run shots route-map-routemap--activity-loop
 *   bun run shots --width 380 route-map-routemap--mobile-activity-loop
 *   bun run shots --dark --hover "svg.recharts-surface" chart--default
 *   bun run shots --compare main training-load-app--mobile
 *
 * It builds the static Storybook first, which Turborepo restores when nothing
 * changed. Pass --url http://localhost:6006 to shoot a running dev server
 * instead, which skips the build and picks up edits live.
 *
 * `--compare <ref>` builds the commit where this branch left <ref> in a
 * temporary worktree and writes one picture per story, before beside after.
 * Both sides are drawn by the same browser in the same minute, so there is no
 * baseline to keep.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser } from "playwright";
import {
  buildStorybook,
  fitHeight,
  type IndexEntry,
  launchBrowser,
  readStories,
  repoRoot,
  type Served,
  serveStorybook,
  steadyPicture,
  storyError,
  storyUrl,
  waitForStory,
} from "./storybook-browser";

export interface Options {
  storyIds: string[];
  width: number;
  height: number;
  outDir: string;
  /** Existing Storybook origin to shoot against; omitted = static build. */
  url?: string;
  /** Extra Storybook globals, e.g. "hostTheme:claude". */
  globals: string[];
  /** CSS selector to hover before the shot (chart tooltips, hover states). */
  hover?: string;
  /** Where in the hovered element to point, as {x,y} fractions of its box. */
  hoverAt: { x: number; y: number };
  /** Settle time after load, for chart mount + ResponsiveContainer resize. */
  waitMs: number;
  list: boolean;
  /** Git ref to draw the same stories at, for a before and after picture. */
  compare?: string;
}

export function parseArgs(argv: string[]): Options {
  const options: Options = {
    storyIds: [],
    width: 900,
    height: 800,
    outDir: path.join(repoRoot, "story-shots"),
    globals: [],
    hoverAt: { x: 0.5, y: 0.5 },
    waitMs: 1200,
    list: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      return value;
    };
    switch (arg) {
      case "--list":
        options.list = true;
        break;
      case "--width":
        options.width = Number(next());
        break;
      case "--height":
        options.height = Number(next());
        break;
      case "--out":
        options.outDir = path.resolve(repoRoot, next());
        break;
      case "--url":
        options.url = next().replace(/\/$/, "");
        break;
      case "--dark":
        options.globals.push("backgrounds.value:dark");
        break;
      case "--globals":
        options.globals.push(next());
        break;
      case "--hover":
        options.hover = next();
        break;
      case "--hover-at": {
        const [x, y] = next().split(",").map(Number);
        options.hoverAt = { x: x ?? 0.5, y: y ?? 0.5 };
        break;
      }
      case "--wait":
        options.waitMs = Number(next());
        break;
      case "--compare":
        options.compare = next();
        break;
      default:
        if (arg.startsWith("--")) throw new Error(`Unknown flag: ${arg}`);
        options.storyIds.push(arg);
    }
  }

  return options;
}

/**
 * The asked ids that no story has, each with the ids that look like it: the
 * same component, those with the asked name first, or else that name anywhere.
 */
export function unknownIds(
  asked: string[],
  known: string[],
): { id: string; near: string[] }[] {
  const all = new Set(known);
  return asked
    .filter((id) => !all.has(id))
    .map((id) => {
      const [component, name] = id.split("--");
      const sameComponent = known.filter((k) => k.startsWith(`${component}--`));
      const withName = (ids: string[]) =>
        ids.filter(
          (k) => name && name.length > 2 && k.split("--")[1]!.includes(name),
        );
      const near = [
        ...withName(sameComponent),
        ...(sameComponent.length ? sameComponent : withName(known)),
      ];
      return { id, near: [...new Set(near)].slice(0, 8) };
    });
}

/**
 * A picture of one story, the error that Storybook shows in its place, or
 * `absent` for a story that the ref of `--compare` does not have.
 */
export type Shot = { png: Buffer } | { error: string } | { absent: string };

async function shoot(
  browser: Browser,
  origin: string,
  storyId: string,
  options: Options,
): Promise<Shot> {
  const page = await browser.newPage({
    viewport: { width: options.width, height: options.height },
    reducedMotion: "reduce",
  });
  try {
    await page.goto(storyUrl(origin, storyId, { globals: options.globals }), {
      waitUntil: "networkidle",
    });
    const failed = await waitForStory(page);
    if (failed) return { error: failed };
    // Charts mount on a ResponsiveContainer resize tick, and MapLibre
    // needs its first frame, so a settle beat beats any single selector.
    await page.waitForTimeout(options.waitMs);
    const thrown = await storyError(page);
    if (thrown) return { error: thrown };

    // Before the hover, because a resize moves what is under it.
    await fitHeight(page);
    if (options.hover) {
      const box = await page.locator(options.hover).first().boundingBox();
      if (!box) return { error: `no element matched ${options.hover}` };
      await page.mouse.move(
        box.x + box.width * options.hoverAt.x,
        box.y + box.height * options.hoverAt.y,
      );
      await page.waitForTimeout(400);
    }
    return { png: await steadyPicture(page) };
  } finally {
    await page.close();
  }
}

/** Stories drawn at the same time. More makes each page slower to settle. */
const PAGES = 4;

function reportFailure(storyId: string, reason: string): void {
  console.error(`${storyId}: ${reason}`);
  process.exitCode = 1;
}

/** Do `each` for every story. One that throws does not stop the others. */
export async function shootAll(
  storyIds: string[],
  each: (storyId: string) => Promise<void>,
  onFailure = reportFailure,
): Promise<void> {
  const queue = [...storyIds];
  await Promise.all(
    Array.from({ length: PAGES }, async () => {
      for (let id = queue.shift(); id; id = queue.shift())
        try {
          await each(id);
        } catch (error) {
          onFailure(id, (error as Error).message.split("\n")[0]!);
        }
    }),
  );
}

const git = (...args: string[]) => {
  const run = spawnSync("git", args, { cwd: repoRoot, encoding: "utf-8" });
  if (run.status !== 0)
    throw new Error(`git ${args[0]} failed: ${run.stderr.trim()}`);
  return run.stdout.trim();
};

/**
 * Run `use` with a built checkout of `commit`, and remove the checkout after,
 * also when the user stops the run.
 */
async function withCheckout(
  commit: string,
  use: (root: string) => Promise<void>,
): Promise<void> {
  const parent = mkdtempSync(path.join(tmpdir(), "shots-before-"));
  const root = path.join(parent, "repo");
  const remove = () => {
    spawnSync("git", ["worktree", "remove", "--force", root], {
      cwd: repoRoot,
    });
    rmSync(parent, { recursive: true, force: true });
  };
  const stop = () => {
    remove();
    process.exit(130);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    git("worktree", "add", "--detach", root, commit);
    console.error(`Installing ${commit} in ${root}…`);
    const install = spawnSync(
      "bun",
      ["install", "--frozen-lockfile", "--ignore-scripts"],
      { cwd: root, encoding: "utf-8" },
    );
    if (install.status !== 0)
      throw new Error(`bun install failed: ${install.stderr}`);
    buildStorybook(root);
    await use(root);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    remove();
  }
}

const textOf = (shot: Exclude<Shot, { png: Buffer }>) =>
  "error" in shot ? shot.error : shot.absent;

/** Two shots side by side with their names, and how much of it changed. */
async function pairUp(
  browser: Browser,
  title: string,
  before: Shot,
  after: Shot,
  beforeName: string,
): Promise<{ png: Buffer; changed: number | null }> {
  const page = await browser.newPage({ viewport: { width: 800, height: 200 } });
  try {
    const sides = [
      { name: beforeName, shot: before },
      { name: "now", shot: after },
    ].map(({ name, shot }) => ({
      name,
      src:
        "png" in shot
          ? `data:image/png;base64,${shot.png.toString("base64")}`
          : null,
      error: "png" in shot ? null : textOf(shot),
    }));
    await page.setContent(`<style>
      body { margin: 0; padding: 16px; width: max-content;
        font: 14px system-ui, sans-serif; color: #141413; background: #e8e6dc; }
      h1 { margin: 0 0 12px; font-size: 16px; }
      main { display: flex; gap: 16px; align-items: start; }
      figure { margin: 0; } figcaption { margin-bottom: 4px; }
      img { display: block; } p { width: 320px; margin: 0; }
    </style><h1></h1><main></main>`);
    const changed = await page.evaluate(
      async ({ title, sides }) => {
        document.querySelector("h1")!.textContent = title;
        const images: HTMLImageElement[] = [];
        for (const { name, src, error } of sides) {
          const figure = document.createElement("figure");
          const caption = document.createElement("figcaption");
          caption.textContent = name;
          figure.append(caption);
          if (src) {
            const image = new Image();
            image.src = src;
            await image.decode();
            images.push(image);
            figure.append(image);
          } else {
            const text = document.createElement("p");
            text.textContent = error;
            figure.append(text);
          }
          document.querySelector("main")!.append(figure);
        }
        if (images.length < 2) return null;
        const width = Math.max(...images.map((i) => i.naturalWidth));
        const height = Math.max(...images.map((i) => i.naturalHeight));
        const [a, b] = images.map((image) => {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d")!;
          context.drawImage(image, 0, 0);
          return new Uint32Array(
            context.getImageData(0, 0, width, height).data.buffer,
          );
        });
        let different = 0;
        for (let i = 0; i < a!.length; i += 1)
          if (a![i] !== b![i]) different += 1;
        return different / a!.length;
      },
      { title, sides },
    );
    const size = await page.evaluate(() => ({
      width: document.body.scrollWidth,
      height: document.documentElement.scrollHeight,
    }));
    await page.setViewportSize(size);
    return { png: await page.screenshot(), changed };
  } finally {
    await page.close();
  }
}

/** Why a pair has no comparison, when a side of it did not render. */
export function pairFailure(before: Shot, after: Shot): string | null {
  const failed = [
    "error" in before && `failed before: ${before.error}`,
    "error" in after && `failed now: ${after.error}`,
  ].filter(Boolean);
  return failed.join("; ") || null;
}

/** One word for a pair, for the line in the terminal. */
export function describeChange(changed: number | null): string {
  if (changed === null) return "new, on this side only";
  if (changed === 0) return "same";
  return `${changed < 0.001 ? "<0.1" : (changed * 100).toFixed(1)}% changed`;
}

async function save(
  options: Options,
  name: string,
  png: Buffer,
): Promise<string> {
  const file = path.join(options.outDir, `${name}.png`);
  await Bun.write(file, png);
  return path.relative(process.cwd(), file);
}

async function writePictures(
  browser: Browser,
  origin: string,
  options: Options,
): Promise<void> {
  await shootAll(options.storyIds, async (id) => {
    const shot = await shoot(browser, origin, id, options);
    if ("png" in shot) console.log(await save(options, id, shot.png));
    else reportFailure(id, textOf(shot));
  });
}

async function writePairs(
  browser: Browser,
  origin: string,
  ref: string,
  options: Options,
): Promise<void> {
  const commit = git("merge-base", ref, "HEAD").slice(0, 10);
  await withCheckout(commit, async (root) => {
    const old = serveStorybook(root);
    try {
      const had = new Set((await readStories(old.origin)).map((s) => s.id));
      await shootAll(options.storyIds, async (id) => {
        const [before, after] = await Promise.all([
          had.has(id)
            ? shoot(browser, old.origin, id, options)
            : { absent: `This story is not in ${ref}.` },
          shoot(browser, origin, id, options),
        ]);
        const name = `${ref} (${commit})`;
        const pair = await pairUp(browser, id, before, after, name);
        const file = await save(options, `${id}.compare`, pair.png);
        const failure = pairFailure(before, after);
        console.log(`${file}  ${failure ?? describeChange(pair.changed)}`);
        if (failure) process.exitCode = 1;
      });
    } finally {
      old.stop();
    }
  });
}

function checkIds(asked: string[], stories: IndexEntry[]): void {
  const unknown = unknownIds(
    asked,
    stories.map((story) => story.id),
  );
  if (unknown.length === 0) return;
  const lines = unknown.map(
    ({ id, near }) =>
      `  ${id}${near.length ? `\n    did you mean ${near.join(", ")}?` : ""}`,
  );
  throw new Error(
    `No such story (--list shows the ids):\n${lines.join("\n")}\nNothing was written.`,
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options.list && options.storyIds.length === 0) {
    console.error(
      "Usage: bun run shots [--list] [--compare REF] [--width N] [--height N] [--dark] [--hover SELECTOR] [--url ORIGIN] <story-id>…",
    );
    process.exitCode = 1;
    return;
  }

  let served: Served;
  if (options.url) served = { origin: options.url, stop: () => {} };
  else {
    buildStorybook();
    served = serveStorybook();
  }

  try {
    const stories = await readStories(served.origin);
    if (options.list) {
      for (const { id, title, name } of stories)
        console.log(`${id}\t${title} › ${name}`);
      return;
    }
    checkIds(options.storyIds, stories);

    mkdirSync(options.outDir, { recursive: true });
    const browser = await launchBrowser();
    try {
      if (options.compare)
        await writePairs(browser, served.origin, options.compare, options);
      else await writePictures(browser, served.origin, options);
    } finally {
      await browser.close();
    }
  } finally {
    served.stop();
  }
}

if (import.meta.main) {
  await main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
