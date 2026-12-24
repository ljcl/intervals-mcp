/**
 * Open-Meteo's Air Quality API: hourly PM2.5, ozone and UV index for
 * `get-run-conditions` (#597), the only module that calls it. Read only while
 * AIR_QUALITY is on (`airQualityEnabled` in `config.ts`). A request carries
 * the coordinates that `intervalsClient.ts` rounded to 0.1 degrees and the
 * fields to return, and nothing about the athlete (docs/operations.md). The
 * coordinates are in the request URL, so no error message from here has it.
 */
import { z } from "zod";
import { CallCancelledError } from "./callScope";
import {
  FetchClient,
  HttpError,
  RateLimitError,
  RequestTimeoutError,
} from "./fetchClient";
import { type ForecastArea } from "./intervalsClient";
import { isValidTimeZone, nowLocal } from "./utils/localDate";

const AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
/** The global model is new every 12 hours, the European one every 24. */
const AIR_QUALITY_TTL_MS = 60 * 60_000;
/** The most the API gives. The model ends sooner: later hours are null. */
const FORECAST_DAYS = 7;

/** How long a failed request is remembered, so an outage is waited out once. */
const FAILURE_MEMORY_MS = 60_000;

/**
 * An answer takes about 0.3 s. Two 2 s attempts with at most 1 s between them
 * keep the longest wait of a tool call at 5 s.
 */
export const openMeteoApi = new FetchClient("", {
  timeoutMs: 2000,
  maxRetries: 1,
  baseDelayMs: 500,
  maxRetryAfterMs: 1000,
  cache: {
    ttlForPath: () => AIR_QUALITY_TTL_MS,
    maxEntries: 20,
    now: () => Date.now(),
  },
});

/** A field that is absent or of another form costs only its own values. */
const hourlyValues = z.array(z.number().nullable().catch(null)).catch([]);
const AirQualitySchema = z.object({
  /** The IANA zone of the coordinates. */
  timezone: z.string().refine(isValidTimeZone),
  hourly: z.object({
    /** Unix seconds. The API's own local labels ignore a clock change. */
    time: z.array(z.number().nonnegative().max(8.64e12)),
    pm2_5: hourlyValues,
    ozone: hourlyValues,
    uv_index: hourlyValues,
  }),
});

/** Hourly values, one entry per `time`: µg/m³, µg/m³ and the UV index. */
export interface HourlyAir {
  /** The IANA zone of `time`. It can name the place: never return or log it. */
  zone: string;
  /** Wall-clock hours in `zone`: "2031-03-04 09:00". */
  time: string[];
  pm2_5: (number | null)[];
  ozone: (number | null)[];
  uv_index: (number | null)[];
}

/** Why the read failed, as a clause for a warning. Never holds the URL. */
export class AirQualityUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "AirQualityUnavailableError";
  }
}

function failureReason(error: unknown): string {
  if (error instanceof RateLimitError)
    return "the Open-Meteo rate limit was reached";
  if (error instanceof HttpError)
    return `Open-Meteo answered HTTP ${error.response.status}`;
  if (error instanceof RequestTimeoutError)
    return "Open-Meteo did not answer in time";
  return "the request to Open-Meteo failed";
}

let lastFailure: { area: ForecastArea; reason: string; at: number } | null =
  null;

/** Forgets every answer and failure. A test seam with no production caller. */
export function forgetAirQuality(): void {
  openMeteoApi.clearResponseCache();
  lastFailure = null;
}

/** An answer with nothing to use must not stay in the cache for an hour. */
function unusable(reason: string): AirQualityUnavailableError {
  openMeteoApi.invalidateWritten(AIR_QUALITY_URL);
  return new AirQualityUnavailableError(reason);
}

/** The hourly forecast at `area`, from 00:00 today there. */
export async function getHourlyAir(area: ForecastArea): Promise<HourlyAir> {
  if (
    lastFailure?.area.lat === area.lat &&
    lastFailure.area.lon === area.lon &&
    Date.now() - lastFailure.at < FAILURE_MEMORY_MS
  )
    throw new AirQualityUnavailableError(lastFailure.reason);
  let data: unknown;
  try {
    ({ data } = await openMeteoApi.get<unknown>(AIR_QUALITY_URL, {
      params: {
        latitude: area.lat,
        longitude: area.lon,
        hourly: "pm2_5,ozone,uv_index",
        timezone: "auto",
        timeformat: "unixtime",
        forecast_days: FORECAST_DAYS,
      },
    }));
  } catch (error) {
    if (error instanceof CallCancelledError)
      throw new CallCancelledError("Reading the air quality", {
        cause: error.cause,
      });
    const reason = failureReason(error);
    lastFailure = { area, reason, at: Date.now() };
    throw new AirQualityUnavailableError(reason);
  }
  const parsed = AirQualitySchema.safeParse(data);
  if (!parsed.success)
    throw unusable("Open-Meteo answered in a form this server does not know");
  const { timezone: zone, hourly } = parsed.data;
  if (
    [hourly.pm2_5, hourly.ozone, hourly.uv_index].every((values) =>
      values.every((value) => value === null),
    )
  )
    throw unusable("Open-Meteo answered with no values");
  return {
    ...hourly,
    zone,
    time: hourly.time.map((at) => nowLocal(zone, new Date(at * 1000))),
  };
}
