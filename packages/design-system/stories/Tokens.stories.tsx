import preview from "@intervals-mcp/design-system/preview";
import tokensCss from "../src/tokens.css?raw";
import { Chip } from "./Chip";
import { isColor, readTokens } from "./readTokens";
import styles from "./reference.module.css";

function Value({ value }: { value: string }) {
  return (
    <span className={styles.value}>
      {isColor(value) && <Chip small color={value} />}
      <code>{value}</code>
    </span>
  );
}

/** Every token of `tokens.css` with the fallback that it holds. */
function TokenTable() {
  return (
    <div className={styles.page}>
      {readTokens(tokensCss).map(({ title, note, tokens }) => (
        <section key={title} className={styles.group}>
          <h3 className={styles.heading}>{title}</h3>
          {note && <p className={styles.note}>{note}</p>}
          <table className={styles.table} data-fixed>
            <thead>
              <tr>
                <th>Variable</th>
                <th>Light</th>
                <th>Dark</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map(({ name, light, dark }) => (
                <tr key={name}>
                  <td>
                    <code>{name}</code>
                  </td>
                  <td>
                    <Value value={light} />
                  </td>
                  <td>{dark ? <Value value={dark} /> : "the same"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

const meta = preview.meta({
  title: "Design System/Token Reference",
  component: TokenTable,
});

export const AllTokens = meta.story({});
