import {
  activeDot,
  annotationText,
  barCursor,
  CHART_MARGIN,
  GRID_DASHARRAY,
  getChartTokens,
  gridProps,
  lineCursor,
  MOBILE_BREAKPOINT_PX,
  PLANNED_DASHARRAY,
  xAxisProps,
  Y_AXIS_WIDTH,
  yAxisProps,
} from "@intervals-mcp/design-system";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import styles from "./reference.module.css";

/** Each shared prop, the Recharts part that takes it, and its value. */
const PROPS: { name: string; on: string; value: unknown }[] = [
  { name: "CHART_MARGIN", on: "the chart's margin", value: CHART_MARGIN },
  { name: "xAxisProps(mode)", on: "XAxis", value: xAxisProps("mobile") },
  { name: "yAxisProps", on: "YAxis", value: yAxisProps },
  { name: "gridProps", on: "CartesianGrid", value: gridProps },
  { name: "lineCursor", on: "Tooltip cursor, lines", value: lineCursor },
  { name: "barCursor", on: "Tooltip cursor, bars", value: barCursor },
  { name: "activeDot", on: "Line activeDot", value: activeDot },
  {
    name: "annotationText",
    on: "text inside the plot",
    value: annotationText,
  },
  {
    name: "PLANNED_DASHARRAY",
    on: "what has not happened yet",
    value: PLANNED_DASHARRAY,
  },
  { name: "GRID_DASHARRAY", on: "a dashed grid", value: GRID_DASHARRAY },
  { name: "Y_AXIS_WIDTH", on: "every Y axis", value: Y_AXIS_WIDTH },
  {
    name: "MOBILE_BREAKPOINT_PX",
    on: "the phone layout, below this width",
    value: MOBILE_BREAKPOINT_PX,
  },
];

const PLOT = { left: Y_AXIS_WIDTH, right: 420, top: CHART_MARGIN.top };
const BASE = 150;

/** The shared props on one drawing, as a chart draws them. */
function Specimen() {
  const { strokeWidth } = getChartTokens("desktop");
  const tick = yAxisProps.tick;
  return (
    <svg
      className={styles.specimen}
      viewBox={`0 0 ${PLOT.right + CHART_MARGIN.right} 180`}
      role="img"
      aria-label="A bar, a line, its planned part, the cursors and the text of a chart"
    >
      {[20, 63, 107, BASE].map((y, i) => (
        <g key={y}>
          <line
            x1={PLOT.left}
            x2={PLOT.right}
            y1={y}
            y2={y}
            stroke={gridProps.stroke}
          />
          <text x={PLOT.left - 6} y={y + 4} textAnchor="end" {...tick}>
            {60 - i * 20}
          </text>
        </g>
      ))}
      <rect x={60} y={PLOT.top} width={44} height={BASE - 8} {...barCursor} />
      <rect
        x={66}
        y={70}
        width={32}
        height={BASE - 70}
        fill="var(--chart-distance)"
      />
      <text x={82} y={64} textAnchor="middle" {...annotationText}>
        41 km
      </text>
      <line x1={230} x2={230} y1={PLOT.top} y2={BASE} {...lineCursor} />
      <path
        d="M130 96 L180 74 L230 84 L290 52"
        fill="none"
        stroke="var(--chart-load)"
        strokeWidth={strokeWidth}
      />
      <path
        d="M290 52 L350 40 L410 70"
        fill="none"
        stroke="var(--chart-load)"
        strokeWidth={strokeWidth}
        strokeDasharray={PLANNED_DASHARRAY}
      />
      <circle cx={230} cy={84} fill="var(--chart-load)" {...activeDot} />
      <text x={350} y={30} textAnchor="middle" {...annotationText}>
        planned
      </text>
      {["2 Feb", "16 Feb", "2 Mar"].map((day, i) => (
        <text
          key={day}
          x={82 + i * 148}
          y={BASE + 18}
          textAnchor="middle"
          {...tick}
        >
          {day}
        </text>
      ))}
    </svg>
  );
}

const shown = (value: unknown) =>
  typeof value === "object" ? JSON.stringify(value, null, 1) : String(value);

/**
 * What every chart takes from `@intervals-mcp/design-system`. Spread these in
 * a new chart and set only its data and its colors. UI/CardStack has them on
 * real Recharts panels.
 */
function ChartTokensReference() {
  const desktop = getChartTokens("desktop");
  const mobile = getChartTokens("mobile");
  return (
    <div className={styles.page}>
      <section className={styles.group}>
        <h3 className={styles.heading}>On a chart</h3>
        <Specimen />
      </section>
      <section className={styles.group}>
        <h3 className={styles.heading}>Shared props</h3>
        <p className={styles.note}>The values are those of a phone.</p>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Goes on</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {PROPS.map(({ name, on, value }) => (
              <tr key={name}>
                <td>
                  <code>{name}</code>
                </td>
                <td>{on}</td>
                <td>
                  <code>{shown(value)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={styles.group}>
        <h3 className={styles.heading}>getChartTokens(mode)</h3>
        <table className={styles.table} data-fixed>
          <thead>
            <tr>
              <th>Token</th>
              <th>Desktop</th>
              <th>Phone</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(desktop) as (keyof typeof desktop)[]).map((key) => (
              <tr key={key}>
                <td>
                  <code>{key}</code>
                </td>
                <td>{desktop[key]}</td>
                <td>{mobile[key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

const meta = preview.meta({
  title: "Design System/Chart Tokens",
  component: ChartTokensReference,
});

export const Reference = meta.story({});

export const Dark = meta.story({ globals: darkGlobals });
