import {
  CHART_MARGIN,
  gridProps,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import { checkCohesion } from "@intervals-mcp/design-system/cohesion-checks";
import { crowdedTicks } from "@intervals-mcp/design-system/mobile-checks";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { expect } from "storybook/test";
import { AskDay } from "./AskDay";
import { CardHeader } from "./CardHeader";
import { CardStack } from "./CardStack";
import { ChartFrame, ChartPanel } from "./ChartFrame";
import { desktopStory, fullscreenStory, mobileStory } from "./MobileCardShell";
import { Note, SourceNote, Takeaway } from "./Note";
import { Pill, PillGroup } from "./Pill";
import { RowGrid, RowGridRow, SectionHeading } from "./Rows";
import { StatStrip } from "./StatStrip";

const WEEKS = [
  { date: "2 Feb", km: 41, load: 310 },
  { date: "9 Feb", km: 44, load: 335 },
  { date: "16 Feb", km: 31, load: 220 },
  { date: "23 Feb", km: 48, load: 362 },
  { date: "2 Mar", km: 52, load: 401 },
  { date: "9 Mar", km: 55, load: 418 },
];

/** Every part of a card, in its place, with invented numbers. */
function AnatomyCard({ mode }: { mode: "mobile" | "desktop" }) {
  const [scope, setScope] = useState("Whole body");
  const [date, setDate] = useState("9 Mar");
  const week = WEEKS.find((w) => w.date === date)!;
  return (
    <CardStack>
      <CardHeader title="Card anatomy" subtitle="6 weeks to 15 Mar 2026" />
      <PillGroup label="Load scope">
        {["Whole body", "Runs only"].map((name) => (
          <Pill
            key={name}
            active={scope === name}
            onClick={() => setScope(name)}
          >
            {name}
          </Pill>
        ))}
      </PillGroup>
      <Takeaway>Volume is rising: this week is 12% over your average.</Takeaway>
      <StatStrip
        stats={[
          { label: "This week", value: "55.0", unit: "km", lead: true },
          { label: "Weekly average", value: "45.2", unit: "km" },
          { label: "Longest run", value: "21.1", unit: "km" },
          { label: "Easy time", value: "82", unit: "%" },
        ]}
      />
      <ChartFrame>
        <ChartPanel
          share={3}
          unit="km"
          series={[
            { label: "Distance", color: "var(--chart-distance)", shape: "bar" },
          ]}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={WEEKS} margin={CHART_MARGIN}>
              <CartesianGrid {...gridProps} />
              <XAxis {...xAxisProps(mode)} dataKey="date" hide />
              <YAxis {...yAxisProps} />
              <Bar dataKey="km" fill="var(--chart-distance)" />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartPanel>
        <ChartPanel
          share={2}
          series={[{ label: "Training load", color: "var(--chart-load)" }]}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={WEEKS} margin={CHART_MARGIN}>
              <CartesianGrid {...gridProps} />
              <XAxis {...xAxisProps(mode)} dataKey="date" scale="band" />
              <YAxis {...yAxisProps} />
              <Line dataKey="load" stroke="var(--chart-load)" strokeWidth={2} />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartPanel>
      </ChartFrame>
      <AskDay
        claude={{ available: true, note: null, ask: () => {} }}
        dates={WEEKS.map((w) => w.date)}
        date={date}
        onSelect={setDate}
        message={() => ""}
        label={`Ask Claude about ${date}`}
        unit="week"
        heading={date}
      >
        <span>{week.km} km</span>
        <span>{week.load} load</span>
      </AskDay>
      <Note tone="care">One run has no training load yet.</Note>
      <SectionHeading note="newest first">Runs</SectionHeading>
      <RowGrid label="Runs" columns="auto minmax(0, 1fr) auto">
        <RowGridRow label="Open Long run" onClick={() => {}}>
          <span>14 Mar</span>
          <span>Long run</span>
          <span>21.10 km</span>
        </RowGridRow>
        <RowGridRow label="Open Easy run" onClick={() => {}}>
          <span>12 Mar</span>
          <span>Easy run</span>
          <span>8.02 km</span>
        </RowGridRow>
      </RowGrid>
      <SourceNote about={["The newest week is not complete."]}>
        Load from intervals.icu
      </SourceNote>
    </CardStack>
  );
}

const meta = preview.meta({ component: AnatomyCard });

/**
 * The parts of a card in their order. Build a new card from this story, and
 * compare a changed one with it.
 */
export const Desktop = meta.story({
  args: { mode: "desktop" },
  ...desktopStory(),
  play: async ({ canvasElement, canvas, userEvent }) => {
    const card = canvasElement.querySelector("[data-card-stack]")!;
    const edges = [...card.children]
      .map((el) => el.getBoundingClientRect())
      .filter((box) => box.width > 0)
      .map((box) => box.left);
    await expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);

    const plots = [
      ...card.querySelectorAll(".recharts-cartesian-grid-horizontal line"),
    ].map((line) => line.getBoundingClientRect());
    const lefts = plots.map((box) => Math.round(box.left));
    const rights = plots.map((box) => Math.round(box.right));
    await expect(new Set(lefts).size).toBe(1);
    await expect(new Set(rights).size).toBe(1);

    await userEvent.click(
      canvas.getByRole("button", { name: "Previous week" }),
    );
    await expect(
      canvas.getByRole("button", { name: "Ask Claude about 2 Mar" }),
    ).toBeVisible();
  },
});

/** Every part at once is more than one card shows. */
const tall = { tallCard: "shows every part of a card at once" };

const mobile = mobileStory();
export const Mobile = meta.story({
  args: { mode: "mobile" },
  ...mobile,
  parameters: { ...mobile.parameters, ...tall },
});

export const MobileDark = meta.story({
  args: { mode: "mobile" },
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
  parameters: { ...mobile.parameters, ...tall },
});

/** The rules that `checkCohesion` applies to every card, on one that breaks them. */
export const RulesCatchDrift = meta.story({
  args: { mode: "desktop" },
  tags: ["!autodocs", "!dev"],
  play: async ({ canvasElement }) => {
    const bad = document.createElement("div");
    bad.dataset.appMode = "mobile";
    bad.innerHTML = `<div data-card-stack style="height: 900px; font-size: 14px">
      <p>In line</p>
      <p style="padding: 0; margin-left: 8px">Indented</p>
      <p style="font-size: 10px">Tiny</p>
      <p><b>9.98</b>km on 2026-06-28</p>
    </div>`;
    const story = document.createElement("div");
    story.append(bad);
    canvasElement.append(story);
    try {
      const check = (options: { phone: boolean; tall?: string }) => () =>
        checkCohesion(story, options);
      await expect(check({ phone: true })).toThrow(/8\.0 px off the left edge/);
      await expect(check({ phone: true })).toThrow(/"Tiny" is 10 px/);
      await expect(check({ phone: true })).toThrow(/"8km"/);
      await expect(check({ phone: true })).toThrow(/"2026-06-28"/);
      await expect(check({ phone: true })).toThrow(/900 px high on a phone/);
      await expect(check({ phone: true, tall: "why" })).not.toThrow(/high/);

      const stack = bad.querySelector("[data-card-stack]")!;
      stack.innerHTML = "<p>intervals.icu did not answer in time.</p>";
      const untitled = /not a CardStack with a CardHeader/;
      await expect(check({ phone: false })).toThrow(untitled);
      stack.innerHTML = '<h2 style="font-size: 16px">Training load</h2>';
      await expect(check({ phone: false })).not.toThrow();
      bad.innerHTML = "<p>A card with no stack</p>";
      await expect(check({ phone: false })).toThrow(untitled);
      await expect(() =>
        checkCohesion(story, { phone: false, part: true }),
      ).not.toThrow();
    } finally {
      story.remove();
    }
  },
});

/** The labels of an axis too low for them, which `checkMobileLayout` finds. */
export const LabelsCollide = meta.story({
  args: { mode: "mobile" },
  tags: ["!autodocs", "!dev"],
  play: async ({ canvasElement }) => {
    const axis = (pitch: number) => {
      const box = document.createElement("div");
      box.innerHTML = `<svg width="60" height="80" font-size="12">${[160, 150]
        .map(
          (value, i) =>
            `<text class="recharts-cartesian-axis-tick-value" x="0" y="${20 + i * pitch}">${value}</text>`,
        )
        .join("")}</svg>`;
      canvasElement.append(box);
      const found = crowdedTicks(box);
      box.remove();
      return found;
    };
    await expect(axis(7)).toEqual(['axis labels "160" and "150" overlap']);
    await expect(axis(16)).toEqual([]);
  },
});

export const FullscreenPanel = meta.story({
  args: { mode: "mobile" },
  ...fullscreenStory("panel", { scrolls: true }),
});
