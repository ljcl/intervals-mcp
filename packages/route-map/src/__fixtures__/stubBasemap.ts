/**
 * A basemap that needs no network: a story that spreads `stubBasemap` gets
 * this style in place of OpenFreeMap's, with streets and a park round the
 * places of the fixtures and a credit as long as the real one.
 */

const STYLES = "https://tiles.openfreemap.org/styles/";
const CREDIT =
  '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
/** Where the fixtures run, [lng, lat]. */
const CENTRES = [
  [-122.42, 37.77],
  [151.2, -33.86],
] as const;
const STREET_GAP = 0.004;
const STREETS = 30;

type Position = [number, number];

const streets: Position[][] = CENTRES.flatMap(([lng, lat]) => {
  const reach = STREETS * STREET_GAP;
  return Array.from({ length: 2 * STREETS + 1 }, (_, i) => {
    const off = (i - STREETS) * STREET_GAP;
    return [
      [
        [lng - reach, lat + off],
        [lng + reach, lat + off],
      ],
      [
        [lng + off, lat - reach],
        [lng + off, lat + reach],
      ],
    ] satisfies Position[][];
  }).flat();
});

const parks: Position[][] = CENTRES.map(([lng, lat]) => [
  [lng + 0.028, lat - 0.004],
  [lng + 0.044, lat - 0.004],
  [lng + 0.044, lat + 0.004],
  [lng + 0.028, lat + 0.004],
  [lng + 0.028, lat - 0.004],
]);

const feature = (type: "MultiLineString" | "MultiPolygon", at: unknown) => ({
  type: "Feature",
  properties: {},
  geometry: { type, coordinates: at },
});

function stubStyle(dark: boolean) {
  const [ground, street, park] = dark
    ? ["#1b1b1d", "#2c2c30", "#1f2a20"]
    : ["#f2efe9", "#ffffff", "#d5e8c8"];
  return {
    version: 8,
    sources: {
      streets: {
        type: "geojson",
        data: feature("MultiLineString", streets),
        attribution: CREDIT,
      },
      parks: {
        type: "geojson",
        data: feature(
          "MultiPolygon",
          parks.map((ring) => [ring]),
        ),
      },
    },
    layers: [
      {
        id: "ground",
        type: "background",
        paint: { "background-color": ground },
      },
      {
        id: "parks",
        type: "fill",
        source: "parks",
        paint: { "fill-color": park },
      },
      {
        id: "streets",
        type: "line",
        source: "streets",
        paint: { "line-color": street, "line-width": 3 },
      },
    ],
  };
}

export const stubBasemap = {
  beforeEach: () => {
    const real = window.fetch;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url.startsWith(STYLES)
        ? Promise.resolve(Response.json(stubStyle(url.endsWith("/dark"))))
        : real(input, init);
    };
    return () => {
      window.fetch = real;
    };
  },
};
