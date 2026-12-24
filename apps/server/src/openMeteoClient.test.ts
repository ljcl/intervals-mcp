import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallCancelledError } from "./callScope";
import {
  forgetAirQuality,
  getHourlyAir,
  openMeteoApi,
} from "./openMeteoClient";

const AREA = { lat: 12.3, lon: -45.7 };
const seconds = (utc: string) => Date.parse(utc) / 1000;
const BODY = {
  timezone: "UTC",
  hourly: {
    time: [seconds("2031-03-03T00:00Z")],
    pm2_5: [4.5],
    ozone: [60],
    uv_index: [null],
  },
};
const AIR = { ...BODY.hourly, zone: "UTC", time: ["2031-03-03 00:00"] };
const json = (body: unknown, status = 200) => Response.json(body, { status });

const fetched = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2031-03-03T07:00Z") });
  forgetAirQuality();
  fetched.mockReset().mockImplementation(async () => json(BODY));
  vi.stubGlobal("fetch", fetched);
  // The longest backoff.
  vi.spyOn(Math, "random").mockReturnValue(1);
  // Fake timers do not reach the real one.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException("late", "TimeoutError")),
      ms,
    );
    return controller.signal;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The error of a read that must fail, and how long it took. */
async function failedRead() {
  const start = Date.now();
  let took = 0;
  const read = getHourlyAir(AREA).then(
    () => null,
    (e: unknown) => {
      took = Date.now() - start;
      return e;
    },
  );
  await vi.runAllTimersAsync();
  return { error: await read, took };
}

describe("getHourlyAir", () => {
  it("sends only the rounded point and the fields, and keeps the answer", async () => {
    expect(await getHourlyAir(AREA)).toEqual(AIR);
    vi.advanceTimersByTime(59 * 60_000);
    await getHourlyAir(AREA);
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=12.3&longitude=-45.7&hourly=pm2_5%2Cozone%2Cuv_index&timezone=auto&timeformat=unixtime&forecast_days=7",
    );
    const headers = new Headers(init?.headers);
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("user-agent")).toBe(false);
    vi.advanceTimersByTime(60_000);
    await getHourlyAir(AREA);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it.each(["the connection", "the body"])(
    "gives up on %s that never answers within 5 s, and not again for a minute",
    async (part) => {
      fetched.mockImplementation((_url, init) => {
        const stalled = new Promise<never>((_, reject) => {
          init!.signal!.addEventListener("abort", () =>
            reject(init!.signal!.reason),
          );
        });
        if (part === "the connection") return stalled;
        const response = json(BODY);
        vi.spyOn(response, "text").mockReturnValue(stalled);
        return Promise.resolve(response);
      });
      const { error, took } = await failedRead();
      expect(error).toMatchObject({
        name: "AirQualityUnavailableError",
        message: "Open-Meteo did not answer in time",
      });
      expect(fetched).toHaveBeenCalledTimes(2);
      expect(took).toBeLessThanOrEqual(5000);

      fetched.mockImplementation(async () => json(BODY));
      expect(await failedRead()).toEqual({ error, took: 0 });
      expect(fetched).toHaveBeenCalledTimes(2);
      // Another point has its own answer.
      await getHourlyAir({ lat: 1, lon: AREA.lon });
      await getHourlyAir({ lat: AREA.lat, lon: 1 });
      vi.advanceTimersByTime(60_000);
      expect(await getHourlyAir(AREA)).toEqual(AIR);
    },
  );

  it("does not wait out a long Retry-After", async () => {
    fetched.mockImplementation(
      async () =>
        new Response("", { status: 429, headers: { "Retry-After": "2" } }),
    );
    const { error, took } = await failedRead();
    expect(String(error)).toContain("rate limit");
    expect(took).toBe(0);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an HTML page", () => new Response("<html></html>"), "in a form"],
    ["no hours", () => json({ timezone: "UTC", hourly: {} }), "in a form"],
    ["no zone", () => json({ hourly: BODY.hourly }), "in a form"],
    ["a bad zone", () => json({ ...BODY, timezone: "No/Zone" }), "in a form"],
    [
      "an impossible time",
      () => json({ ...BODY, hourly: { ...BODY.hourly, time: [1e20] } }),
      "in a form",
    ],
    [
      "only nulls",
      () =>
        json({
          ...BODY,
          hourly: { ...BODY.hourly, pm2_5: [null], ozone: [null] },
        }),
      "with no values",
    ],
  ])("does not keep an answer with %s", async (_, bad, reason) => {
    fetched.mockImplementationOnce(async () => bad());
    await expect(getHourlyAir(AREA)).rejects.toThrow(reason);
    expect(await getHourlyAir(AREA)).toEqual(AIR);
  });

  it("keeps the values that arrive when one field is absent or bad", async () => {
    const { time, pm2_5 } = BODY.hourly;
    fetched.mockImplementation(async () =>
      json({ ...BODY, hourly: { time, pm2_5, uv_index: ["high"] } }),
    );
    expect(await getHourlyAir(AREA)).toEqual({
      ...AIR,
      ozone: [],
      uv_index: [null],
    });
  });

  it("labels the hours by the clock of the place across a clock change", async () => {
    fetched.mockImplementation(async () =>
      json({
        timezone: "Europe/Paris",
        hourly: {
          ...BODY.hourly,
          time: ["2031-03-30T00:00Z", "2031-03-30T01:00Z"].map(seconds),
        },
      }),
    );
    expect((await getHourlyAir(AREA)).time).toEqual([
      "2031-03-30 01:00",
      "2031-03-30 03:00",
    ]);
  });

  it.each([
    [500, 2, "Open-Meteo answered HTTP 500"],
    [400, 1, "Open-Meteo answered HTTP 400"],
    [429, 2, "the Open-Meteo rate limit was reached"],
  ])(
    "HTTP %i takes %i attempts and gives a reason with no URL",
    async (status, attempts, reason) => {
      fetched.mockImplementation(async () => json({ error: true }, status));
      const { error } = await failedRead();
      expect(error).toMatchObject({
        name: "AirQualityUnavailableError",
        message: reason,
      });
      expect(fetched).toHaveBeenCalledTimes(attempts);
    },
  );

  it("names a network fault without the URL", async () => {
    fetched.mockRejectedValue(new Error("reset at latitude=12.3"));
    expect((await failedRead()).error).toMatchObject({
      message: "the request to Open-Meteo failed",
    });
  });

  it("passes a cancelled call on without the URL", async () => {
    vi.spyOn(openMeteoApi, "get").mockRejectedValue(
      new CallCancelledError("Request to https://x/?latitude=12.3"),
    );
    const error = await getHourlyAir(AREA).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CallCancelledError);
    expect(String(error)).not.toContain("12.3");
  });
});
