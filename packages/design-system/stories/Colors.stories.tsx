import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import tokensCss from "../src/tokens.css?raw";
import { Chip } from "./Chip";
import { isColor, readTokens } from "./readTokens";
import styles from "./reference.module.css";

const COLOR_GROUPS = readTokens(tokensCss)
  .map((group) => ({
    ...group,
    tokens: group.tokens.filter((token) => isColor(token.light)),
  }))
  .filter((group) => group.tokens.length > 0);

/**
 * Every color of a card, with its meaning. One hue has one meaning: before you
 * use a chart color for something new, find its role here or in "Colours" in
 * docs/mcp-apps.md.
 */
function ColorGrid() {
  return (
    <div className={styles.page}>
      {COLOR_GROUPS.map(({ title, note, tokens }) => (
        <section key={title} className={styles.group}>
          <h3 className={styles.heading}>{title}</h3>
          {note && <p className={styles.note}>{note}</p>}
          <div className={styles.swatches}>
            {tokens.map(({ name }) => (
              <div key={name} className={styles.swatch}>
                <Chip color={`var(${name})`} />
                <code>{name}</code>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const meta = preview.meta({
  title: "Design System/Colors",
  component: ColorGrid,
});

export const Default = meta.story({});

export const Dark = meta.story({ globals: darkGlobals });
