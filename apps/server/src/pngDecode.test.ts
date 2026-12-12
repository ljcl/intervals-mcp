import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng, paeth } from "./pngDecode";

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

interface PngSpec {
  width: number;
  height: number;
  colourType: number;
  bitDepth?: number;
  /** Raw (unfiltered) bytes of each row. */
  rows: number[][];
  /** The filter of each row (default none). */
  filters?: number[];
  palette?: number[];
  transparency?: number[];
  interlace?: number;
  /** Cut the inflated data short. */
  truncate?: boolean;
}

/** Bytes a pixel for the filters, as the PNG spec counts them. */
function filterBpp(spec: PngSpec): number {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[spec.colourType] ?? 1;
  return Math.max(1, (channels * (spec.bitDepth ?? 8)) / 8);
}

function makePng(spec: PngSpec): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, spec.width);
  view.setUint32(4, spec.height);
  header[8] = spec.bitDepth ?? 8;
  header[9] = spec.colourType;
  header[12] = spec.interlace ?? 0;
  const bpp = filterBpp(spec);
  const data: number[] = [];
  spec.rows.forEach((row, y) => {
    const type = spec.filters?.[y] ?? 0;
    const prev = y > 0 ? spec.rows[y - 1]! : null;
    data.push(type);
    row.forEach((value, i) => {
      const a = i >= bpp ? row[i - bpp]! : 0;
      const b = prev ? prev[i]! : 0;
      const c = prev && i >= bpp ? prev[i - bpp]! : 0;
      const predict = [0, a, b, (a + b) >> 1, paeth(a, b, c), 0][type] ?? 0;
      data.push((value - predict) & 0xff);
    });
  });
  const raw = Uint8Array.from(spec.truncate ? data.slice(0, 3) : data);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    ...(spec.palette ? [chunk("PLTE", Uint8Array.from(spec.palette))] : []),
    ...(spec.transparency
      ? [chunk("tRNS", Uint8Array.from(spec.transparency))]
      : []),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array()),
  ];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
}

const pixels = (bytes: Uint8Array) => [...decodePng(bytes)!.pixels];

describe("decodePng", () => {
  it("reads RGB through every filter", () => {
    const rows = [
      [10, 20, 30, 40, 50, 60, 70, 80, 90],
      [15, 25, 35, 200, 210, 220, 5, 6, 7],
      [255, 0, 128, 1, 2, 3, 250, 251, 252],
      [9, 8, 7, 6, 5, 4, 3, 2, 1],
      [100, 100, 100, 101, 99, 102, 0, 255, 0],
    ];
    const png = makePng({
      width: 3,
      height: 5,
      colourType: 2,
      rows,
      filters: [0, 1, 2, 3, 4],
    });
    const image = decodePng(png)!;
    expect(image.width).toBe(3);
    expect(image.height).toBe(5);
    expect([...image.pixels]).toEqual(rows.flat());
  });

  it("reads a palette, with tRNS alpha composited onto white", () => {
    const png = makePng({
      width: 3,
      height: 1,
      colourType: 3,
      rows: [[0, 1, 2]],
      palette: [255, 0, 0, 0, 0, 255, 0, 0, 0],
      transparency: [255, 0, 128],
    });
    expect(pixels(png)).toEqual([255, 0, 0, 255, 255, 255, 127, 127, 127]);
  });

  it("reads 1-bit greyscale and 4-bit palettes", () => {
    const grey = makePng({
      width: 3,
      height: 1,
      colourType: 0,
      bitDepth: 1,
      rows: [[0b10100000]],
    });
    expect(pixels(grey)).toEqual([255, 255, 255, 0, 0, 0, 255, 255, 255]);
    const palette = makePng({
      width: 2,
      height: 1,
      colourType: 3,
      bitDepth: 4,
      rows: [[0x10]],
      palette: [1, 2, 3, 4, 5, 6],
    });
    expect(pixels(palette)).toEqual([4, 5, 6, 1, 2, 3]);
  });

  it("reads greyscale with alpha and RGBA", () => {
    const greyAlpha = makePng({
      width: 2,
      height: 1,
      colourType: 4,
      rows: [[0, 255, 0, 0]],
      filters: [1],
    });
    expect(pixels(greyAlpha)).toEqual([0, 0, 0, 255, 255, 255]);
    const rgba = makePng({
      width: 1,
      height: 1,
      colourType: 6,
      rows: [[200, 100, 0, 255]],
    });
    expect(pixels(rgba)).toEqual([200, 100, 0]);
  });

  it("reads nothing it cannot read", () => {
    const rgb = { width: 1, height: 1, colourType: 2, rows: [[1, 2, 3]] };
    expect(decodePng(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodePng(makePng({ ...rgb, interlace: 1 }))).toBeNull();
    expect(decodePng(makePng({ ...rgb, bitDepth: 16 }))).toBeNull();
    expect(decodePng(makePng({ ...rgb, colourType: 5 }))).toBeNull();
    expect(decodePng(makePng({ ...rgb, filters: [5] }))).toBeNull();
    expect(
      decodePng(
        makePng({
          width: 4,
          height: 4,
          colourType: 2,
          rows: [[1, 2, 3]],
          truncate: true,
        }),
      ),
    ).toBeNull();
    expect(
      decodePng(makePng({ width: 1, height: 1, colourType: 3, rows: [[0]] })),
    ).toBeNull();
    // A cut-off file, and one whose deflate stream is corrupt.
    const whole = makePng(rgb);
    expect(decodePng(whole.subarray(0, 40))).toBeNull();
    const corrupt = Uint8Array.from(whole);
    corrupt.fill(0xff, 41, 50);
    expect(decodePng(corrupt)).toBeNull();
  });
});
