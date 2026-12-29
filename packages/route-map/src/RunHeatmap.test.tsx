// @vitest-environment happy-dom
/**
 * The heatmap card with MapLibre replaced by a fake: what goes on the map,
 * what a tap picks and says, where the pills and places move the camera, and
 * the fall back to the grid.
 */
import { HEAT_COLORS } from "@intervals-mcp/data";
import { type ModelContextApp, ViewToolRegistry } from "@intervals-mcp/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyHeatmap, yearHeatmap } from "./__fixtures__/heatmap";
import { STYLE_URLS } from "./basemapMap";
import { RunHeatmap } from "./RunHeatmap";

type Handler = (event?: unknown) => void;
interface Lines {
  features: Array<{ geometry: { coordinates: Array<[number, number]> } }>;
}

const { FakeMap, maps } = vi.hoisted(() => {
  const maps: InstanceType<typeof FakeMap>[] = [];
  class FakeMap {
    handlers = new Map<string, Handler[]>();
    sources = new Map<string, { data: unknown; setData(d: unknown): void }>();
    layers = new Map<string, { paint: Record<string, unknown> }>();
    fitBounds = vi.fn();
    setStyle = vi.fn(() => {
      this.sources.clear();
      this.layers.clear();
    });
    canvas = document.createElement("canvas");
    constructor(readonly options: { style: string; bounds: unknown }) {
      maps.push(this);
    }
    on(type: string, handler: Handler) {
      this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    }
    once(type: string, handler: Handler) {
      this.on(type, handler);
    }
    fire(type: string, event?: unknown) {
      for (const handler of this.handlers.get(type) ?? []) handler(event);
    }
    addSource(id: string, { data }: { data: unknown }) {
      const source = {
        data,
        setData(next: unknown) {
          source.data = next;
        },
      };
      this.sources.set(id, source);
    }
    addLayer(spec: { id: string; paint: Record<string, unknown> }) {
      this.layers.set(spec.id, spec);
    }
    getSource(id: string) {
      return this.sources.get(id);
    }
    isStyleLoaded() {
      return false;
    }
    getZoom() {
      return 14;
    }
    /** What the camera shows; the opening area until a test moves it. */
    shows: unknown;
    getBounds() {
      return { toArray: () => this.shows ?? this.options.bounds };
    }
    cameraForBounds() {
      return { zoom: 14 };
    }
    getCanvas() {
      return this.canvas;
    }
    project() {
      return { x: 10, y: 20 };
    }
    remove() {}
  }
  return { FakeMap, maps };
});
vi.mock("maplibre-gl", () => ({ setWorkerUrl: vi.fn(), Map: FakeMap }));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?bundled-raw", () => ({
  default: "",
}));

let container: HTMLDivElement;
let root: Root;
let registry: ViewToolRegistry;
const updates: string[] = [];
const app: ModelContextApp = {
  getHostCapabilities: () => ({ updateModelContext: true }),
  updateModelContext: ({ content }) => {
    updates.push(content[0]!.text);
    return Promise.resolve(undefined);
  },
};

async function render(props: Partial<Parameters<typeof RunHeatmap>[0]> = {}) {
  await act(async () => {
    root.render(
      <RunHeatmap
        data={yearHeatmap}
        app={app}
        viewToolRegistry={registry}
        {...props}
      />,
    );
  });
}
const act_ = (work: () => unknown) =>
  act(async () => {
    await work();
  });
const button = (name: string) =>
  [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(name),
  )!;
const live = () => container.querySelector("[aria-live]")!.textContent;
const lines = (id: string) =>
  (maps[0]!.sources.get(id)!.data as Lines).features;
const at = (lat: number, lng: number) => ({ lngLat: { lat, lng } });

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  maps.length = 0;
  updates.length = 0;
  registry = new ViewToolRegistry();
  document.documentElement.setAttribute("data-theme", "light");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act_(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("RunHeatmap on the basemap", () => {
  it("opens on the most-run area with every line and the corridors", async () => {
    await render();
    const [map] = maps;
    expect(map!.options.bounds).toEqual(yearHeatmap.focus);
    await act_(() => map!.fire("load"));
    expect(lines("heat")).toHaveLength(yearHeatmap.lines.length);
    expect(lines("corridors")).toHaveLength(1);
    expect(map!.canvas.getAttribute("aria-label")).toMatch(/^Map of 187 runs/);
  });

  it("says how many runs used a tapped line, and which was the latest", async () => {
    vi.useFakeTimers();
    await render();
    const [map] = maps;
    // Before the style loads there is no line to pick.
    await act_(() => map!.fire("click", at(37.755, -122.44)));
    expect(live()).toBe("");
    await act_(() => map!.fire("load"));
    const [lng, lat] = lines("corridors")[0]!.geometry.coordinates[9]!;
    await act_(() => map!.fire("click", at(lat, lng)));
    expect(live()).toBe(
      "44 runs here, latest 20 Dec 2026 (Sunday long run), on River path.",
    );
    expect(container.textContent).toContain("Corridor: River path");
    expect(lines("picked")).toHaveLength(1);
    await act_(() => map!.fire("move"));
    await act_(() => vi.advanceTimersByTimeAsync(1000));
    expect(updates.at(-1)).toMatch(/^Run heatmap\. Map of.*44 runs here/);
    // A tap off every line clears it.
    await act_(() => map!.fire("click", at(38.5, -122.44)));
    expect(live()).toBe("");
    expect(lines("picked")).toHaveLength(0);
  });

  it("follows the pointer without announcing each line", async () => {
    await render();
    const [map] = maps;
    await act_(() => map!.fire("load"));
    const [lng, lat] = lines("corridors")[0]!.geometry.coordinates[9]!;
    await act_(() => map!.fire("mousemove", at(lat, lng)));
    expect(container.textContent).toContain("Corridor: River path");
    expect(live()).toBe("");
    await act_(() => map!.fire("mouseout"));
    expect(container.textContent).not.toContain("Corridor: River path");
  });

  it("moves to everywhere, back, to a place and for the model's reset", async () => {
    await render();
    const [map] = maps;
    await act_(() => map!.fire("load"));
    const target = () => map!.fitBounds.mock.lastCall![0];
    await act_(() => button("Everywhere").click());
    expect(target()).toEqual(yearHeatmap.bounds);
    await act_(() => button("Most-run area").click());
    expect(target()).toEqual(yearHeatmap.focus);
    await act_(() => button("Reservoir Street").click());
    expect(target()[0][1]).toBeGreaterThan(yearHeatmap.focus![0][1]);
    expect(live()).toMatch(/^29 runs here/);

    const calls = map!.fitBounds.mock.calls.length;
    let result = await registry.invoke("set-viewport", { fromKm: 2 });
    expect(result.isError).toBe(true);
    expect(map!.fitBounds.mock.calls).toHaveLength(calls);
    await act_(async () => {
      result = await registry.invoke("set-viewport", { reset: true });
    });
    expect(result.isError).toBeFalsy();
    expect(target()).toEqual(yearHeatmap.bounds);
  });

  it("offers the whole map after a pan when there are no areas to choose", async () => {
    await render({ data: { ...yearHeatmap, bounds: yearHeatmap.focus } });
    const [map] = maps;
    await act_(() => map!.fire("load"));
    await act_(() => map!.fire("moveend"));
    expect(button("Whole map")).toBeUndefined();

    const [[west, south], [east, north]] = yearHeatmap.focus!;
    const aside = (east - west) / 2;
    map!.shows = [
      [west + aside, south],
      [east + aside, north],
    ];
    await act_(() => map!.fire("moveend"));
    await act_(() => button("Whole map").click());
    expect(map!.fitBounds.mock.lastCall![0]).toEqual(yearHeatmap.focus);
    map!.shows = undefined;
    await act_(() => map!.fire("moveend"));
    expect(button("Whole map")).toBeUndefined();
  });

  it("hides the corridors from the legend", async () => {
    await render();
    await act_(() => maps[0]!.fire("load"));
    const toggle = container.querySelector<HTMLElement>(
      '[aria-label="Toggle Saved corridors"]',
    )!;
    await act_(() => toggle.click());
    expect(lines("corridors")).toHaveLength(0);
    await act_(() => toggle.click());
    expect(lines("corridors")).toHaveLength(1);
  });

  it("changes its colours with the host theme", async () => {
    await render();
    const [map] = maps;
    await act_(() => map!.fire("load"));
    const colour = () =>
      JSON.stringify(map!.layers.get("heat")!.paint["line-color"]);
    expect(colour()).toContain(HEAT_COLORS.light[0]);
    await act_(async () => {
      document.documentElement.setAttribute("data-theme", "dark");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(map!.setStyle).toHaveBeenCalledWith(STYLE_URLS.dark, {
      diff: false,
    });
    await act_(() => map!.fire("style.load"));
    expect(colour()).toContain(HEAT_COLORS.dark[0]);
  });

  it("falls back to the grid when the style does not load", async () => {
    await render();
    await act_(() => maps[0]!.fire("error", {}));
    // One path per step in use, not one per line.
    const paths = container.querySelectorAll('svg[role="img"] path');
    expect(paths.length).toBeGreaterThan(3);
    expect(paths.length).toBeLessThan(12);
  });
});

describe("RunHeatmap on the grid", () => {
  it("picks a line under a tap", async () => {
    await render({ basemapEnabled: false });
    const svg = container.querySelector('svg[role="img"]')!;
    svg.getBoundingClientRect = () => new DOMRect(0, 0, 640, 380);
    const tap = (type: string, x: number, y: number) =>
      act_(() =>
        svg.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            clientX: x,
            clientY: y,
            pointerType: "mouse",
          }),
        ),
      );
    // The middle street, 29 runs, goes through the middle of the frame.
    await tap("pointerup", 320, 190);
    expect(live()).toMatch(/^29 runs here/);
    await tap("pointermove", 5000, 5000);
    expect(container.querySelector("strong")).toBeNull();
    await tap("pointermove", 320, 190);
    expect(container.querySelector("strong")!.textContent).toBe("29 runs");
    await tap("pointerout", 0, 0);
  });

  it("says why there is no map", async () => {
    await render({ data: emptyHeatmap, basemapEnabled: false });
    expect(container.textContent).toContain(
      "No run with an outdoor GPS track in these dates. 3 runs had none.",
    );
    const result = await registry.invoke("set-viewport", { reset: true });
    expect(result.isError).toBe(true);
  });
});
