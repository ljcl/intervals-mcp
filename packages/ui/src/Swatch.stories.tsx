import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { Swatch, type SwatchShape } from "./Swatch";

const SHAPES: [SwatchShape, string][] = [
  ["line", "A line"],
  ["dash", "A plan or a projection"],
  ["bar", "A bar"],
  ["band", "A shaded band"],
  ["dot", "A point"],
  ["ring", "A chosen point"],
  ["diamond", "A pin on a map"],
  ["mark", "A tick across a bar"],
];

function Shapes() {
  return (
    <ul style={{ listStyle: "none" }}>
      {SHAPES.map(([shape, name]) => (
        <li key={shape}>
          <Swatch shape={shape} color="var(--chart-pace)" /> {name}
        </li>
      ))}
    </ul>
  );
}

const meta = preview.meta({ component: Shapes });

/** A key has the shape of its mark, so that color is not the only sign. */
export const Default = meta.story({});
export const Dark = meta.story({ globals: darkGlobals });
