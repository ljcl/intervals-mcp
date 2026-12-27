/**
 * Fails when a Storybook component has no Docs page.
 *
 * The Docs pages depend on one `tags: ["autodocs"]` literal in
 * `apps/storybook/.storybook/preview.tsx`. When Storybook stops reading it
 * (Storybook 11 did, for the form used until then), the build and the story
 * tests stay green and every Docs page is gone. `storybook index` lists the
 * pages in about 2 s, with no build.
 *
 * There is no list of exceptions. A component that opted out looks the same in
 * the index as one whose tag was lost, so only single stories opt out.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface StoryIndex {
  entries: Record<string, { type: string; title: string }>;
}

const storybookDir = fileURLToPath(
  new URL("../apps/storybook", import.meta.url),
);

function titles(index: StoryIndex, type: string): Set<string> {
  return new Set(
    Object.values(index.entries)
      .filter((entry) => entry.type === type)
      .map((entry) => entry.title),
  );
}

/** The components (story titles) in `index`, and those with no Docs page. */
export function storyDocs(index: StoryIndex): {
  components: number;
  missing: string[];
} {
  const components = titles(index, "story");
  const documented = titles(index, "docs");
  return {
    components: components.size,
    missing: [...components].filter((title) => !documented.has(title)).sort(),
  };
}

function readStoryIndex(): StoryIndex {
  const dir = mkdtempSync(path.join(tmpdir(), "story-index-"));
  try {
    const file = path.join(dir, "index.json");
    const run = spawnSync(
      path.join(storybookDir, "node_modules/.bin/storybook"),
      ["index", "--output-file", file, "--quiet", "--disable-telemetry"],
      { cwd: storybookDir, encoding: "utf-8" },
    );
    if (run.status !== 0) {
      throw new Error(
        `storybook index failed: ${run.error ?? `${run.stdout}${run.stderr}`}`,
      );
    }
    return JSON.parse(readFileSync(file, "utf-8")) as StoryIndex;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(): number {
  const { components, missing } = storyDocs(readStoryIndex());
  if (components === 0) {
    console.error(
      "The Storybook index has no stories, so nothing was checked.",
    );
    return 1;
  }
  if (missing.length > 0) {
    console.error(
      `${missing.length} of ${components} Storybook components have no Docs page:`,
    );
    for (const title of missing) console.error(`  ${title}`);
    console.error(
      'Check the "autodocs" tag in apps/storybook/.storybook/preview.tsx, and ' +
        'any "!autodocs" on a component (docs/development.md#autodocs).',
    );
    return 1;
  }
  console.log(`All ${components} Storybook components have a Docs page.`);
  return 0;
}

if (import.meta.main) process.exit(main());
