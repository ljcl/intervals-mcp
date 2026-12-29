/**
 * What the scripts that photograph Storybook share: the static build, its
 * story index, and a picture taken when the page has stopped moving.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, errors, type Page } from "playwright";
import { resolveChromiumExecutablePath } from "./playwright-chromium";

export const repoRoot = path.dirname(
  path.dirname(fileURLToPath(import.meta.url)),
);

/** One entry of Storybook's index.json. */
export interface IndexEntry {
  id: string;
  title: string;
  name: string;
  type: string;
}

/**
 * Build the static Storybook of the checkout at `root`, the app pages first.
 * Turborepo restores it when no source changed, so a second call is fast.
 */
export function buildStorybook(root = repoRoot): void {
  console.error("Building Storybook…");
  const result = spawnSync("bun", ["run", "build-storybook"], {
    cwd: root,
    encoding: "utf-8",
  });
  if (result.status !== 0) {
    console.error(result.stdout, result.stderr);
    throw new Error(`The Storybook build failed in ${root}`);
  }
}

export interface Served {
  origin: string;
  stop: () => void;
}

/** Serve a checkout's static build: Storybook does not load over file://. */
export function serveStorybook(root = repoRoot): Served {
  const dir = path.join(root, "apps/storybook/storybook-static");
  if (!existsSync(path.join(dir, "index.html")))
    throw new Error(`No Storybook build at ${dir}`);
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const file = Bun.file(
        path.join(dir, pathname === "/" ? "index.html" : pathname),
      );
      return (await file.exists())
        ? new Response(file)
        : new Response("Not found", { status: 404 });
    },
  });
  return {
    origin: `http://localhost:${server.port}`,
    stop: () => void server.stop(true),
  };
}

export async function readStories(origin: string): Promise<IndexEntry[]> {
  const response = await fetch(`${origin}/index.json`);
  if (!response.ok) throw new Error(`No story index at ${origin}/index.json`);
  const { entries } = (await response.json()) as {
    entries: Record<string, IndexEntry>;
  };
  return Object.values(entries).filter((entry) => entry.type === "story");
}

/** The page of one story, with no Storybook around it. */
export function storyUrl(
  origin: string,
  id: string,
  { globals = [], args = [] }: { globals?: string[]; args?: string[] } = {},
): string {
  const query = new URLSearchParams({ id, viewMode: "story" });
  if (globals.length) query.set("globals", globals.join(";"));
  if (args.length) query.set("args", args.join(";"));
  return `${origin}/iframe.html?${query}`;
}

export function launchBrowser(): Promise<Browser> {
  return chromium.launch({ executablePath: resolveChromiumExecutablePath() });
}

/** What Storybook shows: null while it still loads the story. Runs in the page. */
export function shownState(
  page: Pick<Document, "body" | "querySelector"> = document,
): "story" | "error" | null {
  const shows = (state: string) =>
    page.body.classList.contains(`sb-show-${state}`);
  if (shows("errordisplay")) return "error";
  const filled = page.querySelector("#storybook-root")?.hasChildNodes();
  return shows("main") && filled ? "story" : null;
}

/**
 * Wait until Storybook shows the story. Before that the page is a spinner, and
 * with its animation frozen that looks like a page that has stopped. Returns
 * what went wrong, or null.
 */
export async function waitForStory(
  page: Page,
  timeout = 60_000,
): Promise<string | null> {
  try {
    await page.waitForFunction(shownState, undefined, { timeout });
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    return `Storybook did not show the story in ${timeout / 1000} s`;
  }
  return storyError(page);
}

/** The first line of the error that Storybook shows in the story's place. */
export async function storyError(page: Page): Promise<string | null> {
  if (!(await page.$("body.sb-show-errordisplay"))) return null;
  return (await page.innerText("#error-message")).split("\n")[0]!;
}

/**
 * Give the page the height of its content. `fullPage: true` shrinks the
 * viewport to 1x1 for a moment instead: MapLibre then resizes to its 400x300
 * fallback, and the picture can catch the map at that size.
 */
export async function fitHeight(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  const content = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  if (content > height) await page.setViewportSize({ width, height: content });
}

/** A picture of a page that has stopped: two in a row are the same. */
export async function steadyPicture(page: Page): Promise<Buffer> {
  const take = () => page.screenshot({ animations: "disabled" });
  let last = await take();
  for (let tries = 0; tries < 10; tries += 1) {
    await page.waitForTimeout(250);
    const next = await take();
    if (next.equals(last)) return next;
    last = next;
  }
  return last;
}
