/**
 * Short-lived download links for files a tool builds (export-route's GPX and
 * GeoJSON), for a client that cannot read MCP resources: it shows the URL,
 * and the athlete opens it in a browser.
 *
 * A link is a capability URL. Its random 128-bit id is the only secret, and
 * `/downloads/` is not behind MCP_AUTH_TOKEN, because a browser cannot send
 * an `Authorization` header and the bearer secret must never be in a URL
 * (#413). So a link gives only the one file, only for
 * {@link DOWNLOAD_TTL_MS}, and the files live in this process's memory: a
 * restart ends every link. The store holds at most {@link MAX_DOWNLOADS}
 * files and drops the oldest first. TTLs are on the wall clock.
 */
import { randomBytes } from "node:crypto";
import { getPublicBaseUrl } from "./config";

/** The path every download link starts with. */
export const DOWNLOAD_PATH_PREFIX = "/downloads/";
/** How long a download link works. */
export const DOWNLOAD_TTL_MS = 60 * 60 * 1000;
/** The most files kept at once (each export file is at most 32,000 characters). */
export const MAX_DOWNLOADS = 100;

export interface DownloadFile {
  /** Safe in a URL path and a header: letters, digits, `-` and `.` only. */
  fileName: string;
  mimeType: string;
  text: string;
}

interface StoredFile extends DownloadFile {
  expiresAt: number;
}

export interface DownloadLink {
  url: string;
  /** ISO 8601 time the link stops working. */
  expiresAt: string;
}

const files = new Map<string, StoredFile>();

function dropExpired(now: number): void {
  for (const [id, file] of files) {
    if (file.expiresAt <= now) files.delete(id);
  }
}

/**
 * Keeps `file` and gives the URL that downloads it, or null when the server
 * has no PUBLIC_URL, so it cannot say where clients reach it.
 */
export function offerDownload(
  file: DownloadFile,
  now = Date.now(),
): DownloadLink | null {
  const base = getPublicBaseUrl();
  if (!base) return null;
  dropExpired(now);
  // A Map iterates in insertion order, so the first key is the oldest file.
  while (files.size >= MAX_DOWNLOADS) {
    const oldest = files.keys().next().value;
    if (oldest === undefined) break;
    files.delete(oldest);
  }
  const id = randomBytes(16).toString("base64url");
  const expiresAt = now + DOWNLOAD_TTL_MS;
  files.set(id, { ...file, expiresAt });
  return {
    url: `${base}${DOWNLOAD_PATH_PREFIX}${id}/${encodeURIComponent(file.fileName)}`,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

const NOT_FOUND_TEXT =
  "This download link has expired or does not exist. Ask for the file again: export-route gives a new link.";

/** Answers a request under {@link DOWNLOAD_PATH_PREFIX}: the file, 404 or 405. */
export function handleDownload(req: Request, now = Date.now()): Response {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }
  const [id, name, ...extra] = new URL(req.url).pathname
    .slice(DOWNLOAD_PATH_PREFIX.length)
    .split("/");
  const file = id ? files.get(id) : undefined;
  if (
    !file ||
    file.expiresAt <= now ||
    extra.length > 0 ||
    name !== encodeURIComponent(file.fileName)
  ) {
    if (file && file.expiresAt <= now) files.delete(id!);
    return new Response(NOT_FOUND_TEXT, {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  return new Response(req.method === "HEAD" ? null : file.text, {
    status: 200,
    headers: {
      "Content-Type": `${file.mimeType}; charset=utf-8`,
      "Content-Length": String(Buffer.byteLength(file.text)),
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** Empties the store. Tests only. */
export function clearDownloads(): void {
  files.clear();
}
