/**
 * Reads a PNG into RGB pixels, for the basemap tiles under view-route-map's
 * picture (`mapTiles.ts`). It reads the non-interlaced PNGs tile servers
 * send: greyscale, RGB, palette, greyscale with alpha and RGBA, at 8 bits a
 * sample (and 1, 2 or 4 for greyscale and palette). Transparency is
 * composited onto white. Anything else reads as null, and the picture is
 * then drawn without a basemap. Pure: bytes in, pixels out (node:zlib for
 * the inflate).
 */
import { inflateSync } from "node:zlib";

export interface RgbImage {
  width: number;
  height: number;
  /** Three bytes (red, green, blue) a pixel, row by row. */
  pixels: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** Samples a pixel, by colour type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The largest image read, so a hostile tile cannot take the memory. */
const MAX_PIXELS = 4096 * 4096;

interface Header {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
}

/** The PNG Paeth predictor (shared with the encoder in `staticMap.ts`). */
export function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Undoes each row's filter in place; false when a filter type is unknown. */
function unfilter(
  data: Uint8Array,
  height: number,
  stride: number,
  bpp: number,
): boolean {
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1);
    const type = data[at]!;
    const row = at + 1;
    const prev = row - (stride + 1);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? data[row + i - bpp]! : 0;
      const b = y > 0 ? data[prev + i]! : 0;
      const c = y > 0 && i >= bpp ? data[prev + i - bpp]! : 0;
      let add: number;
      switch (type) {
        case 0:
          add = 0;
          break;
        case 1:
          add = a;
          break;
        case 2:
          add = b;
          break;
        case 3:
          add = (a + b) >> 1;
          break;
        case 4:
          add = paeth(a, b, c);
          break;
        default:
          return false;
      }
      data[row + i] = (data[row + i]! + add) & 0xff;
    }
  }
  return true;
}

function decode(bytes: Uint8Array): RgbImage | null {
  if (SIGNATURE.some((byte, i) => bytes[i] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: Header | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (body.length < length) return null;
    if (type === "IHDR") {
      const h = new DataView(body.buffer, body.byteOffset, body.byteLength);
      // Compression, filter method and interlace: only 0, 0 and 0 are read.
      if (body[10] !== 0 || body[11] !== 0 || body[12] !== 0) return null;
      header = {
        width: h.getUint32(0),
        height: h.getUint32(4),
        bitDepth: body[8]!,
        colourType: body[9]!,
      };
    } else if (type === "PLTE") palette = body;
    else if (type === "tRNS") transparency = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!header || idat.length === 0) return null;
  const { width, height, bitDepth, colourType } = header;
  const channels = CHANNELS[colourType];
  if (channels === undefined || width === 0 || height === 0) return null;
  if (width * height > MAX_PIXELS) return null;
  const subByte = colourType === 0 || colourType === 3;
  if (!(bitDepth === 8 || (subByte && [1, 2, 4].includes(bitDepth))))
    return null;
  if (colourType === 3 && !palette) return null;

  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const bpp = Math.max(1, (channels * bitDepth) / 8);
  const data = new Uint8Array(inflateSync(Buffer.concat(idat)));
  if (data.length < height * (stride + 1)) return null;
  if (!unfilter(data, height, stride, bpp)) return null;

  const max = (1 << bitDepth) - 1;
  const pixels = new Uint8Array(width * height * 3);
  const put = (p: number, r: number, g: number, b: number, alpha: number) => {
    const keep = alpha / 255;
    const white = 255 * (1 - keep);
    pixels[p] = Math.round(r * keep + white);
    pixels[p + 1] = Math.round(g * keep + white);
    pixels[p + 2] = Math.round(b * keep + white);
  };
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1) + 1;
    const sample = (i: number) => {
      if (bitDepth === 8) return data[row + i]!;
      const bit = i * bitDepth;
      return (data[row + (bit >> 3)]! >> (8 - bitDepth - (bit & 7))) & max;
    };
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3;
      if (colourType === 3) {
        const index = sample(x);
        const alpha = transparency?.[index] ?? 255;
        put(
          p,
          palette![index * 3] ?? 0,
          palette![index * 3 + 1] ?? 0,
          palette![index * 3 + 2] ?? 0,
          alpha,
        );
      } else if (colourType === 0) {
        const grey = Math.round((sample(x) * 255) / max);
        put(p, grey, grey, grey, 255);
      } else if (colourType === 4) {
        const grey = data[row + x * 2]!;
        put(p, grey, grey, grey, data[row + x * 2 + 1]!);
      } else {
        const at = row + x * channels;
        put(
          p,
          data[at]!,
          data[at + 1]!,
          data[at + 2]!,
          channels === 4 ? data[at + 3]! : 255,
        );
      }
    }
  }
  return { width, height, pixels };
}

/** The PNG's pixels on white, or null when it is not a PNG this reads. */
export function decodePng(bytes: Uint8Array): RgbImage | null {
  try {
    return decode(bytes);
  } catch {
    // A truncated or corrupt deflate stream.
    return null;
  }
}
