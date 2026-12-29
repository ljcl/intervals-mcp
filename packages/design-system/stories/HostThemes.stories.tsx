import { claudeTheme } from "@intervals-mcp/design-system/host-themes";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { Chip } from "./Chip";
import { isColor } from "./readTokens";
import styles from "./reference.module.css";

const HOST_COLORS = Object.entries(claudeTheme.light)
  .filter(([, value]) => isColor(value))
  .map(([name]) => name);

/**
 * The style variables that a host sends to a card. Stories use the values that
 * Claude publishes, unless you choose another host with the Host Theme tool in
 * the toolbar. A variable that a host does not send keeps the fallback of
 * `tokens.css`.
 */
function HostThemesDemo() {
  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <h3 className={styles.heading}>Sample card</h3>
        <p>Its border, corners, shadow, font and colors come from the host.</p>
      </div>
      <div className={styles.swatches}>
        {HOST_COLORS.map((name) => (
          <div key={name} className={styles.swatch}>
            <Chip color={`var(${name})`} />
            <code>{name}</code>
          </div>
        ))}
      </div>
    </div>
  );
}

const meta = preview.meta({
  title: "Design System/Host Themes",
  component: HostThemesDemo,
});

/** The default of every story. */
export const Claude = meta.story({ globals: { hostTheme: "claude" } });

export const ClaudeDark = meta.story({
  globals: { ...darkGlobals, hostTheme: "claude" },
});

export const ChatGPT = meta.story({ globals: { hostTheme: "chatgpt" } });

export const ChatGPTDark = meta.story({
  globals: { ...darkGlobals, hostTheme: "chatgpt" },
});

/** A host that sends no theme: only the fallbacks. */
export const NoHostTheme = meta.story({ globals: { hostTheme: "none" } });
