import {
  HEAT_COLORS,
  HEAT_STEPS,
  type HeatBounds,
  type HeatLine,
  unpackHeatLine,
} from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  denseHeatmap,
  partialHeatmap,
  yearHeatmap,
} from "./__fixtures__/heatmap";
import {
  corridorsAt,
  heatFrame,
  heatNarration,
  heatStats,
  heatSubtitle,
  linesToGeoJson,
  noGpsText,
  pathData,
  pickLine,
  pickText,
  placeBounds,
  placeName,
  placeWords,
  scaleGradient,
} from "./heatmapLayers";

const line = (
  runs: number,
  path: Array<[number, number]>,
  latest = 0,
): HeatLine => ({ runs, latest, path });
/** 0.001 degrees of latitude is 111 m. */
const NORTH = line(1, [
  [0, 0],
  [0.01, 0],
]);
const EAST = line(9, [
  [0, 0],
  [0, 0.01],
]);

describe("pickLine", () => {
  it("picks the nearest line, at its nearest point between two samples", () => {
    const pick = pickLine([NORTH, EAST], [0.005, 0.0001], 50)!;
    expect(pick.index).toBe(0);
    expect(pick.point[0]).toBeCloseTo(0.005, 6);
    expect(pick.point[1]).toBeCloseTo(0, 6);
    expect(pick.offset_m).toBeCloseTo(11.1, 0);
  });

  it("gives a tie to the line with more runs, and nothing out of reach", () => {
    expect(pickLine([NORTH, EAST], [0, 0], 50)?.index).toBe(1);
    expect(pickLine([NORTH, EAST], [0.005, 0.005], 50)).toBeNull();
    expect(
      pickLine([NORTH, EAST], [0, 0], 50, (l) => l.runs === 1)?.index,
    ).toBe(0);
  });

  it("holds for a line that stands on one point", () => {
    const dot = line(1, [
      [0, 0],
      [0, 0],
    ]);
    expect(pickLine([dot], [0, 0.0001], 50)?.offset_m).toBeCloseTo(11.1, 0);
  });
});

describe("pickText", () => {
  it("names the runs, the latest one and the corridor", () => {
    const lines = yearHeatmap.lines.map(unpackHeatLine);
    const [place] = yearHeatmap.places;
    const pick = pickLine(
      lines,
      [place!.lat, place!.lng],
      200,
      (l) => l.runs === 44,
    )!;
    expect(corridorsAt(yearHeatmap.corridors, pick.point)).toEqual([
      "River path",
    ]);
    expect(pickText(yearHeatmap, lines, pick)).toBe(
      "44 runs here, latest 20 Dec 2026 (Sunday long run), on River path.",
    );
    expect(
      pickText({ ...yearHeatmap, latest: [], corridors: [] }, [NORTH], {
        ...pick,
        index: 0,
      }),
    ).toBe("1 run here.");
  });
});

describe("drawing", () => {
  it("gives MapLibre [lng, lat] and the step of each line", () => {
    const [feature] = linesToGeoJson([EAST]).features;
    expect(feature!.geometry.coordinates).toEqual([
      [0, 0],
      [0.01, 0],
    ]);
    expect(feature!.properties.step).toBe(4);
  });

  it("shows only the steps drawn in the scale, as hard bands", () => {
    expect(scaleGradient("light", 1, 2)).toBe(
      `linear-gradient(90deg, ${HEAT_COLORS.light[0]} 0% 50%, ${HEAT_COLORS.light[1]} 50% 100%)`,
    );
    expect(scaleGradient("dark", 1, 500).match(/#/g)).toHaveLength(
      HEAT_STEPS.length,
    );
  });

  it("frames bounds in the box and back", () => {
    const bounds: HeatBounds = [
      [-122.45, 37.75],
      [-122.43, 37.76],
    ];
    const frame = heatFrame(bounds, 1.5);
    const { viewBox } = frame;
    expect(viewBox.w / viewBox.h).toBeCloseTo(1.5, 6);
    for (const corner of [
      [37.75, -122.45],
      [37.76, -122.43],
    ] as Array<[number, number]>) {
      const [x, y] = frame.project(corner);
      expect(Math.abs(x)).toBeLessThan(viewBox.w / 2);
      expect(Math.abs(y)).toBeLessThan(viewBox.h / 2);
      const back = frame.unproject(x, y);
      expect(back[0]).toBeCloseTo(corner[0], 9);
      expect(back[1]).toBeCloseTo(corner[1], 9);
    }
    // North is up.
    expect(frame.project([37.76, -122.44])[1]).toBeLessThan(0);
    expect(pathData([[[37.755, -122.44]]], frame)).toBe("M0 0");
  });

  it("opens a place on about 1.2 km", () => {
    const [[west, south], [east, north]] = placeBounds({ lat: 60, lng: 10 });
    expect((north - south) * 111.195).toBeCloseTo(1.2, 2);
    expect((east - west) * 111.195 * 0.5).toBeCloseTo(1.2, 2);
  });
});

describe("text", () => {
  it("narrates the map", () => {
    expect(heatNarration(yearHeatmap)).toBe(
      "Map of 187 runs, 25 Dec 2025 to 24 Dec 2026: 2,104 km in all on 413 km of different paths. Most run: Mill River Path, 44 runs.",
    );
    expect(
      heatNarration({
        ...yearHeatmap,
        distinct_m: 41_260,
        places: [{ ...yearHeatmap.places[2]!, lat: 37.7, lng: -122.4 }],
      }),
    ).toMatch(
      /41\.3 km of.*Most run: Unnamed path near 37\.7, -122\.4, 21 runs\.$/,
    );
  });

  it("dates a map that is not the whole range from its first run", () => {
    expect(heatSubtitle(partialHeatmap)).toBe("8 Oct 2026 to 24 Dec 2026");
  });

  it("shows the runs without GPS only when there are some", () => {
    expect(noGpsText(yearHeatmap)).toBe("9 runs had no GPS and are not drawn.");
    expect(noGpsText({ ...yearHeatmap, no_gps: 1 })).toBe(
      "1 run had no GPS and is not drawn.",
    );
    expect(noGpsText({ ...yearHeatmap, no_gps: 0 })).toBeNull();
  });

  it("leads with the runs, the distance and the different paths", () => {
    expect(heatStats(yearHeatmap)).toEqual([
      { label: "Runs", value: "187" },
      { label: "Distance", value: "2,104", unit: "km" },
      { label: "Different paths", value: "413", unit: "km" },
    ]);
  });

  it("tells two places with no name apart in words only", () => {
    const place = { ...yearHeatmap.places[2]!, lat: 37.7, lng: -122.4 };
    expect(placeName(place)).toBe("Unnamed path");
    expect(placeWords(place)).toBe("Unnamed path near 37.7, -122.4");
    expect(placeWords({ ...place, name: "Mill Street" })).toBe("Mill Street");
  });
});

describe("the dense fixture", () => {
  it("is as big as the year the drawing time was measured for", () => {
    const points = denseHeatmap.lines.reduce(
      (sum, l) => sum + (l.length - 2) / 2,
      0,
    );
    expect(denseHeatmap.lines.length).toBeGreaterThan(2400);
    expect(points).toBeGreaterThan(9600);
  });
});
