// @vitest-environment happy-dom
/**
 * The one chosen point on the grid map, the profile and the readout: a mouse
 * shows it, a tap or a key keeps it, and all three move together.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarisedRun } from "./__fixtures__/routes";
import { RouteMap } from "./RouteMap";
import { type RouteMapData } from "./types";

// MapLibre needs its worker; the grid does not.
vi.mock("./BasemapView", () => ({ BasemapView: () => null }));

let container: HTMLDivElement;
let root: Root;

const strip = () => container.querySelector<HTMLElement>("[role='slider']")!;
const map = () => container.querySelector<SVGElement>("svg[role='img']")!;
const readout = () => container.querySelector("[data-readout]")!.textContent;
const dot = () => container.querySelector("[data-layer='scrub']");
const WIDTH = 640;

async function show(data: RouteMapData = summarisedRun) {
  await act(async () =>
    root.render(<RouteMap data={data} basemapEnabled={false} />),
  );
  map().getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, 380);
  strip().getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, 48);
  for (const el of [map(), strip()]) el.setPointerCapture = () => {};
}

const point = (
  el: Element,
  type: string,
  x: number,
  { y = 190, pointerType = "touch" } = {},
) =>
  act(async () => {
    const Event = type === "click" ? MouseEvent : PointerEvent;
    el.dispatchEvent(
      new Event(type, {
        bubbles: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType,
      }),
    );
  });
const key = (name: string) =>
  act(async () => {
    strip().dispatchEvent(
      new KeyboardEvent("keydown", { key: name, bubbles: true }),
    );
  });
const tapStrip = async (x: number) => {
  await point(strip(), "pointerdown", x);
  await point(strip(), "pointerup", x);
  await point(strip(), "pointerout", x);
};

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the profile", () => {
  it("keeps a tapped point, and a second tap lets it go", async () => {
    await show();
    expect(readout()).toMatch(/^Point at the map/);
    await tapStrip(WIDTH / 4);
    expect(readout()).toMatch(/^2\.\d\d km · /);
    expect(readout()).toContain("Pace");
    expect(readout()).toContain("HR");
    expect(dot()).not.toBeNull();
    await tapStrip(WIDTH / 4);
    expect(readout()).toMatch(/^Point at the map/);
    expect(dot()).toBeNull();
  });

  it("moves with a finger, and stays where that lets go", async () => {
    await show();
    await point(strip(), "pointerdown", 100);
    await point(strip(), "pointermove", 101);
    expect(dot()).toBeNull();
    await point(strip(), "pointermove", WIDTH / 2);
    await point(strip(), "pointerup", WIDTH / 2);
    await point(strip(), "pointerout", WIDTH / 2);
    expect(readout()).toMatch(/^4\.\d\d km/);
  });

  it("lets a page scroll that starts on it choose nothing", async () => {
    await show();
    await point(strip(), "pointerdown", 100);
    await point(strip(), "pointercancel", 100);
    expect(dot()).toBeNull();
  });

  it("shows a point under a mouse only while it is there", async () => {
    await show();
    await point(strip(), "pointermove", 100, { pointerType: "mouse" });
    expect(dot()).not.toBeNull();
    await point(strip(), "pointerout", 100, { pointerType: "mouse" });
    expect(dot()).toBeNull();
  });

  it("walks along the route with the keys", async () => {
    await show();
    const now = () => Number(strip().getAttribute("aria-valuenow"));
    const text = () => strip().getAttribute("aria-valuetext");
    expect(text()).toBe("No point chosen");
    await key("ArrowRight");
    const step = now();
    expect(step).toBeGreaterThan(0);
    expect(text()).toMatch(/km · .*, Pace /);
    await key("PageUp");
    expect(now()).toBeGreaterThan(step + 5);
    await key("ArrowLeft");
    await key("PageDown");
    await key("End");
    expect(now()).toBe(summarisedRun.coordinates.length - 1);
    await key("ArrowRight");
    expect(now()).toBe(summarisedRun.coordinates.length - 1);
    await key("Home");
    expect(now()).toBe(0);
    await key("Tab");
    expect(now()).toBe(0);
    await key("Escape");
    expect(text()).toBe("No point chosen");
  });
});

describe("the grid map", () => {
  it("lets a kept point go on Escape", async () => {
    await show();
    await point(map(), "click", 320);
    expect(dot()).not.toBeNull();
    await act(async () => {
      map().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(dot()).toBeNull();
    expect(readout()).toMatch(/^Point at the map/);
  });

  it("keeps the tapped point of the line", async () => {
    await show();
    await point(map(), "pointerdown", 320);
    await point(map(), "pointerup", 320);
    await point(map(), "click", 320);
    await point(map(), "pointerout", 320);
    expect(dot()).not.toBeNull();
    expect(readout()).toMatch(/km/);
  });

  it("follows a sideways drag, whose click changes nothing", async () => {
    await show();
    await point(map(), "pointerdown", 100);
    await point(map(), "pointermove", 102);
    expect(dot()).toBeNull();
    await point(map(), "pointermove", 420);
    const held = readout();
    expect(held).toMatch(/km/);
    await point(map(), "pointerup", 420);
    await point(map(), "click", 420);
    expect(readout()).toBe(held);
  });

  it("says nothing of a point when the run has no streams", async () => {
    await act(async () =>
      root.render(
        <RouteMap
          data={{ ...summarisedRun, streams: undefined }}
          basemapEnabled={false}
        />,
      ),
    );
    map().getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, 380);
    await point(map(), "click", 320);
    expect(dot()).toBeNull();
    expect(container.querySelector("[data-readout]")).toBeNull();
    expect(container.querySelector("[role='slider']")).toBeNull();
  });
});
