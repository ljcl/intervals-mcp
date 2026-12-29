/**
 * Static-markup assertions on the ARIA wiring (ljcl/strava-mcp#62): the SVG grid's
 * title/desc pair and the basemap view's visually-hidden narration. SSR
 * render — effects never run, so no MapLibre map is created — but the
 * module-level worker setup still needs the maplibre imports mocked, and
 * the theme hook (which reads `document`) a fixed theme.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { loopActivity } from "./__fixtures__/routes";
import { RouteMap } from "./RouteMap";

vi.mock("maplibre-gl", () => ({
  setWorkerUrl: vi.fn(),
}));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?bundled-raw", () => ({
  default: "",
}));
vi.mock("@modelcontextprotocol/ext-apps/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDocumentTheme: () => "light",
}));

describe("RouteMap accessibility wiring", () => {
  it("labels and describes the SVG grid view via title and desc", () => {
    const markup = renderToStaticMarkup(
      <RouteMap data={loopActivity} basemapEnabled={false} />,
    );
    const [, labelledBy] = markup.match(/aria-labelledby="([^"]+)"/) ?? [];
    const [, describedBy] = markup.match(/aria-describedby="([^"]+)"/) ?? [];
    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(markup).toContain(
      `<title id="${labelledBy}">Map of Harbour Loop, 8.23 kilometres</title>`,
    );
    expect(markup).toContain(
      `<desc id="${describedBy}">Map of Run activity &quot;Harbour Loop&quot;. 8.2 km with 96 m of climbing. A loop returning to its start,`,
    );
  });

  it("renders visually-hidden narration alongside the basemap canvas", () => {
    const markup = renderToStaticMarkup(
      <RouteMap data={loopActivity} basemapEnabled={true} />,
    );
    expect(markup).toMatch(
      /<span class="[^"]*hidden[^"]*">Map of Run activity &quot;Harbour Loop&quot;\./,
    );
  });

  it("announces camera moves through a polite live region in both views", () => {
    // set-viewport, reset and the user's own zoom are narrated on the
    // basemap too, not only on the grid (#53).
    for (const basemapEnabled of [true, false]) {
      const markup = renderToStaticMarkup(
        <RouteMap data={loopActivity} basemapEnabled={basemapEnabled} />,
      );
      expect(markup).toMatch(
        /<p class="[^"]*live[^"]*" aria-live="polite"><\/p>/,
      );
    }
  });

  it("marks a finish that is not at the start, also where the run is a loop", () => {
    const marathon = (finishKm: number) => {
      const markup = renderToStaticMarkup(
        <RouteMap
          data={{
            ...loopActivity,
            distance: 42_195,
            coordinates: [
              [0, 0],
              [0.06, 0.06],
              [0.06, -0.06],
              [finishKm / 111.32, 0],
            ],
          }}
          basemapEnabled={false}
        />,
      );
      expect(markup).toContain("A loop returning to its start,");
      return {
        ends: [...markup.matchAll(/<circle/g)].length,
        startAndFinish: markup.includes("Start and finish"),
      };
    };
    expect(marathon(0.8)).toEqual({ ends: 2, startAndFinish: false });
    expect(marathon(0.1)).toEqual({ ends: 1, startAndFinish: true });
  });

  it("labels and describes the elevation strip", () => {
    const withAltitude = {
      ...loopActivity,
      streams: {
        altitude: loopActivity.coordinates.map((_, i) => 10 + i),
        distance: loopActivity.coordinates.map((_, i) => i * 400),
      },
    };
    const markup = renderToStaticMarkup(
      <RouteMap data={withAltitude} basemapEnabled={false} />,
    );
    expect(markup).toContain('aria-label="Elevation profile of Harbour Loop"');
    const [, stripDescribedBy] =
      markup.match(
        /aria-label="Elevation profile[^"]*" aria-describedby="([^"]+)"/,
      ) ?? [];
    expect(stripDescribedBy).toBeTruthy();
    expect(markup).toContain(
      `<span id="${stripDescribedBy}">Elevation ranges from 10 m to ${10 + loopActivity.coordinates.length - 1} m over 8.2 km.</span>`,
    );
  });
});
