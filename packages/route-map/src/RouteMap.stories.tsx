import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
} from "@intervals-mcp/ui";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import {
  annotatedActivity,
  flatRun,
  gappyStreamActivity,
  loopActivity,
  noGeometryActivity,
  streamLoopActivity,
  summarisedRun,
  waypointedActivity,
} from "./__fixtures__/routes";
import { stubBasemap } from "./__fixtures__/stubBasemap";
import { RouteMap } from "./RouteMap";

/**
 * One activity on the map. The grid stories pin `basemapEnabled: false`, the
 * app's fall back without tiles; the Basemap stories draw MapLibre on a style
 * that needs no network (`stubBasemap`).
 */
const meta = preview.meta({ component: RouteMap });

const desktop = desktopStory();
const mobile = mobileStory();
const darkDesktop = {
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
};
const darkMobile = {
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
};

const readout = (el: HTMLElement) =>
  el.querySelector("[data-readout]")?.textContent ?? "";
const viewWidth = (el: HTMLElement) =>
  Number(
    el
      .querySelector("svg[role='img']")
      ?.getAttribute("viewBox")
      ?.split(" ")[2] ?? Number.NaN,
  );
/** The basemap is there once its credit is. */
const credit = (el: HTMLElement) =>
  waitFor(
    async () => {
      const box = el.querySelector<HTMLElement>(".maplibregl-ctrl-attrib");
      await expect(box).not.toBeNull();
      await expect(box).toHaveTextContent("OpenStreetMap");
      return box!;
    },
    { timeout: 10_000 },
  );

/** Which run, on which day, and how it went. */
export const Activity = meta.story({
  ...desktop,
  args: { data: summarisedRun, basemapEnabled: false },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Run · 28 Feb 2026")).toBeVisible();
    await expect(canvas.getByText("Climb")).toBeVisible();
    const distance = canvas.getByText("Distance");
    const map = canvasElement.querySelector("svg[role='img']")!;
    await expect(
      distance.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  },
});

export const DarkActivity = meta.story({
  ...darkDesktop,
  args: { data: summarisedRun, basemapEnabled: false },
});

export const MobileActivity = meta.story({
  ...mobile,
  args: { data: summarisedRun, mode: "mobile", basemapEnabled: false },
});

export const DarkMobileActivity = meta.story({
  ...darkMobile,
  args: { data: summarisedRun, mode: "mobile", basemapEnabled: false },
});

/** An older server sends no date and no time: the card says what it has. */
export const OlderFeed = meta.story({
  ...desktop,
  args: { data: loopActivity, basemapEnabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Run")).toBeVisible();
    await expect(canvas.queryByText("Moving time")).toBeNull();
    await expect(canvas.queryByRole("slider")).toBeNull();
  },
});

export const MobileOlderFeed = meta.story({
  ...mobile,
  args: { data: loopActivity, mode: "mobile", basemapEnabled: false },
});

/** 8 m of climb must not look like a mountain, and an unknown climb is absent. */
export const FlatRun = meta.story({
  ...mobile,
  args: { data: flatRun, mode: "mobile", basemapEnabled: false },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.queryByText("Climb")).toBeNull();
    await expect(canvas.getByText("Elevation 1 to 7 m")).toBeVisible();
    const line = canvasElement.querySelector<SVGPathElement>(
      "[role='slider'] path[fill='none']",
    )!;
    const { height } = line.getBBox();
    await expect(height).toBeLessThan(30);
  },
});

/**
 * Altitude, heart rate and speed each have their own dropout. The line and the
 * profile break there, and the readout leaves the value out.
 */
export const GappyStreams = meta.story({
  ...desktop,
  args: { data: gappyStreamActivity, basemapEnabled: false },
});

/** The scale has the metric's name and unit. */
export const SwitchColorMetric = meta.story({
  ...desktop,
  args: { data: streamLoopActivity, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const pacePill = await canvas.findByRole("radio", { name: "Pace" });
    await expect(pacePill).toHaveAttribute("aria-checked", "true");

    const hrPill = canvas.getByRole("radio", { name: "Heart rate" });
    await userEvent.click(hrPill);

    await expect(hrPill).toHaveAttribute("aria-checked", "true");
    await expect(pacePill).toHaveAttribute("aria-checked", "false");
    await waitFor(async () => {
      const scaleLabels = [...canvasElement.querySelectorAll("span")]
        .map((el) => el.textContent ?? "")
        .filter((text) => /^\d+ bpm$/.test(text));
      await expect(scaleLabels).toHaveLength(2);
    });
  },
});

/** A tap on the profile keeps the point, also when the pointer has gone. */
export const TapKeepsThePoint = meta.story({
  ...mobile,
  args: { data: summarisedRun, mode: "mobile", basemapEnabled: false },
  play: async ({ canvas, canvasElement }) => {
    await expect(readout(canvasElement)).toMatch(/^Tap the map/);
    const strip = canvas.getByRole("slider", { name: /^Elevation profile/ });
    const box = strip.getBoundingClientRect();
    const at = {
      clientX: box.left + box.width / 4,
      clientY: box.top + box.height / 2,
      pointerId: 1,
      pointerType: "touch",
    };
    await fireEvent.pointerDown(strip, at);
    await fireEvent.pointerUp(strip, at);
    await fireEvent.pointerLeave(strip, at);
    await waitFor(() => expect(readout(canvasElement)).toMatch(/^2\.\d\d km/));
    // Every metric at once, not only the one that colours the line.
    for (const metric of ["Pace", "HR", "Elev"])
      await expect(readout(canvasElement)).toContain(metric);
    await expect(
      canvasElement.querySelector("[data-layer='scrub']"),
    ).not.toBeNull();
  },
});

/** The arrow keys walk along the route; Escape lets the point go. */
export const KeysMoveThePoint = meta.story({
  ...desktop,
  args: { data: summarisedRun, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const strip = canvas.getByRole("slider", { name: /^Elevation profile/ });
    strip.focus();
    await userEvent.keyboard("{PageUp}{ArrowRight}");
    await waitFor(() => expect(readout(canvasElement)).toMatch(/km/));
    const first = strip.getAttribute("aria-valuetext");
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(strip.getAttribute("aria-valuetext")).not.toBe(first),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(readout(canvasElement)).toMatch(/^Point at the map/),
    );
  },
});

/**
 * The grid without a wheel or a mouse: buttons, +/-, 0 and the arrow keys. The
 * viewBox shrinking below the 640-unit base frame is proof the view zoomed.
 */
export const GridZoomControls = meta.story({
  ...desktop,
  args: { data: loopActivity, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const map = canvas.getByRole("img", { name: /Harbour Loop/ });
    const width = () => viewWidth(canvasElement);
    const zoomIn = canvas.getByRole("button", { name: "Zoom in" });
    const zoomOut = canvas.getByRole("button", { name: "Zoom out" });
    const whole = () => canvas.queryByRole("button", { name: "Whole route" });

    // At the base frame only zoom-in is actionable, and nothing leads back.
    await expect(width()).toBe(640);
    await expect(zoomOut).toHaveAttribute("aria-disabled", "true");
    await expect(whole()).toBeNull();

    await userEvent.click(zoomIn);
    await waitFor(() => expect(width()).toBeLessThan(640));
    await expect(zoomOut).not.toHaveAttribute("aria-disabled");

    await userEvent.click(whole()!);
    await waitFor(() => expect(width()).toBe(640));
    await expect(whole()).toBeNull();

    // The focused SVG zooms via the + key and resets via 0, with no pointer.
    map.focus();
    await userEvent.keyboard("+");
    await waitFor(() => expect(width()).toBeLessThan(640));
    await userEvent.keyboard("0");
    await waitFor(() => expect(width()).toBe(640));
  },
});

/** An arrow-key pan is announced like a zoom, by the km now in view. */
export const KeyboardPanAnnounced = meta.story({
  ...desktop,
  args: { data: streamLoopActivity, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const map = canvas.getByRole("img", { name: /^Map of Harbour Tempo/ });
    const viewX = () => Number(map.getAttribute("viewBox")?.split(" ")[0]);
    const announced = () =>
      canvasElement.querySelector("[aria-live='polite']")?.textContent ?? "";

    map.focus();
    await userEvent.keyboard("++");
    await waitFor(() => expect(announced()).toMatch(/km of the route/));
    const afterZoom = announced();
    const xAfterZoom = viewX();

    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(viewX()).toBeGreaterThan(xAfterZoom));
    await waitFor(() => expect(announced()).not.toBe(afterZoom));
    await expect(announced()).toMatch(/km of the route/);
  },
});

export const NoGeometry = meta.story({
  ...desktop,
  args: { data: noGeometryActivity, basemapEnabled: false },
});

export const MobileNoGeometry = meta.story({
  ...mobile,
  args: { data: noGeometryActivity, mode: "mobile", basemapEnabled: false },
});

export const AnnotatedTrack = meta.story({
  ...desktop,
  args: { data: annotatedActivity, basemapEnabled: false },
});

export const MobileAnnotatedTrack = meta.story({
  ...mobile,
  args: { data: annotatedActivity, mode: "mobile", basemapEnabled: false },
});

/** A pointer on a diamond of the profile finds its name there. */
export const WaypointedTrack = meta.story({
  ...desktop,
  args: { data: waypointedActivity, basemapEnabled: false },
  play: async ({ canvas }) => {
    const strip = canvas.getByRole("slider", { name: /^Elevation profile/ });
    const marks = [...strip.querySelectorAll<HTMLElement>("[title]")];
    await expect(marks.length).toBeGreaterThan(0);
    strip.scrollIntoView({ block: "center" });
    for (const mark of marks) {
      const { left, top, width, height } = mark.getBoundingClientRect();
      const under = document.elementFromPoint(
        left + width / 2,
        top + height / 2,
      );
      await expect(under).toHaveAttribute("title", mark.title);
    }
  },
});

export const MobileWaypointedTrack = meta.story({
  ...mobile,
  args: { data: waypointedActivity, mode: "mobile", basemapEnabled: false },
});

/** The legend hides the pins on the track and on the profile together. */
export const ToggleWaypoints = meta.story({
  ...desktop,
  args: { data: waypointedActivity, basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const gelMarkers = () => [
      ...[...canvasElement.querySelectorAll("title")].filter(
        (el) => el.textContent === "Gel 1 · 0.5 km",
      ),
      ...canvasElement.querySelectorAll("[title='Gel 1 · 0.5 km']"),
    ];
    await waitFor(() => expect(gelMarkers()).toHaveLength(2));
    // The key names each kind of pin that the map has, in its own color.
    const kinds = ["Fuel", "Water", "Waypoint"];
    for (const kind of kinds)
      await expect(canvas.getByText(kind)).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: "Toggle Waypoints" }),
    );

    await waitFor(() => expect(gelMarkers()).toHaveLength(0));
    for (const kind of kinds) await expect(canvas.queryByText(kind)).toBeNull();
  },
});

export const Basemap = meta.story({
  ...desktop,
  ...stubBasemap,
  args: { data: summarisedRun },
});

export const DarkBasemap = meta.story({
  ...darkDesktop,
  ...stubBasemap,
  args: { data: summarisedRun },
});

/** The credit folds once the map is there, and a tap opens it again. */
export const MobileBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: summarisedRun, mode: "mobile" },
  play: async ({ canvasElement, userEvent }) => {
    const box = await credit(canvasElement);
    const map = canvasElement.querySelector(".maplibregl-map")!;
    const share = () => {
      const [a, b] = [box, map].map((el) => {
        const { width, height } = el.getBoundingClientRect();
        return width * height;
      });
      return a! / b!;
    };
    await waitFor(() => expect(share()).toBeLessThan(0.1), { timeout: 10_000 });
    await expect(within(box).queryByRole("link")).toBeNull();
    await userEvent.click(box.querySelector("summary")!);
    await waitFor(() =>
      expect(
        within(box).getByRole("link", { name: "OpenStreetMap" }),
      ).toBeVisible(),
    );
    await userEvent.click(box.querySelector("summary")!);
  },
});

/** After a zoom, "Whole route" gives the full line back. */
export const WholeRouteButton = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: summarisedRun, mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await credit(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: "Whole route" }),
    ).toBeNull();
    const map = canvasElement.querySelector<HTMLElement>(".maplibregl-canvas")!;
    // The credit folds when the style is in; before that no move counts.
    await waitFor(
      () =>
        expect(
          canvasElement.querySelector(".maplibregl-compact-show"),
        ).toBeNull(),
      { timeout: 10_000 },
    );
    await fireEvent.keyDown(map, { key: "=", keyCode: 187 });
    await waitFor(
      () =>
        expect(
          canvas.getByRole("button", { name: "Whole route" }),
        ).toBeVisible(),
      { timeout: 5000 },
    );
    await userEvent.click(canvas.getByRole("button", { name: "Whole route" }));
    await waitFor(
      () =>
        expect(
          canvas.queryByRole("button", { name: "Whole route" }),
        ).toBeNull(),
      { timeout: 5000 },
    );
  },
});

/** The map takes the height that is left, and one finger pans it. */
export const FullscreenPortrait = meta.story({
  ...fullscreenStory("portrait"),
  ...stubBasemap,
  args: { data: summarisedRun, mode: "mobile" },
});

/** On its side a phone has room for the map; the profile is under it. */
export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  ...stubBasemap,
  args: { data: summarisedRun, mode: "mobile" },
});

/** The side panel is short: the map has its half, and the key is under the fold. */
export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  ...stubBasemap,
  args: { data: summarisedRun, mode: "mobile" },
});

export const FullscreenGrid = meta.story({
  ...fullscreenStory("portrait"),
  args: { data: summarisedRun, mode: "mobile", basemapEnabled: false },
});

/** OpenFreeMap's own tiles, to look at: not a test, because it needs them. */
export const LiveBasemap = meta.story({
  ...mobile,
  tags: ["!test"],
  args: { data: summarisedRun, mode: "mobile" },
});

/** The model calls `set-viewport`, and the map frames that stretch. */
export const ModelDrivenViewport = meta.story({
  args: { data: streamLoopActivity, basemapEnabled: false },
  render: ({ data }) => (
    <ModelDriven
      tool="set-viewport"
      calls={[
        {
          id: "call-set-viewport",
          label: "call set-viewport",
          args: { fromKm: 1, toKm: 1.2 },
        },
        { id: "call-reset", label: "call reset", args: { reset: true } },
      ]}
    >
      {(app, registry) => (
        <RouteMap
          data={data}
          app={app}
          basemapEnabled={false}
          viewToolRegistry={registry}
        />
      )}
    </ModelDriven>
  ),
  play: async ({ canvasElement, userEvent }) => {
    const { said, button } = modelDrivenProbes(canvasElement);
    const width = () => viewWidth(canvasElement);
    const full = width();

    await userEvent.click(button("call-set-viewport"));
    // A ~200 m stretch of a 2.2 km loop: a small bounding box, so the frame
    // must genuinely shrink. (Half the loop would legitimately fill it.)
    await waitFor(() => expect(said()).toMatch(/Framed 1\.0.1\.2 km/));
    await expect(width()).toBeLessThan(full);

    await userEvent.click(button("call-reset"));
    await waitFor(() => expect(width()).toBe(full));
  },
});
