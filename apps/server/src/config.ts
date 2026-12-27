/**
 * intervals.icu connection settings. The only module that reads the
 * INTERVALS_* env vars, so tools and the HTTP layer never touch process.env
 * for credentials (envScaffolding.test.ts enforces this).
 *
 * Auth is a personal API key sent as HTTP Basic with the literal username
 * `API_KEY`. Athlete id `0` means "the key's own athlete".
 *
 * checkConfig() is the startup gate for the server's environment variables.
 * index.ts runs it first, so a bad value stops startup with a message that
 * names the variable, rather than failing later inside a tool call.
 *
 * getOrsApiKey(), getHomeStart() and getOsmExtractUrl() are the homes for the
 * route suggestion settings (ORS_API_KEY, HOME_START, OSM_EXTRACT_URL);
 * HOME_START and OSM_EXTRACT_URL are validated by checkConfig().
 * getStaticMapTiles() is the home for the picture's basemap tiles
 * (STATIC_MAP_TILE_URL, STATIC_MAP_ATTRIBUTION). trackIndexEnabled() is the
 * home for the track history switch (TRACK_INDEX), and airQualityEnabled() for
 * the Open-Meteo one (AIR_QUALITY).
 *
 * getTimeZone() is the one home for the zone every local date uses. It also
 * holds the athlete's zone that athleteTimeZone.ts reads from intervals.icu
 * at startup. The state lives here, so no caller changes and config.ts never
 * imports the client.
 */
import { type LatLng, parseLatLng } from "./mapAnchors";
import { isValidTimeZone } from "./utils/localDate";

export const DEFAULT_PORT = 3000;

const MIN_AUTH_TOKEN_LENGTH = 32;
const ATHLETE_ID_RE = /^(?:0|i?\d+)$/;
const PORT_RE = /^\d+$/;
const MAX_QUOTED_CHARS = 64;

export class MissingApiKeyError extends Error {
  constructor() {
    super(
      "INTERVALS_API_KEY is not set. Add your intervals.icu API key (Settings, Developer Settings) to the server environment and restart the server.",
    );
    this.name = "MissingApiKeyError";
  }
}

export function getIntervalsApiKey(): string {
  const key = process.env.INTERVALS_API_KEY?.trim();
  if (!key) throw new MissingApiKeyError();
  return key;
}

export function apiKeyConfigured(): boolean {
  return Boolean(process.env.INTERVALS_API_KEY?.trim());
}

/**
 * The OpenRouteService key for generated routes, or null when unset: route
 * suggestions then offer past runs only.
 */
export function getOrsApiKey(): string | null {
  return process.env.ORS_API_KEY?.trim() || null;
}

/** The usual run start from HOME_START ("lat,lng"), or null when unset or invalid. */
export function getHomeStart(): LatLng | null {
  const raw = process.env.HOME_START?.trim();
  return raw ? parseLatLng(raw) : null;
}

/** The .osm.pbf the OpenStreetMap index is built from (OSM_EXTRACT_URL), or null when unset or not an http(s) URL. */
export function getOsmExtractUrl(): string | null {
  const raw = process.env.OSM_EXTRACT_URL?.trim();
  return raw && isHttpUrl(raw) ? raw : null;
}

/**
 * Where clients reach this server, from PUBLIC_URL, for links the server
 * hands out (export-route's download link): its origin and path with a
 * trailing `/mcp` and slash taken off, so `https://host` and
 * `https://host/mcp` both give `https://host`. Null when PUBLIC_URL is
 * unset or not an http(s) URL.
 */
export function getPublicBaseUrl(): string | null {
  const raw = process.env.PUBLIC_URL?.trim();
  if (!raw || !isHttpUrl(raw)) return null;
  const url = new URL(raw);
  const path = url.pathname.replace(/\/+$/, "").replace(/\/mcp$/, "");
  return `${url.origin}${path}`;
}

/** The default basemap tiles of view-route-map's picture: OpenStreetMap's standard raster tiles. */
export const DEFAULT_STATIC_MAP_TILE_URL =
  "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_STATIC_MAP_ATTRIBUTION = "© OpenStreetMap contributors";
/** STATIC_MAP_TILE_URL values that turn the basemap off. */
const TILES_OFF = new Set(["none", "off"]);

export interface StaticMapTiles {
  /** An http(s) URL with {z}, {x} and {y}, of 256-pixel PNG tiles. */
  urlTemplate: string;
  /** The tiles' attribution, which the tool text names with the picture. */
  attribution: string;
}

function isTileTemplate(value: string): boolean {
  return (
    isHttpUrl(value) &&
    ["{z}", "{x}", "{y}"].every((part) => value.includes(part))
  );
}

/**
 * The raster tiles under view-route-map's picture (`mapTiles.ts`):
 * STATIC_MAP_TILE_URL, else OpenStreetMap's tiles, with
 * STATIC_MAP_ATTRIBUTION. Null when STATIC_MAP_TILE_URL is `none` or `off`,
 * or not a tile template (checkConfig stops startup for one): the picture
 * then has no basemap.
 */
export function getStaticMapTiles(): StaticMapTiles | null {
  const raw = process.env.STATIC_MAP_TILE_URL?.trim();
  if (raw && TILES_OFF.has(raw.toLowerCase())) return null;
  const urlTemplate = raw || DEFAULT_STATIC_MAP_TILE_URL;
  if (!isTileTemplate(urlTemplate)) return null;
  return {
    urlTemplate,
    attribution:
      process.env.STATIC_MAP_ATTRIBUTION?.trim() ||
      DEFAULT_STATIC_MAP_ATTRIBUTION,
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/** Where the route store keeps its files when DATA_DIR is unset (relative to the working directory). */
export const DEFAULT_DATA_DIR = "data";
/** Days a stored route is kept after it was last read or changed, when ROUTE_RETENTION_DAYS is unset. */
export const DEFAULT_ROUTE_RETENTION_DAYS = 30;
const MAX_ROUTE_RETENTION_DAYS = 3650;
const RETENTION_RE = /^\d+$/;

/**
 * The directory the server keeps its own files in (stored routes,
 * `routeStore.ts`; run tracks, `trackStore.ts`): DATA_DIR, else `./data`. The Docker image sets it to
 * `/data`, which docker-compose.yml mounts as a named volume.
 */
export function getDataDir(): string {
  return process.env.DATA_DIR?.trim() || DEFAULT_DATA_DIR;
}

function parseRetention(raw: string | undefined): number | null {
  const value = raw?.trim() ?? "";
  if (!value) return DEFAULT_ROUTE_RETENTION_DAYS;
  if (!RETENTION_RE.test(value)) return null;
  const days = Number(value);
  return days >= 1 && days <= MAX_ROUTE_RETENTION_DAYS ? days : null;
}

/**
 * Days an unused stored route is kept: ROUTE_RETENTION_DAYS, else
 * {@link DEFAULT_ROUTE_RETENTION_DAYS}. checkConfig rejects a bad value, so
 * the fallback here only covers a value changed after startup.
 */
export function getRouteRetentionDays(): number {
  return (
    parseRetention(process.env.ROUTE_RETENTION_DAYS) ??
    DEFAULT_ROUTE_RETENTION_DAYS
  );
}

/** An on/off variable: false when unset or blank, null when it is neither. */
function parseSwitch(raw: string | undefined): boolean | null {
  const value = raw?.trim().toLowerCase() ?? "";
  if (["on", "true", "1"].includes(value)) return true;
  return ["", "off", "false", "0"].includes(value) ? false : null;
}

/**
 * Whether the server keeps the track of every outdoor run on disk
 * (`trackStore.ts`): TRACK_INDEX. Off unless it is turned on, because the
 * files are a full location history.
 */
export function trackIndexEnabled(): boolean {
  return parseSwitch(process.env.TRACK_INDEX) ?? false;
}

/**
 * Whether get-run-conditions reads air quality and UV from Open-Meteo
 * (`openMeteoClient.ts`): AIR_QUALITY. Off unless it is turned on, because
 * each read sends the forecast location, rounded to 0.1 degrees.
 */
export function airQualityEnabled(): boolean {
  return parseSwitch(process.env.AIR_QUALITY) ?? false;
}

export function getIntervalsAthleteId(): string {
  return process.env.INTERVALS_ATHLETE_ID?.trim() || "0";
}

/** Where the zone came from: TZ, the athlete's setting, or the process. */
export type TimeZoneSource = "env" | "intervals.icu" | "fallback";

export interface TimeZoneSetting {
  zone: string;
  source: TimeZoneSource;
}

/**
 * The TZ value that means "not chosen". docker-compose.yml injects
 * `TZ=${TZ:-UTC}`, so an operator who never set TZ arrives with exactly this.
 * Any other zone, Etc/UTC included, is a choice; Etc/UTC pins UTC.
 */
const FOLLOW_ATHLETE_TZ = "UTC";

/** The athlete's zone from intervals.icu, or null until it is known. */
let athleteTimeZone: string | null = null;

/** The last TZ value checked, so a call does not build an Intl formatter. */
let tzMemo: { raw: string; valid: boolean } | null = null;

/**
 * The zone TZ chooses, or null when it chooses none: unset, blank or exactly
 * UTC. An invalid TZ is never returned; checkConfig stops startup for one.
 */
function explicitTimeZone(): string | null {
  const raw = process.env.TZ?.trim() ?? "";
  if (raw === "" || raw === FOLLOW_ATHLETE_TZ) return null;
  if (tzMemo?.raw !== raw) tzMemo = { raw, valid: isValidTimeZone(raw) };
  return tzMemo.valid ? raw : null;
}

/** True when TZ chooses no zone, so the athlete's zone should apply. */
export function timeZoneNeedsAthlete(): boolean {
  return explicitTimeZone() === null;
}

/**
 * Stores the athlete's zone from intervals.icu. Returns false, and keeps the
 * current state, for a zone Intl does not know. null clears the state (a test
 * seam). The zone is stored trimmed, as given, not canonicalised.
 */
export function setAthleteTimeZone(zone: string | null): boolean {
  if (zone === null) {
    athleteTimeZone = null;
    return true;
  }
  const trimmed = zone.trim();
  if (!isValidTimeZone(trimmed)) return false;
  athleteTimeZone = trimmed;
  return true;
}

/**
 * The process zone, or UTC when Intl cannot name a usable one. Node reports
 * undefined for a blank or invalid TZ, and `Etc/Unknown` (which Intl then
 * rejects) for an empty one. Bun reports UTC.
 */
function processTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isValidTimeZone(zone) ? zone : "UTC";
}

/**
 * The zone for local dates and where it came from: TZ when it chooses a
 * zone, else the athlete's intervals.icu zone, else the process zone.
 */
export function timeZoneSetting(): TimeZoneSetting {
  const env = explicitTimeZone();
  if (env) return { zone: env, source: "env" };
  if (athleteTimeZone)
    return { zone: athleteTimeZone, source: "intervals.icu" };
  return { zone: processTimeZone(), source: "fallback" };
}

/**
 * The one home for the IANA zone every local date uses ("today", default
 * date windows, the server instructions). See {@link timeZoneSetting}.
 */
export function getTimeZone(): string {
  return timeZoneSetting().zone;
}

export function basicAuthHeader(apiKey: string): string {
  return `Basic ${Buffer.from(`API_KEY:${apiKey}`).toString("base64")}`;
}

/**
 * A value for a message, quoted and cut to 64 characters. Never use it for
 * the API key or the auth token.
 */
function quoteValue(raw: string): string {
  const cut = raw.slice(0, MAX_QUOTED_CHARS);
  return `${JSON.stringify(cut)}${raw.length > MAX_QUOTED_CHARS ? "…" : ""}`;
}

/** The port, DEFAULT_PORT for a blank or unset value, or null when invalid. */
function parsePort(raw: string | undefined): number | null {
  const value = raw?.trim() ?? "";
  if (!value) return DEFAULT_PORT;
  if (!PORT_RE.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : null;
}

function portMessage(raw: string): string {
  return `PORT is ${quoteValue(raw)}. It must be a whole number from 1 to 65535; leave it unset for ${DEFAULT_PORT}.`;
}

/**
 * The port to listen on. Throws on a value checkConfig rejects, so it can
 * never return 0, which Bun treats as "pick a random port".
 */
export function getPort(): number {
  const port = parsePort(process.env.PORT);
  if (port === null) throw new Error(portMessage(process.env.PORT ?? ""));
  return port;
}

export interface ConfigCheck {
  errors: string[];
  warnings: string[];
}

/**
 * Checks every variable at once, so an operator sees all problems in one
 * start. An error stops startup; a warning only logs. No message contains
 * the API key or the auth token.
 */
export function checkConfig(): ConfigCheck {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!apiKeyConfigured()) errors.push(new MissingApiKeyError().message);

  const tz = process.env.TZ?.trim();
  if (tz && !isValidTimeZone(tz)) {
    errors.push(
      `TZ is ${quoteValue(tz)}, which is not a time zone this server knows. Use an IANA name such as Australia/Sydney, or leave TZ unset to use the athlete's time zone from intervals.icu.`,
    );
  }

  if (parsePort(process.env.PORT) === null) {
    errors.push(portMessage(process.env.PORT ?? ""));
  }

  const homeStart = process.env.HOME_START?.trim();
  if (homeStart && !parseLatLng(homeStart)) {
    errors.push(
      // The value is not quoted: a near-miss is still the athlete's home.
      `HOME_START is not "lat,lng" in decimal degrees, for example 37.79,-122.39; leave it unset to infer the usual start from recent runs.`,
    );
  }

  const osmUrl = process.env.OSM_EXTRACT_URL?.trim();
  if (osmUrl && !isHttpUrl(osmUrl)) {
    errors.push(
      `OSM_EXTRACT_URL is ${quoteValue(osmUrl)}, which is not an http(s) URL. Set it to an .osm.pbf download, for example https://download.bbbike.org/osm/bbbike/Sydney/Sydney.osm.pbf, or leave it unset.`,
    );
  } else if (osmUrl && !homeStart) {
    warnings.push(
      "OSM_EXTRACT_URL is set but HOME_START is not: the OpenStreetMap index keeps 25 km around HOME_START, so no index is built and road crossings are not counted.",
    );
  }

  const tileUrl = process.env.STATIC_MAP_TILE_URL?.trim();
  if (
    tileUrl &&
    !TILES_OFF.has(tileUrl.toLowerCase()) &&
    !isTileTemplate(tileUrl)
  ) {
    errors.push(
      `STATIC_MAP_TILE_URL is ${quoteValue(tileUrl)}. It must be an http(s) URL with {z}, {x} and {y}, for example ${DEFAULT_STATIC_MAP_TILE_URL}, or none for no basemap; leave it unset for OpenStreetMap's tiles.`,
    );
  }

  const retention = process.env.ROUTE_RETENTION_DAYS;
  if (parseRetention(retention) === null) {
    errors.push(
      `ROUTE_RETENTION_DAYS is ${quoteValue(retention ?? "")}. It must be a whole number of days from 1 to ${MAX_ROUTE_RETENTION_DAYS}; leave it unset for ${DEFAULT_ROUTE_RETENTION_DAYS}.`,
    );
  }

  for (const name of ["TRACK_INDEX", "AIR_QUALITY"]) {
    const value = process.env[name];
    if (parseSwitch(value) === null) {
      errors.push(
        `${name} is ${quoteValue(value ?? "")}. It must be on or off; leave it unset for off.`,
      );
    }
  }

  const athleteId = process.env.INTERVALS_ATHLETE_ID?.trim();
  if (athleteId && !ATHLETE_ID_RE.test(athleteId)) {
    errors.push(
      `INTERVALS_ATHLETE_ID is ${quoteValue(athleteId)}. It must be 0 (the API key's own athlete) or an athlete id such as i12345.`,
    );
  }

  const token = process.env.MCP_AUTH_TOKEN;
  if (token && token.trim() !== token) {
    errors.push(
      "MCP_AUTH_TOKEN starts or ends with whitespace. No client can send that in an Authorization header, so every /mcp request would get 401; remove the whitespace.",
    );
  } else if (token && token.length < MIN_AUTH_TOKEN_LENGTH) {
    warnings.push(
      `MCP_AUTH_TOKEN is ${token.length} characters. Use at least ${MIN_AUTH_TOKEN_LENGTH}, for example from openssl rand -hex 32.`,
    );
  }

  return { errors, warnings };
}
