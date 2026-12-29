import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeTheme } from "./host-themes";

const packagesDir = fileURLToPath(new URL("../../", import.meta.url));
const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function declared(selector: string): Map<string, string> {
  const start = css.indexOf(selector);
  const body = css.slice(start, css.indexOf("\n}", start));
  return new Map(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [
      m[1]!,
      m[2]!.replace(/\s+/g, " ").trim(),
    ]),
  );
}

const light = declared(":root {");
const dark = declared('[data-theme="dark"] {');

describe("tokens.css and Claude's published values", () => {
  // Claude serves its font to its own cards only.
  const names = Object.keys(claudeTheme.light).filter(
    (n) => n !== "--font-sans",
  );

  it.each(names)("%s falls back to Claude's light value", (name) => {
    expect(light.get(name)).toBe(claudeTheme.light[name]);
  });

  it.each(names)("%s falls back to Claude's dark value", (name) => {
    expect(dark.get(name) ?? light.get(name)).toBe(claudeTheme.dark[name]);
  });

  it("has no host color that the preset leaves out", () => {
    const colors = [...light.keys()].filter((n) => n.startsWith("--color-"));
    expect(colors.filter((n) => !(n in claudeTheme.light))).toEqual([]);
  });
});

/**
 * A literal that the token scale already has. A hard-coded hairline is twice
 * as thick as the host's, and a literal font size ends the three-size scale.
 */
describe("module CSS", () => {
  const files = globSync("*/src/**/*.module.css", { cwd: packagesDir });

  it("is found", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it("takes borders and font sizes from tokens", () => {
    const literals = files.flatMap((file) =>
      readFileSync(path.join(packagesDir, file), "utf8")
        .split("\n")
        .flatMap((line, i) =>
          /\b1px solid\b|font-size:\s*[\d.]+px/.test(line)
            ? [`${file}:${i + 1} ${line.trim()}`]
            : [],
        ),
    );
    expect(literals).toEqual([]);
  });
});
