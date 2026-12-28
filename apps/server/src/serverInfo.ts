import { SERVER_VERSION } from "./version";

/**
 * The server's icon: four bars, work and rest, on a rounded square (#416), as
 * a 64 px PNG with 16 colours. Hosts that draw a connector icon showed a
 * placeholder without one.
 *
 * It is one inline PNG because Claude asks for that: PNG or JPEG, 64 to
 * 128 px. It removes an SVG and does not fetch a URL (#628). The server often
 * has no public address either (`PUBLIC_URL` is optional). Every result's
 * `_meta` repeats the server info, so the icon stays small;
 * `serverInfo.test.ts` holds it under a budget.
 */
export const SERVER_ICON_SRC =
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
  icons: [{ src: SERVER_ICON_SRC, mimeType: "image/png", sizes: ["64x64"] }],
};
