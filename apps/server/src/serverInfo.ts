import { SERVER_VERSION } from "./version";

/**
 * The server's icon: four bars, work and rest, on a rounded square (#416).
 * Hosts that draw a connector icon showed a placeholder without one.
 *
 * It is inline, not a URL: the server often has no public address
 * (`PUBLIC_URL` is optional), and a host may refuse to fetch an icon from a
 * different origin. Every result's `_meta` repeats the server info, so the
 * icon stays small; `serverInfo.test.ts` holds it under a budget.
 */
const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<rect width="64" height="64" rx="14" fill="#0f766e"/>' +
  '<g fill="#fff">' +
  '<rect x="12" y="14" width="7" height="36" rx="2"/>' +
  '<rect x="23" y="36" width="7" height="14" rx="2"/>' +
  '<rect x="34" y="14" width="7" height="36" rx="2"/>' +
  '<rect x="45" y="36" width="7" height="14" rx="2"/>' +
  "</g></svg>";

/** The icon as a `data:` URI, the form an MCP icon's `src` takes inline. */
export const SERVER_ICON_SRC = `data:image/svg+xml;base64,${Buffer.from(
  ICON_SVG,
).toString("base64")}`;

/**
 * The same icon as a 64 px PNG, 16 colours. Claude takes only an inline PNG or
 * JPEG of 64 to 128 px from `serverInfo`, and removes an SVG (#628).
 */
export const SERVER_ICON_PNG_SRC =
  "data:image/png;base64," +
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABABAMAAABYR2ztAAAAMFBMVEUPdm4Pdm4Pdm4Pdm4P" +
  "dm4Pdm4Pdm4Pdm4th4BLmJJpqaSHuralzMnD3dvh7u3///86p/hjAAAAEHRSTlMAJEltkrbb" +
  "////////////J6IGdAAAARVJREFUeNrt1rFKw1AUxvH//ZKC3YLgHh107SMI4l7BF1B8Bn0L" +
  "dxefoNDOdvEBBDOKg2ZWkOy1uQ4letMkR8SOOUs+OD9ybs5wiQPQ0V7CevmXhxxwQHTRbAP4" +
  "uwwE7rS9jztOQLCf0lE6B6ExnTVIETsYdYI4tECMotQCGinCrJF2bbCt1AZSYgP3fxCvngdn" +
  "/iZvRABVG3NjGjEACVSzghgA4zt70IONgjjEl8nb9XoM3zBIvi+LnxgCt7rT6rFf9d9AAQUe" +
  "fC0GYIqfsSh4r0UAd/XbiMLu+w2A3AalXm3woaUNMi3NGWUm7i3wiaqNtdcUUc66+4scwXPn" +
  "KcpbEPhJx7L8vIAI8I/D4VbL78H8CfgCdDdNUuDRcUAAAAAASUVORK5CYII=";

/** The repository README, the same `websiteUrl` server.json gives the registry. */
export const SERVER_WEBSITE_URL =
  "https://github.com/ljcl/intervals-mcp#readme";

/**
 * The implementation info `createServer` sends: in `server/discover`, on every
 * result's `_meta`, and in a 2025-era `initialize`.
 */
export const SERVER_INFO = {
  name: "Intervals Extra",
  title: "Intervals Extra (intervals.icu)",
  version: SERVER_VERSION,
  websiteUrl: SERVER_WEBSITE_URL,
  icons: [
    { src: SERVER_ICON_SRC, mimeType: "image/svg+xml", sizes: ["any"] },
    { src: SERVER_ICON_PNG_SRC, mimeType: "image/png", sizes: ["64x64"] },
  ],
};
