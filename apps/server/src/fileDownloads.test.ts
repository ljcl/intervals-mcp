import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDownloads,
  DOWNLOAD_PATH_PREFIX,
  DOWNLOAD_TTL_MS,
  handleDownload,
  MAX_DOWNLOADS,
  offerDownload,
} from "./fileDownloads";

const FILE = {
  fileName: "r7k2m9qx4a-v1.gpx",
  mimeType: "application/gpx+xml",
  text: '<?xml version="1.0"?><gpx><name>Café</name></gpx>',
};

const NOW = Date.parse("2026-12-12T00:00:00Z");

function get(url: string, method = "GET") {
  // The server sees the path only; the host in PUBLIC_URL is the tunnel's.
  const { pathname } = new URL(url);
  return handleDownload(
    new Request(`http://localhost:3000${pathname}`, { method }),
    NOW + 1000,
  );
}

beforeEach(() => {
  vi.stubEnv("PUBLIC_URL", "https://mcp.example.com/mcp");
});

afterEach(() => {
  vi.unstubAllEnvs();
  clearDownloads();
});

describe("offerDownload", () => {
  it("gives a link under PUBLIC_URL's origin with the file name, expiring in an hour", () => {
    const link = offerDownload(FILE, NOW)!;
    expect(link.url).toMatch(
      /^https:\/\/mcp\.example\.com\/downloads\/[\w-]{22}\/r7k2m9qx4a-v1\.gpx$/,
    );
    expect(link.expiresAt).toBe(new Date(NOW + DOWNLOAD_TTL_MS).toISOString());
  });

  it("gives a new id every time", () => {
    expect(offerDownload(FILE, NOW)!.url).not.toBe(
      offerDownload(FILE, NOW)!.url,
    );
  });

  it("gives no link when the server has no PUBLIC_URL", () => {
    vi.stubEnv("PUBLIC_URL", "");
    expect(offerDownload(FILE, NOW)).toBeNull();
  });

  it(`keeps at most ${MAX_DOWNLOADS} files, dropping the oldest`, async () => {
    const first = offerDownload(FILE, NOW)!;
    const second = offerDownload(FILE, NOW)!;
    for (let i = 2; i < MAX_DOWNLOADS; i++) offerDownload(FILE, NOW);
    expect(get(first.url).status).toBe(200);
    offerDownload(FILE, NOW);
    expect(get(first.url).status).toBe(404);
    expect(get(second.url).status).toBe(200);
  });
});

describe("handleDownload", () => {
  it("serves the file as an attachment with its MIME type and size", async () => {
    const link = offerDownload(FILE, NOW)!;
    const response = get(link.url);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/gpx+xml; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="r7k2m9qx4a-v1.gpx"',
    );
    expect(response.headers.get("content-length")).toBe(
      String(Buffer.byteLength(FILE.text)),
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe(FILE.text);
  });

  it("answers HEAD with the headers and no body", async () => {
    const link = offerDownload(FILE, NOW)!;
    const response = get(link.url, "HEAD");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(
      String(Buffer.byteLength(FILE.text)),
    );
    expect(await response.text()).toBe("");
  });

  it("refuses other methods with 405", () => {
    const link = offerDownload(FILE, NOW)!;
    const response = get(link.url, "POST");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
  });

  it("answers 404 after the link expires", async () => {
    const link = offerDownload(FILE, NOW)!;
    const { pathname } = new URL(link.url);
    const late = handleDownload(
      new Request(`http://localhost${pathname}`),
      NOW + DOWNLOAD_TTL_MS,
    );
    expect(late.status).toBe(404);
    expect(await late.text()).toMatch(/expired.*export-route/);
  });

  it("answers 404 for an unknown id, another file name or an extra segment", () => {
    const link = offerDownload(FILE, NOW)!;
    const id = new URL(link.url).pathname.split("/")[2]!;
    expect(get(`https://x${DOWNLOAD_PATH_PREFIX}`).status).toBe(404);
    expect(
      get(`https://x${DOWNLOAD_PATH_PREFIX}nope/r7k2m9qx4a-v1.gpx`).status,
    ).toBe(404);
    expect(get(`https://x${DOWNLOAD_PATH_PREFIX}${id}/other.gpx`).status).toBe(
      404,
    );
    expect(get(`https://x${DOWNLOAD_PATH_PREFIX}${id}`).status).toBe(404);
    expect(
      get(`https://x${DOWNLOAD_PATH_PREFIX}${id}/r7k2m9qx4a-v1.gpx/x`).status,
    ).toBe(404);
  });
});
