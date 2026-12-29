export interface Token {
  name: string;
  light: string;
  /** Its value in the dark theme, when that is another one. */
  dark?: string;
}

export interface TokenGroup {
  /** The first sentence of the comment above the tokens in tokens.css. */
  title: string;
  note: string;
  tokens: Token[];
}

const squash = (text: string) => text.replace(/\s*\n\s*\*?\s*/g, " ").trim();

/** The declarations and comments of the first rule after `selector`. */
function ruleBody(css: string, selector: string): string {
  const start = css.indexOf("{", css.indexOf(selector)) + 1;
  return css.slice(start, css.indexOf("\n}", start));
}

/**
 * The tokens of tokens.css in its own groups, so that these pages show each
 * new token, its values and its meaning with no second list to keep.
 */
export function readTokens(css: string): TokenGroup[] {
  const dark = new Map(
    [
      ...ruleBody(css, '[data-theme="dark"]').matchAll(
        /(--[\w-]+):\s*([^;]+);/g,
      ),
    ].map(([, name, value]) => [name, squash(value!)]),
  );
  const groups: TokenGroup[] = [];
  const parts = ruleBody(css, ":root").matchAll(
    /\/\*([\s\S]*?)\*\/|(--[\w-]+):\s*([^;]+);/g,
  );
  for (const [, comment, name, value] of parts) {
    if (comment !== undefined) {
      const [title = "", ...rest] = squash(comment).split(/(?<=\.)\s/);
      groups.push({
        title: title.replace(/\.$/, ""),
        note: rest.join(" "),
        tokens: [],
      });
    } else if (name && value) {
      groups
        .at(-1)
        ?.tokens.push({ name, light: squash(value), dark: dark.get(name) });
    }
  }
  return groups.filter((group) => group.tokens.length > 0);
}

export const isColor = (value: string) => /^(#|rgba?\()/.test(value);
