// @vitest-environment happy-dom
import { type ModelContextApp, ViewToolRegistry } from "@intervals-mcp/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awaySuggestions } from "./__fixtures__/suggestions";
import { type BasemapView } from "./BasemapView";
import { trackBounds } from "./basemapData";
import { SuggestionMap } from "./SuggestionMap";
import { type RouteSuggestionsData } from "./types";

// The choice is under test, not MapLibre: a probe has the lines it would draw.
type BasemapProps = Parameters<typeof BasemapView>[0];
const basemap = vi.hoisted(() => ({
  props: null as BasemapProps | null,
  mounts: 0,
}));
vi.mock("./BasemapView", async () => {
  const { useEffect } = await import("react");
  return {
    BasemapView: (props: BasemapProps) => {
      basemap.props = props;
      useEffect(() => {
        basemap.mounts += 1;
      }, []);
      return null;
    },
  };
});

let container: HTMLElement;
let root: Root;
let registry: ViewToolRegistry;
let updates: string[];
const app: ModelContextApp = {
  getHostCapabilities: () => ({ updateModelContext: true }),
  updateModelContext: ({ content }) => {
    updates.push(content[0]!.text);
    return Promise.resolve(undefined);
  },
};

async function mount(data: RouteSuggestionsData, basemapEnabled = true) {
  await act(async () => {
    root.render(
      <SuggestionMap
        data={data}
        app={app}
        viewToolRegistry={registry}
        basemapEnabled={basemapEnabled}
      />,
    );
  });
}

const [FIRST, SECOND] = awaySuggestions.candidates;
/** A pill has the score for a screen reader alone: to the eye it is a stat. */
const PILL_1 = "New loop (score 81)";
const PILL_2 = "New loop 2 (score 74)";
const shown = () => basemap.props?.accessibleLabel;

const button = (name: string) =>
  [...container.querySelectorAll("button")].find(
    (b) => b.textContent === name,
  )!;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  registry = new ViewToolRegistry();
  updates = [];
  basemap.props = null;
  basemap.mounts = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("SuggestionMap", () => {
  it("shows one pill per candidate and switches the summary and map", async () => {
    await mount({ ...awaySuggestions, warnings: ["Elevation unavailable"] });
    expect(container.querySelectorAll("[role=radio]")).toHaveLength(2);
    expect(button(PILL_1).getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain(
      "Via The Embarcadero, Marina Green",
    );
    expect(container.textContent).toContain(awaySuggestions.startLabel);
    expect(container.textContent).toContain("Elevation unavailable");
    expect(shown()).toBe("Map of SF: New loop");

    await act(async () => button(PILL_2).click());
    expect(container.textContent).toContain("Via Bay Trail, Crissy Field");
    expect(shown()).toBe("Map of SF: New loop 2");
  });

  it("draws every option on one map, which a choice does not reload", async () => {
    await mount(awaySuggestions);
    const both = [FIRST, SECOND].flatMap((c) => c!.map.coordinates);
    expect(basemap.props?.coordinates).toBe(FIRST!.map.coordinates);
    expect(basemap.props?.alternatives).toEqual([
      { id: "b", coordinates: SECOND!.map.coordinates },
    ]);
    expect(basemap.props?.fit).toEqual(both);

    // A tap on the thin line is a choice too.
    await act(async () => basemap.props?.onPickAlternative?.("b"));
    expect(button(PILL_2).getAttribute("aria-checked")).toBe("true");
    expect(basemap.props?.coordinates).toBe(SECOND!.map.coordinates);
    expect(basemap.props?.alternatives?.map((a) => a.id)).toEqual(["a"]);
    expect(basemap.props?.fit).toEqual(both);
    expect(basemap.mounts).toBe(1);
  });

  describe("when the map was moved before the choice", () => {
    const box = (route: Array<[number, number]>) => trackBounds(route)!;
    const cameraShows = (bounds: ReturnType<typeof box>) =>
      act(async () =>
        basemap.props?.onCamera?.({ zoomFactor: 4, bounds, byHand: true }),
      );
    const said = () => container.querySelector("[aria-live]")?.textContent;
    const choose = () =>
      act(async () => {
        await registry.invoke("select-route", { option: 2 });
      });
    const EVERYTHING = box([FIRST, SECOND].flatMap((c) => c!.map.coordinates));

    it("goes back to every option when the chosen one is not all in view", async () => {
      await mount(awaySuggestions);
      await cameraShows(box(FIRST!.map.coordinates.slice(0, 5)));
      expect(basemap.props?.frame).toBeUndefined();
      await choose();
      expect(basemap.props?.frame?.bounds).toEqual(EVERYTHING);
    });

    it("stays where the chosen one is all in view, and says so", async () => {
      await mount(awaySuggestions);
      await cameraShows(box(SECOND!.map.coordinates));
      expect(said()).not.toBe("Showing the whole route");
      await choose();
      expect(basemap.props?.frame).toBeUndefined();
      expect(said()).toBe("Showing the whole route");
    });

    it("drops a stretch of the other route that the map still flies to", async () => {
      await mount(awaySuggestions);
      await act(async () => {
        await registry.invoke("set-viewport", { fromKm: 0.8, toKm: 1.2 });
      });
      expect(basemap.props?.frame?.bounds).not.toEqual(EVERYTHING);
      await choose();
      expect(basemap.props?.frame?.bounds).toEqual(EVERYTHING);
    });

    it("does the same on the grid", async () => {
      await mount(awaySuggestions, false);
      const viewBox = () =>
        container.querySelector("svg[role='img']")?.getAttribute("viewBox");
      const whole = viewBox();
      await act(async () => {
        await registry.invoke("set-viewport", { fromKm: 0.8, toKm: 1.2 });
      });
      expect(viewBox()).not.toBe(whole);
      await choose();
      expect(viewBox()).toBe(whole);
      expect(said()).toBe("Showing the whole route");
    });
  });

  it("lets a chosen point go with its route", async () => {
    await mount(awaySuggestions);
    await act(async () => basemap.props?.onScrub(10, "tap"));
    expect(basemap.props?.scrubIndex).toBe(10);
    await act(async () => button(PILL_2).click());
    expect(basemap.props?.scrubIndex).toBeNull();
  });

  it("shows the selected route's numbers as the text gives them", async () => {
    await mount(awaySuggestions);
    const text = () => container.textContent ?? "";
    const stats = () =>
      [...container.querySelectorAll("dl > div")].map((el) => el.textContent);
    expect(text()).toContain("6.0 km planned");
    expect(text()).toContain(`From ${awaySuggestions.startLabel} (given).`);
    expect(stats()).toEqual([
      "Distance6.1 km+0.1 km on plan",
      "Climb25 m4.2 m/km",
      "Score81of 100",
    ]);
    // Once as a number, and then only as the end of the profile's axis.
    const seen = container.cloneNode(true) as HTMLElement;
    for (const el of seen.querySelectorAll(
      "[class*='hidden'], [aria-hidden='true']",
    ))
      el.remove();
    expect(seen.textContent?.match(/6\.12? km/g)).toHaveLength(1);
    expect(text()).toContain("Paths 62%");
    expect(text()).toContain("Crossings 1.4 /km");
    expect(text()).toContain("Score lost: crossings 8, main roads 6.");

    await act(async () => button(PILL_2).click());
    expect(stats()[0]).toBe("Distance5.8 km−0.2 km on plan");
    expect(text()).toContain("2.2 /km");
    expect(text()).not.toContain("1.4 /km");
    expect(text()).toContain("Retraces 0.4 km along the Marina Green path.");
  });

  it("switches the route on select-route and says which it shows", async () => {
    vi.useFakeTimers();
    try {
      await mount(awaySuggestions);
      expect(shown()).toBe("Map of SF: New loop");

      let result!: Awaited<ReturnType<ViewToolRegistry["invoke"]>>;
      await act(async () => {
        result = await registry.invoke("select-route", { option: 2 });
      });

      expect(result).toEqual({
        text: `Showing route 2 of 2: ${SECOND!.label}.`,
      });
      expect(shown()).toBe("Map of SF: New loop 2");
      expect(button(PILL_2).getAttribute("aria-checked")).toBe("true");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
    } finally {
      vi.useRealTimers();
    }
    // The model reads which option of how many is on the map.
    expect(updates.at(-1)).toMatch(/2 of 2/);
  });

  it("refuses a select-route option that is not on the list", async () => {
    await mount(awaySuggestions);
    const result = await registry.invoke("select-route", { option: 3 });
    expect(result).toEqual({
      text: "Pass option 1 to 2: there are 2 suggested routes.",
      isError: true,
    });
    expect(shown()).toBe("Map of SF: New loop");
  });

  it("tells the model why there is no route", async () => {
    vi.useFakeTimers();
    try {
      await mount({
        ...awaySuggestions,
        candidates: [],
        warnings: ["No new loop close to 6.0 km was found."],
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(updates).toEqual([
      `No suggested route to show for planned run "${awaySuggestions.name}" on ${awaySuggestions.date}. No new loop close to 6.0 km was found.`,
    ]);
  });

  it("shows an argument error under the card header, with no retry", async () => {
    await mount({
      source: "suggestion",
      date: null,
      name: "Route suggestions",
      startLabel: null,
      startSource: null,
      endLabel: null,
      distance_m: null,
      routesNote: null,
      candidates: [],
      warnings: ['No place matched "Nowhere Park".'],
    });
    expect(container.querySelector("h2")?.textContent).toBe(
      "Route suggestions",
    );
    expect(container.textContent).toContain('No place matched "Nowhere Park".');
    expect(container.textContent).toContain("No route to suggest.");
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows an empty state with no candidates", async () => {
    await mount({ ...awaySuggestions, candidates: [] });
    expect(container.textContent).toMatch(/No route to suggest/);
    expect(container.textContent).toContain("on 20 Oct 2026.");
    expect(basemap.props).toBeNull();
  });

  it("keeps the card header, context and warnings above the empty state", async () => {
    const warning = "No new loop close to 6.0 km was found from this start.";
    await mount({ ...awaySuggestions, candidates: [], warnings: [warning] });
    const heading = container.querySelector("h2");
    expect(heading?.textContent).toBe(awaySuggestions.name);
    expect(container.textContent).toContain("20 Oct 2026 · 6.0 km planned");
    expect(container.textContent).toContain(awaySuggestions.startLabel);
    const text = container.textContent ?? "";
    expect(text.indexOf(warning)).toBeGreaterThan(-1);
    expect(text.indexOf(warning)).toBeLessThan(
      text.indexOf("No route to suggest"),
    );
  });

  it("shows an empty state for a payload without candidates", async () => {
    await mount({
      source: "suggestion",
      date: "2026-10-20",
      name: "Run",
    } as RouteSuggestionsData);
    expect(container.textContent).toMatch(/No route to suggest/);
  });

  it("renders without warnings", async () => {
    const { warnings: _w, ...rest } = awaySuggestions;
    await mount(rest as RouteSuggestionsData);
    expect(container.querySelectorAll("[role=radio]")).toHaveLength(2);
  });
});
