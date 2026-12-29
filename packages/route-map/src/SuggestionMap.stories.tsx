import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { desktopStory, fullscreenStory, mobileStory } from "@intervals-mcp/ui";
import { expect, fireEvent, waitFor } from "storybook/test";
import { stubBasemap } from "./__fixtures__/stubBasemap";
import {
  awaySuggestions,
  homeSuggestions,
  pastRunsOnlySuggestions,
  warnedSuggestions,
} from "./__fixtures__/suggestions";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { SuggestionMap } from "./SuggestionMap";

const meta = preview.meta({ component: SuggestionMap });

const desktop = desktopStory();
const phone = mobileStory();
const mobile = {
  ...phone,
  parameters: {
    ...phone.parameters,
    tallCard: "a map to compare the options on, and why each has its score",
  },
};

const mapTitle = (el: HTMLElement) =>
  el.querySelector("svg[role='img'] title")?.textContent;

/** Both options are on the map from the start, the chosen one thick. */
export const AwayCandidates = meta.story({
  ...desktop,
  args: { data: awaySuggestions, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const title = canvas.getByRole("heading", { name: awaySuggestions.name });
    const pill = canvas.getByRole("radio", { name: "New loop (score 81)" });
    await expect(
      title.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The distance is one stat; the profile's axis alone ends in it too.
    await expect(canvas.getAllByText("Distance")).toHaveLength(1);
    await expect(canvas.getAllByText(/^6\.1\d? km/)).toHaveLength(1);
    await expect(canvas.getByText("+0.1 km on plan")).toBeVisible();
    await expect(mapTitle(canvasElement)).toBe(
      "Map of SF: New loop, 6.12 kilometres",
    );
    const svg = canvasElement.querySelector("svg[role='img']");
    const others = () =>
      canvasElement.querySelectorAll("[data-layer='alternative']");
    await expect(others()).toHaveLength(1);

    await userEvent.click(
      canvas.getByRole("radio", { name: "New loop 2 (score 74)" }),
    );
    await expect(canvas.getByText("Via Bay Trail, Crissy Field")).toBeVisible();
    await expect(canvas.getByText("−0.2 km on plan")).toBeVisible();
    // The same map: only the lines on it changed places.
    await expect(canvasElement.querySelector("svg[role='img']")).toBe(svg);
    await expect(others()).toHaveLength(1);
  },
});

/** A tap on a thin line chooses that option. */
export const TapChoosesAnOption = meta.story({
  ...desktop,
  args: { data: awaySuggestions, basemapEnabled: false },
  play: async ({ canvas, canvasElement }) => {
    const other = canvasElement.querySelector<SVGPathElement>(
      "[data-layer='alternative']",
    )!;
    const { x, y } = other
      .getPointAtLength(other.getTotalLength() * 0.3)
      .matrixTransform(other.getScreenCTM()!);
    await fireEvent.click(canvasElement.querySelector("svg[role='img']")!, {
      clientX: x,
      clientY: y,
    });
    await waitFor(() =>
      expect(
        canvas.getByRole("radio", { name: "New loop 2 (score 74)" }),
      ).toHaveAttribute("aria-checked", "true"),
    );
  },
});

/** The map starts high enough to be seen with the options and their numbers. */
export const MobileAwayCandidates = meta.story({
  ...mobile,
  args: { data: awaySuggestions, mode: "mobile", basemapEnabled: false },
  play: async ({ canvasElement }) => {
    const map = canvasElement.querySelector("svg[role='img']")!;
    await expect(map.getBoundingClientRect().top).toBeLessThan(230);
  },
});

export const DarkMobileCandidates = meta.story({
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
  args: { data: awaySuggestions, mode: "mobile", basemapEnabled: false },
});

/** A choice keeps the map and its tiles: the canvas is the same one. */
export const MobileBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: awaySuggestions, mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const map = () => canvasElement.querySelector(".maplibregl-canvas");
    await waitFor(() => expect(map()).not.toBeNull());
    const before = map();
    await userEvent.click(
      canvas.getByRole("radio", { name: "New loop 2 (score 74)" }),
    );
    await expect(canvas.getByText("Via Bay Trail, Crissy Field")).toBeVisible();
    await expect(map()).toBe(before);
  },
});

export const Fullscreen = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  ...stubBasemap,
  args: { data: awaySuggestions, mode: "mobile" },
});

export const DarkAwayCandidates = meta.story({
  ...desktop,
  args: { data: awaySuggestions, basemapEnabled: false },
  globals: { ...desktop.globals, ...darkGlobals },
});

export const HomeCandidates = meta.story({
  ...desktop,
  args: { data: homeSuggestions, basemapEnabled: false },
});

export const WarningsBesideRoutes = meta.story({
  ...desktop,
  args: { data: warnedSuggestions, basemapEnabled: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("radio", { name: "New loop (score 81)" }),
    ).toBeVisible();
    for (const warning of warnedSuggestions.warnings)
      await expect(canvas.getByText(warning)).toBeVisible();
  },
});

export const MobileWarningsBesideRoutes = meta.story({
  args: { data: warnedSuggestions, mode: "mobile", basemapEnabled: false },
  ...mobile,
});

export const PastRunsOnly = meta.story({
  ...desktop,
  args: { data: pastRunsOnlySuggestions, basemapEnabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/New routes need ORS_API_KEY/)).toBeVisible();
    await expect(canvas.getByText(/\(HOME_START\)/)).toBeVisible();
    await expect(
      canvas.getByText("Only 1 route: 1 past run fit."),
    ).toBeVisible();
  },
});

export const NoCandidates = meta.story({
  ...desktop,
  args: {
    data: {
      ...awaySuggestions,
      candidates: [],
      warnings: ["No new loop close to 6.0 km was found from this start."],
    },
    basemapEnabled: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: awaySuggestions.name }),
    ).toBeVisible();
    await expect(canvas.getByText(/No new loop close/)).toBeVisible();
  },
});

/** An argument the athlete must change: a message under the header, no retry. */
export const ArgumentError = meta.story({
  ...desktop,
  args: {
    data: {
      source: "suggestion",
      date: null,
      name: "Route suggestions",
      startLabel: null,
      startSource: null,
      endLabel: null,
      distance_m: null,
      routesNote: null,
      candidates: [],
      warnings: [
        'No place matched "Nowhere Park". Add the suburb or city, or pass lat,lng.',
      ],
    },
    basemapEnabled: false,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByRole("heading", { name: "Route suggestions" }),
    ).toBeVisible();
    await expect(canvas.getByText(/No place matched/)).toBeVisible();
    // No candidate, so no picker: neither a radio nor any other control.
    await expect(canvas.queryByRole("radio")).toBeNull();
    await expect(
      canvasElement.querySelector("[data-card-stack] button"),
    ).toBeNull();
  },
});

export const LoadingWithProgress = meta.story({
  ...desktop,
  args: { data: awaySuggestions },
  render: () => (
    <LoadingSkeleton
      label="Loading route suggestions"
      progress="Routing new loops (2 of 3)"
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Routing new loops (2 of 3)")).toBeVisible();
  },
});
