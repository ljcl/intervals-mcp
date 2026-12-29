import { afterEach, describe, expect, it, vi } from "vitest";
import { CallCancelledError, runInCallScope } from "./callScope";
import {
  describeRateLimit,
  FetchClient,
  HttpError,
  intervalsApi,
  intervalsCacheTtl,
  orsApi,
  orsCacheTtl,
  parseJsonWithLargeInts,
  parseRateLimitHeaders,
  RateLimitError,
  RequestTimeoutError,
  summarizeErrorBody,
} from "./fetchClient";

describe("HttpError", () => {
  it("creates error with correct message", () => {
    const error = new HttpError("HTTP 404: Not Found", {
      status: 404,
      statusText: "Not Found",
      data: "Resource not found",
    });

    expect(error.message).toBe("HTTP 404: Not Found");
  });

  it("has correct name property", () => {
    const error = new HttpError("Test error", {
      status: 500,
      statusText: "Internal Server Error",
      data: "Server error",
    });

    expect(error.name).toBe("HttpError");
  });

  it("stores response data correctly", () => {
    const error = new HttpError("HTTP 401: Unauthorized", {
      status: 401,
      statusText: "Unauthorized",
      data: '{"error": "Invalid token"}',
    });

    expect(error.response.status).toBe(401);
    expect(error.response.statusText).toBe("Unauthorized");
    expect(error.response.data).toBe('{"error": "Invalid token"}');
  });

  it("is an instance of Error", () => {
    const error = new HttpError("Test", {
      status: 400,
      statusText: "Bad Request",
      data: "",
    });

    expect(error).toBeInstanceOf(Error);
  });

  it("is an instance of HttpError", () => {
    const error = new HttpError("Test", {
      status: 400,
      statusText: "Bad Request",
      data: "",
    });

    expect(error).toBeInstanceOf(HttpError);
  });

  it("can be caught as Error", () => {
    const throwHttpError = () => {
      throw new HttpError("Test error", {
        status: 500,
        statusText: "Internal Server Error",
        data: "",
      });
    };

    expect(throwHttpError).toThrow(Error);
  });

  it("preserves stack trace", () => {
    const error = new HttpError("Test", {
      status: 400,
      statusText: "Bad Request",
      data: "",
    });

    expect(error.stack).toBeDefined();
  });
});

describe("parseJsonWithLargeInts", () => {
  it("preserves integers beyond MAX_SAFE_INTEGER as exact strings", () => {
    // A real-world Strava activity id, well past 2^53 - 1.
    const big = "3503400000123456789";
    const out = parseJsonWithLargeInts(`{"id":${big}}`) as { id: unknown };
    expect(out.id).toBe(big);
  });

  it("leaves safe integers as numbers", () => {
    const out = parseJsonWithLargeInts('{"id":18685903457}') as { id: unknown };
    expect(out.id).toBe(18685903457);
    expect(typeof out.id).toBe("number");
  });

  it("does not touch floats or non-integer numbers", () => {
    const out = parseJsonWithLargeInts('{"distance":5000.5,"grade":-1.2}') as {
      distance: unknown;
      grade: unknown;
    };
    expect(out.distance).toBe(5000.5);
    expect(out.grade).toBe(-1.2);
  });

  it("preserves oversized ids nested in arrays", () => {
    const out = parseJsonWithLargeInts(
      '{"segment_efforts":[{"id":3503400000123456789},{"id":42}]}',
    ) as { segment_efforts: Array<{ id: unknown }> };
    expect(out.segment_efforts[0]?.id).toBe("3503400000123456789");
    expect(out.segment_efforts[1]?.id).toBe(42);
  });

  it("preserves negative oversized integers", () => {
    const out = parseJsonWithLargeInts('{"id":-9007199254740993}') as {
      id: unknown;
    };
    expect(out.id).toBe("-9007199254740993");
  });
});

describe("parseRateLimitHeaders", () => {
  it("parses retry-after and ignores quota window headers", () => {
    const snapshot = parseRateLimitHeaders(
      new Headers({
        "x-ratelimit-limit": "100,1000",
        "x-ratelimit-usage": "42,512",
        "retry-after": "120",
      }),
    );

    expect(snapshot).toEqual({
      retryAfterSeconds: 120,
      observedAt: expect.any(Number),
    });
  });

  it("leaves retryAfterSeconds undefined when the header is absent", () => {
    const snapshot = parseRateLimitHeaders(new Headers());
    expect(snapshot.retryAfterSeconds).toBeUndefined();
  });

  it("reads an HTTP-date Retry-After as the seconds left, 0 once passed", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-21T07:27:00Z"));
      const at = (value: string) =>
        parseRateLimitHeaders(new Headers({ "retry-after": value }))
          .retryAfterSeconds;
      expect(at("Wed, 21 Oct 2026 07:28:00 GMT")).toBe(60);
      expect(at("Wed, 21 Oct 2026 07:26:00 GMT")).toBe(0);
      expect(at("soon")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("describeRateLimit", () => {
  it("gives provider-neutral guidance with no Retry-After", () => {
    // intervals.icu sends no rate-limit headers (docs/api-notes.md) and
    // paces itself, so there is no window reset to report.
    const message = describeRateLimit({ observedAt: Date.now() });

    expect(message).toBe("Rate limit reached; wait a few minutes and retry.");
  });

  it("appends the Retry-After when one was sent", () => {
    const message = describeRateLimit({
      retryAfterSeconds: 30,
      observedAt: Date.now(),
    });

    expect(message).toBe(
      "Rate limit reached; wait a few minutes and retry. Retry-After: 30s.",
    );
  });
});

function makeResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...init.headers,
    },
  });
}

/** A 200 whose body read fails with `error`, as a stalled or cut-off body does. */
function failingBodyResponse(error: unknown): Response {
  return new Response(
    new ReadableStream({
      pull(controller) {
        controller.error(error);
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const timeoutError = () =>
  new DOMException("The operation timed out.", "TimeoutError");

describe("summarizeErrorBody", () => {
  it("returns an empty string for an empty body", () => {
    expect(summarizeErrorBody("  \n ")).toBe("");
  });

  it("reduces an HTML page to its title", () => {
    const page = `<!DOCTYPE html>
<html lang="en-US"><head>
  <TITLE>
    intervals.icu | 522: Connection timed out
  </TITLE>
  <style>${"body{}".repeat(1000)}</style>
</head><body><h1>Connection timed out</h1></body></html>`;
    expect(summarizeErrorBody(page, "text/html; charset=UTF-8")).toBe(
      'HTML error page "intervals.icu | 522: Connection timed out"',
    );
  });

  it("recognises HTML by its opening tag when the content type is missing", () => {
    expect(
      summarizeErrorBody("<html><head><title>Just a moment...</title></head>"),
    ).toBe('HTML error page "Just a moment..."');
  });

  it("names an HTML page without a title without quoting its markup", () => {
    const summary = summarizeErrorBody(
      `<html><body><h1>Whitelabel Error Page</h1>${"<p>x</p>".repeat(500)}</body></html>`,
      "text/html",
    );
    expect(summary).toBe("HTML error page");
  });

  it("cuts a long non-HTML body to one line of about 200 characters", () => {
    const summary = summarizeErrorBody(`line one\n\n${"y".repeat(5000)}`);
    expect(summary.startsWith("line one yyy")).toBe(true);
    expect(summary.endsWith("…")).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(201);
    expect(summary).not.toContain("\n");
  });

  it("keeps a body of exactly 200 characters whole, with no ellipsis", () => {
    expect(summarizeErrorBody("y".repeat(200))).toBe("y".repeat(200));
    expect(summarizeErrorBody("y".repeat(201))).toBe(`${"y".repeat(200)}…`);
  });

  it("leaves a short JSON body as it is", () => {
    expect(
      summarizeErrorBody(
        '{"status":404,"error":"Not Found"}',
        "application/json",
      ),
    ).toBe('{"status":404,"error":"Not Found"}');
  });
});

describe("FetchClient retry and rate-limit behaviour", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // No real waiting; tiny base delay keeps jitter math harmless.
  const newClient = () =>
    new FetchClient("https://example.test", {
      maxRetries: 2,
      baseDelayMs: 1,
      sleep: async () => {},
    });

  it("captures Retry-After after a successful request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        makeResponse('{"ok":true}', { headers: { "retry-after": "5" } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();
    await client.get("/thing");

    expect(client.getRateLimitSnapshot()).toMatchObject({
      retryAfterSeconds: 5,
    });
  });

  it("stores no snapshot from quota window headers alone", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        makeResponse('{"ok":true}', {
          headers: {
            "x-ratelimit-limit": "100,1000",
            "x-ratelimit-usage": "10,200",
          },
        }),
      ),
    );

    const client = newClient();
    await client.get("/thing");

    expect(client.getRateLimitSnapshot()).toBeNull();
  });

  it("keeps the snapshot null when a response carries no rate-limit headers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeResponse('{"ok":true}')),
    );

    const client = newClient();
    await client.get("/thing");

    expect(client.getRateLimitSnapshot()).toBeNull();
  });

  it("keeps an earlier snapshot when a later response carries no headers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeResponse("{}", { headers: { "retry-after": "5" } }),
      )
      .mockResolvedValueOnce(makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();
    await client.get("/one");
    const first = client.getRateLimitSnapshot();
    await client.get("/two");

    expect(first?.retryAfterSeconds).toBe(5);
    expect(client.getRateLimitSnapshot()).toBe(first);
  });

  it("stores a snapshot from a 503 that carries only Retry-After", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        makeResponse("busy", {
          status: 503,
          headers: { "retry-after": "7" },
        }),
      ),
    );

    const client = newClient();
    await client.put("/thing", {}).catch(() => {});

    expect(client.getRateLimitSnapshot()).toMatchObject({
      retryAfterSeconds: 7,
    });
  });

  it("still throws a RateLimitError for a header-less 429 and stores no snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(async () =>
          makeResponse("slow down", { status: 429 }),
        ),
    );

    const client = newClient();
    const error = await client.get("/thing").catch((e) => e);

    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.rateLimit).not.toBeNull();
    expect(error.rateLimit.retryAfterSeconds).toBeUndefined();
    expect(error.message).toBe(
      "Rate limit reached; wait a few minutes and retry.",
    );
    expect(client.getRateLimitSnapshot()).toBeNull();
  });

  it("honours Retry-After on a 429 and retries to success", async () => {
    const sleeps: number[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeResponse("rate limited", {
          status: 429,
          headers: {
            "retry-after": "2",
          },
        }),
      )
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    const result = await client.get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Waited exactly the Retry-After window (2s) before retrying.
    expect(sleeps).toEqual([2000]);
  });

  it("waits until an HTTP-date Retry-After on a 429", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-21T07:27:57Z"));
    const sleeps: number[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeResponse("rate limited", {
          status: 429,
          headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" },
        }),
      )
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    try {
      const result = await client.get<{ ok: boolean }>("/thing");
      expect(result.data.ok).toBe(true);
      expect(sleeps).toEqual([3000]);
      expect(client.getRateLimitSnapshot()?.retryAfterSeconds).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws a structured RateLimitError once retries are exhausted", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      makeResponse("rate limited", {
        status: 429,
        headers: {
          "retry-after": "1",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();

    await expect(client.get("/thing")).rejects.toMatchObject({
      name: "RateLimitError",
      retryAfterSeconds: 1,
    });
    // Initial attempt + 2 retries.
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const err = await client.get("/thing").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.message).toBe(
      "Rate limit reached; wait a few minutes and retry. Retry-After: 1s.",
    );
    expect(err.rateLimit.retryAfterSeconds).toBe(1);
  });

  it("does not wait out a Retry-After that exceeds the cap", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeResponse("rate limited", {
        status: 429,
        headers: { "retry-after": "900" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      maxRetryAfterMs: 15000,
      sleep: async () => {},
    });

    await expect(client.get("/thing")).rejects.toBeInstanceOf(RateLimitError);
    // 900s far exceeds the 15s cap, so no retry is attempted.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries transient 5xx errors on GET and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse("boom", { status: 503 }))
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();
    const result = await client.get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries network faults on GET and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();
    const result = await client.get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up on a transient error after exhausting retries", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("boom", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();

    await expect(client.get("/thing")).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([520, 521, 522, 523, 524])(
    "retries Cloudflare's %i on GET like a 502 (#52)",
    async (status) => {
      const fetchMock = vi
        .fn()
        .mockImplementation(async () => makeResponse("", { status }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(newClient().get("/thing")).rejects.toBeInstanceOf(HttpError);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    },
  );

  it("does not retry a Cloudflare 522 on a write", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeResponse("", { status: 522 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(newClient().put("/thing", { a: 1 })).rejects.toBeInstanceOf(
      HttpError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("puts a summary of an HTML error page in the message and keeps the raw page on the response", async () => {
    const page = `<!DOCTYPE html><html><head><title>intervals.icu | 503: Service Unavailable</title></head><body>${"<div>filler</div>".repeat(400)}</body></html>`;
    expect(page.length).toBeGreaterThan(6000);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        makeResponse(page, {
          status: 503,
          headers: { "content-type": "text/html; charset=UTF-8" },
        }),
      ),
    );

    const error = await newClient()
      .get("/thing")
      .catch((e) => e);

    expect(error).toBeInstanceOf(HttpError);
    expect(error.message).toBe(
      'HTTP 503: HTML error page "intervals.icu | 503: Service Unavailable"',
    );
    expect(error.response).toMatchObject({
      status: 503,
      data: page,
      contentType: "text/html; charset=UTF-8",
      cloudflareChallenge: false,
    });
  });

  it("falls back to the status text when the error body is empty", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("", { status: 404, statusText: "Not Found" }),
        ),
    );

    const error = await newClient()
      .get("/thing")
      .catch((e) => e);
    expect(error.message).toBe("HTTP 404: Not Found");
  });

  it("flags a Cloudflare challenge from the cf-mitigated header (#52)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        makeResponse(
          "<html><head><title>Just a moment...</title></head></html>",
          {
            status: 403,
            headers: {
              "content-type": "text/html",
              "cf-mitigated": "challenge",
            },
          },
        ),
      ),
    );

    const error = await newClient()
      .get("/thing")
      .catch((e) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.response.status).toBe(403);
    expect(error.response.cloudflareChallenge).toBe(true);
  });

  it("does not retry writes on a transient 5xx", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeResponse("boom", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();

    await expect(client.put("/thing", { a: 1 })).rejects.toBeInstanceOf(
      HttpError,
    );
    // No retry for a PUT — a single attempt only.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry writes on a 429", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeResponse("rate limited", {
        status: 429,
        headers: { "retry-after": "1" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();

    await expect(client.post("/thing", { a: 1 })).rejects.toBeInstanceOf(
      RateLimitError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends an AbortSignal on every attempt", async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    await newClient().get("/thing");

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("retries a timed-out GET and then succeeds", async () => {
    const timeout = new DOMException(
      "The operation timed out.",
      "TimeoutError",
    );
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const result = await newClient().get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // A fresh deadline per attempt, not one shared budget across the call.
    const first = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const second = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(second.signal).not.toBe(first.signal);
  });

  it("surfaces a RequestTimeoutError once a GET exhausts its retries", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(
        new DOMException("The operation timed out.", "TimeoutError"),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      baseDelayMs: 1,
      timeoutMs: 1234,
      sleep: async () => {},
    });

    const error = await client.get("/thing").catch((e) => e);
    expect(error).toBeInstanceOf(RequestTimeoutError);
    expect(error.timeoutMs).toBe(1234);
    expect(error.message).toContain("timed out after 1234ms");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry a timed-out write", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(
        new DOMException("The operation timed out.", "TimeoutError"),
      );
    vi.stubGlobal("fetch", fetchMock);

    // A POST may have mutated state before the deadline, so it is never resent.
    await expect(newClient().post("/thing", { a: 1 })).rejects.toBeInstanceOf(
      RequestTimeoutError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a GET whose body read times out, then succeeds (#52)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failingBodyResponse(timeoutError()))
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const result = await newClient().get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces a body-read timeout as a RequestTimeoutError once a GET exhausts its retries", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => failingBodyResponse(timeoutError()));
    vi.stubGlobal("fetch", fetchMock);

    const error = await newClient()
      .get("/thing")
      .catch((e) => e);

    expect(error).toBeInstanceOf(RequestTimeoutError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry a write whose body read times out, and reports a timeout", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => failingBodyResponse(timeoutError()));
    vi.stubGlobal("fetch", fetchMock);

    await expect(newClient().put("/thing", { a: 1 })).rejects.toBeInstanceOf(
      RequestTimeoutError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a GET whose body is cut off mid-read", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failingBodyResponse(new Error("ECONNRESET")))
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const result = await newClient().get<{ ok: boolean }>("/thing");

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves a plain network fault as-is once retries are exhausted", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    vi.stubGlobal("fetch", fetchMock);

    const error = await newClient()
      .get("/thing")
      .catch((e) => e);
    expect(error).not.toBeInstanceOf(RequestTimeoutError);
    expect(error.message).toBe("ECONNRESET");
  });

  it("does not retry a non-transient 4xx", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeResponse("not found", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient();

    await expect(client.get("/thing")).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("FetchClient response cache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // A cacheable path + an uncacheable one, plus an injectable clock for expiry
  // and an optional byte budget.
  const newCachingClient = (now: () => number = () => 0, maxBytes?: number) =>
    new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: {
        ttlForPath: (path) => (path.startsWith("/activities/") ? 1000 : null),
        now,
        maxBytes,
      },
    });

  it("serves a repeat cacheable GET from cache (hit) without re-fetching", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"id":1,"name":"first"}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const a = await client.get<{ name: string }>("/activities/1");
    const b = await client.get<{ name: string }>("/activities/1");

    expect(a.data.name).toBe("first");
    expect(b.data.name).toBe("first");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache paths the policy declines (miss every time)", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get("/athlete/activities");
    await client.get("/athlete/activities");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("distinguishes cache entries by query string", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get("/activities/1/streams/heartrate");
    await client.get("/activities/1/streams/heartrate");
    await client.get("/activities/1/streams/watts");

    // Two distinct URLs => two fetches; the repeat of the first is cached.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("re-fetches once the TTL has expired", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    let time = 0;
    const client = newCachingClient(() => time);
    await client.get("/activities/1");
    time = 1000; // reach the TTL boundary
    await client.get("/activities/1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([429, 503])(
    "noRetry fails a %i on its only attempt",
    async (status) => {
      const fetchMock = vi
        .fn()
        .mockImplementation(async () => makeResponse("", { status }));
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        newCachingClient().get("/activities/1", {
          skipCache: true,
          noRetry: true,
        }),
      ).rejects.toBeInstanceOf(HttpError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("skipCache bypasses both reading and writing the cache", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    // Warm the cache, then a skipCache read must still hit the network...
    await client.get("/activities/1");
    await client.get("/activities/1", { skipCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("invalidates cached reads under a written resource path", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    // Cache the detail and a sub-resource stream.
    await client.get("/activities/1");
    await client.get("/activities/1/streams/heartrate");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // A write to the activity drops both cached reads.
    await client.put("/activities/1", { name: "renamed" });

    await client.get("/activities/1");
    await client.get("/activities/1/streams/heartrate");
    // 2 initial + 1 write + 2 re-fetches after invalidation.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("does not invalidate sibling resources on a write (path boundary)", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get("/activities/12"); // sibling of /activities/1
    await client.put("/activities/1", { name: "x" });
    await client.get("/activities/12"); // still cached

    // 1 initial GET + 1 write; the second GET is a cache hit (no extra fetch).
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("invalidates a parent resource when a sub-resource is written", async () => {
    // ljcl/strava-mcp#238: a PUT to a sub-resource flips a field on the parent. A
    // descendants-only rule left the cached parent claiming the pre-write
    // value for its whole TTL.
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"id":"i55"}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: { ttlForPath: intervalsCacheTtl },
    });

    await client.get("/activity/i55");
    await client.put("/activity/i55/intervals", { note: "edited" });
    await client.get("/activity/i55");

    // 1 initial GET + 1 write + 1 re-fetch: the write dropped the parent.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("serves a repeated activity-listing page from cache (one upstream fetch per pair, ljcl/strava-mcp#329)", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("[]"));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: { ttlForPath: intervalsCacheTtl },
    });

    // The same calendar-date window a view-/get-…-data pair builds seconds
    // apart (server.ts's handlers build `oldest`/`newest` from `todayLocal`,
    // already identical for calls that land the same day).
    const params = { oldest: "2026-08-01", newest: "2026-08-19" };
    await client.get("/athlete/0/activities", { params });
    await client.get("/athlete/0/activities", { params });
    // A different window is a different key and still fetches.
    await client.get("/athlete/0/activities", {
      params: { ...params, newest: "2026-08-20" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not invalidate an unrelated ancestor branch on a write", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get("/activities/1");
    // /activities/12 is not an ancestor of /activities/1 despite the prefix.
    await client.put("/activities/12/kudos", { ok: true });
    await client.get("/activities/1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("clearResponseCache() forces the next read to re-fetch", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get("/activities/1");
    client.clearResponseCache();
    await client.get("/activities/1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("evicts the least-recently-used response once the byte budget is spent (#71)", async () => {
    // Each body is 10 characters: '{"id":"1"}'.
    const fetchMock = vi.fn(async (url: string) =>
      makeResponse(`{"id":"${url.slice(-1)}"}`),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient(() => 0, 25);
    await client.get("/activities/1");
    await client.get("/activities/2");
    await client.get("/activities/3");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Two bodies fit in 25; the third evicted the first.
    expect((await client.get("/activities/2")).data).toEqual({ id: "2" });
    expect((await client.get("/activities/3")).data).toEqual({ id: "3" });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    expect((await client.get("/activities/1")).data).toEqual({ id: "1" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("serves and coalesces a response bigger than the whole budget, but does not cache it (#71)", async () => {
    const body = JSON.stringify({ pad: "x".repeat(90) });
    expect(body).toHaveLength(100);
    const fetchMock = vi.fn(async (url: string) =>
      makeResponse(url.endsWith("/small") ? '{"id":"s"}' : body),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient(() => 0, 50);
    await client.get("/activities/small");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await client.get("/activities/1");
    await client.get("/activities/1");
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [a, b] = await Promise.all([
      client.get<{ pad: string }>("/activities/2"),
      client.get<{ pad: string }>("/activities/2"),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(a.data.pad).toHaveLength(90);
    expect(b.data.pad).toHaveLength(90);

    // The oversized responses did not evict the small one.
    expect((await client.get("/activities/small")).data).toEqual({ id: "s" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("keeps cache TTLs on the wall clock by default (#71)", async () => {
    let wall = 1_000_000;
    // Before construction: the cache captures its clock then.
    vi.spyOn(Date, "now").mockImplementation(() => wall);
    const fetchMock = vi.fn(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: {
        ttlForPath: (path) => (path.startsWith("/activities/") ? 1000 : null),
      },
    });
    await client.get("/activities/1");
    wall += 1001;
    await client.get("/activities/1");

    // A host suspend moves the wall clock, not the monotonic one; the entry
    // must still expire.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

/** A fetch whose response the test releases by hand, to sequence races. */
function deferredResponse(): {
  promise: Promise<Response>;
  resolve: (response: Response) => void;
} {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Lets already-started requests reach their `fetch` call before we continue. */
const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 0));

type Payload = { id: number; tags: string[] };

describe("FetchClient response cache hand-out immutability (ljcl/strava-mcp#357)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const newCachingClient = () =>
    new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: {
        ttlForPath: (path) => (path.startsWith("/activities/") ? 1000 : null),
      },
    });

  it("hands out a clone on a hit, so mutating one result cannot poison the next", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"id":1,"tags":["a"]}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await client.get<Payload>("/activities/1"); // miss: populates
    const hit = await client.get<Payload>("/activities/1");
    hit.data.tags.push("mutated");
    hit.data.id = 999;

    const next = await client.get<Payload>("/activities/1");
    expect(next.data).toEqual({ id: 1, tags: ["a"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("hands out a clone on a miss, so the first caller cannot poison later hits", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"id":1,"tags":["a"]}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const miss = await client.get<Payload>("/activities/1");
    miss.data.tags.push("mutated");
    miss.data.id = 999;

    const hit = await client.get<Payload>("/activities/1");
    expect(hit.data).toEqual({ id: 1, tags: ["a"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps a text body intact across the clone", async () => {
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response("<gpx/>", {
          status: 200,
          headers: { "content-type": "application/gpx+xml" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const a = await client.get<string>("/activities/1", {
      responseType: "text",
    });
    const b = await client.get<string>("/activities/1", {
      responseType: "text",
    });
    expect(a.data).toBe("<gpx/>");
    expect(b.data).toBe("<gpx/>");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads a bytes body unchanged, and a hit gets its own copy", async () => {
    // Not valid UTF-8: a text read would replace these bytes.
    const bytes = new Uint8Array([0x0e, 0x10, 0xff, 0xfe, 0x80, 0x2e]);
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(bytes, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const a = await client.get<Uint8Array>("/activities/1/file", {
      responseType: "bytes",
    });
    expect(a.data).toBeInstanceOf(Uint8Array);
    expect([...a.data]).toEqual([...bytes]);
    a.data[0] = 0;
    const b = await client.get<Uint8Array>("/activities/1/file", {
      responseType: "bytes",
    });
    expect([...b.data]).toEqual([...bytes]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads a bytes request's error body as text for the message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response('{"error":"Activity not found"}', {
            status: 404,
            headers: { "content-type": "application/json" },
          }),
      ),
    );

    const client = newCachingClient();
    await expect(
      client.get("/activities/1/file", { responseType: "bytes" }),
    ).rejects.toMatchObject({
      message: expect.stringContaining("Activity not found"),
      response: { status: 404 },
    });
  });
});

describe("FetchClient in-flight GET coalescing (ljcl/strava-mcp#355)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const newCachingClient = () =>
    new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      cache: {
        ttlForPath: (path) => (path.startsWith("/activities/") ? 1000 : null),
      },
    });

  it("collapses N concurrent identical cacheable GETs onto one upstream call", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"id":1,"tags":["a"]}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => client.get<Payload>("/activities/1")),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const result of results) {
      expect(result.data).toEqual({ id: 1, tags: ["a"] });
    }
    // Coalesced awaiters are independent clones, not one shared object.
    results[0]?.data.tags.push("mutated");
    expect(results[1]?.data.tags).toEqual(["a"]);
    expect(results[4]?.data.tags).toEqual(["a"]);
    // ...and the cache entry itself is untouched.
    const later = await client.get<Payload>("/activities/1");
    expect(later.data.tags).toEqual(["a"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not coalesce GETs on a path the cache policy declines", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("[]"));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    await Promise.all(
      Array.from({ length: 3 }, () => client.get("/athlete/activities")),
    );

    // Scope pinned: only cacheable reads share a wire call.
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("rejects every awaiter with the same error, caches nothing, and refetches next time", async () => {
    const failure = new Error("ECONNRESET");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockImplementation(async () => makeResponse('{"id":1,"tags":["a"]}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const settled = await Promise.allSettled(
      Array.from({ length: 3 }, () => client.get<Payload>("/activities/1")),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const outcome of settled) {
      expect(outcome.status).toBe("rejected");
      expect((outcome as PromiseRejectedResult).reason).toBe(failure);
    }

    // The failed flight left no cache entry and no in-flight entry behind.
    const recovered = await client.get<Payload>("/activities/1");
    expect(recovered.data).toEqual({ id: 1, tags: ["a"] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("lets a skipCache GET bypass an identical in-flight GET", async () => {
    const deferred = deferredResponse();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(deferred.promise)
      .mockImplementation(async () => makeResponse('{"id":2}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const shared = client.get<{ id: number }>("/activities/1");
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // The append-read shape: must be its own fetch, never the shared one.
    const fresh = await client.get<{ id: number }>("/activities/1", {
      skipCache: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fresh.data).toEqual({ id: 2 });

    deferred.resolve(makeResponse('{"id":1}'));
    expect((await shared).data).toEqual({ id: 1 });
  });

  it("drops an in-flight GET's result when a write invalidates its path mid-flight", async () => {
    const deferred = deferredResponse();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(deferred.promise)
      .mockImplementation(async () => makeResponse('{"name":"after"}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const inFlight = client.get<{ name: string }>("/activities/1");
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // The write lands while the GET is still on the wire.
    await client.put("/activities/1", { name: "after" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // The stale response arrives; its caller still gets it...
    deferred.resolve(makeResponse('{"name":"before"}'));
    expect((await inFlight).data).toEqual({ name: "before" });

    // ...but it must not be stored: the next read goes upstream again.
    const next = await client.get<{ name: string }>("/activities/1");
    expect(next.data).toEqual({ name: "after" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("never lets a write join an in-flight GET or populate the cache", async () => {
    const deferred = deferredResponse();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(deferred.promise)
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);

    const client = newCachingClient();
    const inFlight = client.get("/activities/1");
    await flushMicrotasks();

    // A POST to the same URL is its own wire call, not a join.
    await client.post("/activities/1", { name: "x" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");

    deferred.resolve(makeResponse('{"ok":true}'));
    await inFlight;

    // The write invalidated the branch (and the flight); nothing it returned
    // was cached, so the next GET fetches.
    await client.get("/activities/1");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("minIntervalMs throttle", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("spaces request starts, including concurrent calls", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const starts: number[] = [];
    const fetchMock = vi.fn(async () => {
      starts.push(clock);
      return makeResponse("{}");
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      minIntervalMs: 200,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(starts).toEqual([0, 200, 400]);
    expect(sleeps).toEqual([200, 200]);
  });

  it("releases the gate on invocation, not on settle, so a slow request doesn't delay the next one", async () => {
    let clock = 0;
    const starts: number[] = [];
    const first = new Promise<Response>(() => {}); // never resolves
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => {
        starts.push(clock);
        return first;
      })
      .mockImplementationOnce(async () => {
        starts.push(clock);
        return makeResponse("{}");
      });
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      minIntervalMs: 200,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    // Fire-and-forget: the first request's fetch never resolves.
    void client.get("/a");
    await client.get("/b");
    expect(starts).toEqual([0, 200]);
  });

  it("releases the gate even when fire throws synchronously, so the next request still goes out", async () => {
    let clock = 0;
    const starts: number[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => {
        // A synchronous throw, not a rejected promise (e.g. an invalid
        // AbortSignal.timeout argument, or a fetch stub throwing directly).
        throw new Error("synchronous boom");
      })
      .mockImplementationOnce(async () => {
        starts.push(clock);
        return makeResponse("{}");
      });
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 0,
      minIntervalMs: 200,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    await expect(client.get("/a")).rejects.toThrow("synchronous boom");
    // The gate must have been released: this request is not stuck forever.
    await client.get("/b");
    expect(starts).toEqual([200]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not delay when unset", async () => {
    const sleeps: number[] = [];
    const fetchMock = vi.fn(async () => makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      sleep: async (ms) => void sleeps.push(ms),
    });
    await client.get("/a");
    await client.get("/b");
    expect(sleeps).toEqual([]);
  });

  it("spaces a retried attempt from the initial one (a retry counts as a start)", async () => {
    let clock = 0;
    const starts: number[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => {
        starts.push(clock);
        return makeResponse("boom", { status: 500 });
      })
      .mockImplementationOnce(async () => {
        starts.push(clock);
        return makeResponse('{"ok":true}');
      });
    vi.stubGlobal("fetch", fetchMock);

    const client = new FetchClient("https://example.test", {
      maxRetries: 1,
      baseDelayMs: 0,
      minIntervalMs: 200,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    const result = await client.get<{ ok: boolean }>("/thing");
    expect(result.data.ok).toBe(true);
    // The retry's own attempt is spaced from the initial attempt, same as
    // any other pair of consecutive starts.
    expect(starts).toEqual([0, 200]);
  });

  it("does not stall the next request when the wall clock steps back (#71)", async () => {
    let wall = 10_000_000;
    // Before construction: a client that paced on Date.now captured it then.
    vi.spyOn(Date, "now").mockImplementation(() => wall);
    const sleeps: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeResponse("{}")),
    );

    const client = new FetchClient("https://example.test", {
      minIntervalMs: 200,
      sleep: async (ms) => void sleeps.push(ms),
    });
    await client.get("/a");
    // A VM resume or an NTP correction moves the wall clock back an hour.
    wall = 6_400_000;
    await client.get("/b");

    // On the wall clock the second GET waited out the whole hour.
    expect(Math.max(0, ...sleeps)).toBeLessThanOrEqual(200);
  });

  it("keeps pacing on the real clock under fake timers", async () => {
    const realSetTimeout = globalThis.setTimeout;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => makeResponse("{}")),
    );
    const client = new FetchClient("https://example.test", {
      minIntervalMs: 200,
    });
    await client.get("/a");
    // Let the 200 ms slot pass in real time, so the next GET needs no wait.
    // Only the clock is real: the default sleep still calls the global
    // setTimeout, so under fake timers a request that must wait for its slot
    // hangs until the test advances the timers.
    await new Promise<void>((resolve) => realSetTimeout(resolve, 250));

    vi.useFakeTimers();
    try {
      const outcome = await Promise.race([
        client.get("/b").then(() => "done"),
        new Promise<string>((resolve) =>
          realSetTimeout(() => resolve("hung"), 1000),
        ),
      ]);
      expect(outcome).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FetchClient call cancellation (#70)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  interface Pending {
    url: string;
    init: RequestInit;
    resolve: (response: Response) => void;
    reject: (error: unknown) => void;
  }

  /**
   * A fetch fake that answers only when the test says so. With `honourAbort`
   * it rejects with the signal's reason when the signal aborts, as real
   * fetch does.
   */
  const heldFetch = (honourAbort = false) => {
    const pending: Pending[] = [];
    const mock = vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          pending.push({ url, init, resolve, reject });
          if (honourAbort) {
            init.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason),
            );
          }
        }),
    );
    vi.stubGlobal("fetch", mock);
    return { mock, pending };
  };

  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  const inCall = <T>(ac: AbortController, fn: () => Promise<T>): Promise<T> =>
    runInCallScope({ signal: ac.signal }, fn);

  const timeoutError = () => new DOMException("timed out", "TimeoutError");

  const newClient = (maxRetries = 2) =>
    new FetchClient("https://example.test", {
      maxRetries,
      baseDelayMs: 1,
      sleep: async () => {},
    });

  const newCachingClient = (maxRetries = 0) =>
    new FetchClient("https://example.test", {
      maxRetries,
      sleep: async () => {},
      cache: {
        ttlForPath: (path) => (path.startsWith("/activities/") ? 1000 : null),
      },
    });

  /** A client on a fake clock whose sleeps the test records and releases. */
  const newPacedClient = (
    options: { maxRetries?: number; cache?: boolean } = {},
  ) => {
    const clock = { now: 0 };
    const sleeps: Array<{ ms: number; wake: () => void }> = [];
    const client = new FetchClient("https://example.test", {
      maxRetries: options.maxRetries ?? 0,
      minIntervalMs: 200,
      now: () => clock.now,
      sleep: (ms) =>
        new Promise<void>((resolve) => {
          sleeps.push({
            ms,
            wake: () => {
              clock.now += ms;
              resolve();
            },
          });
        }),
      ...(options.cache
        ? {
            cache: {
              ttlForPath: (path: string) =>
                path.startsWith("/activities/") ? 1000 : null,
            },
          }
        : {}),
    });
    return { client, clock, sleeps };
  };

  it("gives a call's GET its own signal and aborts it with the call", async () => {
    const { pending } = heldFetch(true);
    const ac = new AbortController();
    const result = inCall(ac, () => newClient().get("/a"));
    const rejected = expect(result).rejects.toBeInstanceOf(CallCancelledError);
    await flush();

    const signal = pending[0]?.init.signal;
    expect(signal).toBeDefined();
    expect(signal).not.toBe(ac.signal);
    expect(signal?.aborted).toBe(false);
    ac.abort();
    expect(signal?.aborted).toBe(true);
    await rejected;
  });

  it("gives each attempt a fresh signal outside a call", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => makeResponse("busy", { status: 503 }))
      .mockImplementation(async () => makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    await newClient().get("/a");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = fetchMock.mock.calls[0]?.[1].signal as AbortSignal;
    const second = fetchMock.mock.calls[1]?.[1].signal as AbortSignal;
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).not.toBe(first);
  });

  it.each([
    ["an abort reason", new Error("Connection closed")],
    ["no abort reason", undefined],
  ])(
    "cancelling mid-GET with %s rejects CallCancelledError, not a timeout",
    async (_name, reason) => {
      const { mock } = heldFetch(true);
      const ac = new AbortController();
      const result = inCall(ac, () => newClient(0).get("/a"));
      const settled = result.then(
        () => undefined,
        (error: unknown) => error,
      );
      await flush();

      if (reason === undefined) ac.abort();
      else ac.abort(reason);
      const error = await settled;

      expect(error).toBeInstanceOf(CallCancelledError);
      expect(error).not.toBeInstanceOf(RequestTimeoutError);
      expect((error as CallCancelledError).cause).toBe(ac.signal.reason);
      expect(mock).toHaveBeenCalledTimes(1);
    },
  );

  it("still retries a timeout inside a live call and ends as RequestTimeoutError", async () => {
    const fetchMock = vi.fn().mockRejectedValue(timeoutError());
    vi.stubGlobal("fetch", fetchMock);
    const ac = new AbortController();

    await expect(
      inCall(ac, () => newClient(2).get("/a")),
    ).rejects.toBeInstanceOf(RequestTimeoutError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("stops during the backoff after a 503", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeResponse("busy", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      sleep: () => new Promise<void>(() => {}),
    });
    const ac = new AbortController();
    const result = inCall(ac, () => client.get("/a"));
    const rejected = expect(result).rejects.toBeInstanceOf(CallCancelledError);
    await flush();

    ac.abort();
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops during a 429 Retry-After wait", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      makeResponse("slow down", {
        status: 429,
        headers: { "retry-after": "2" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = new FetchClient("https://example.test", {
      maxRetries: 2,
      sleep: () => new Promise<void>(() => {}),
    });
    const ac = new AbortController();
    const result = inCall(ac, () => client.get("/a"));
    const rejected = expect(result).rejects.toBeInstanceOf(CallCancelledError);
    await flush();

    ac.abort();
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe("with an already-cancelled call", () => {
    it("makes no request for an uncached GET or a PUT", async () => {
      const fetchMock = vi.fn(async () => makeResponse("{}"));
      vi.stubGlobal("fetch", fetchMock);
      const ac = new AbortController();
      ac.abort();
      const client = newClient();

      await expect(inCall(ac, () => client.get("/a"))).rejects.toBeInstanceOf(
        CallCancelledError,
      );
      await expect(
        inCall(ac, () => client.put("/a", { x: 1 })),
      ).rejects.toBeInstanceOf(CallCancelledError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("serves a cache hit but makes no request on a miss", async () => {
      const fetchMock = vi.fn(async () => makeResponse('{"id":1}'));
      vi.stubGlobal("fetch", fetchMock);
      const client = newCachingClient();
      await client.get("/activities/1");
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const ac = new AbortController();
      ac.abort();
      const hit = await inCall(ac, () => client.get("/activities/1"));
      expect(hit.data).toEqual({ id: 1 });
      await expect(
        inCall(ac, () => client.get("/activities/2")),
      ).rejects.toBeInstanceOf(CallCancelledError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("pacing queue", () => {
    it("lets a caller cancelled in the gate queue leave at once and the next one start", async () => {
      const fetchMock = vi.fn(async (_url: string) => makeResponse("{}"));
      vi.stubGlobal("fetch", fetchMock);
      const { client, sleeps } = newPacedClient();

      await client.get("/a");
      const b = client.get("/b");
      await flush();
      expect(sleeps).toHaveLength(1);

      const acC = new AbortController();
      const c = inCall(acC, () => client.get("/c"));
      const cRejected = expect(c).rejects.toBeInstanceOf(CallCancelledError);
      const d = client.get("/d");
      await flush();

      acC.abort();
      await cRejected;

      sleeps[0]?.wake();
      await b;
      await flush();
      expect(sleeps).toHaveLength(2);
      sleeps[1]?.wake();
      await d;

      const urls = fetchMock.mock.calls.map((call) => String(call[0]));
      expect(urls).toEqual([
        "https://example.test/a",
        "https://example.test/b",
        "https://example.test/d",
      ]);
    });

    it("gives the slot back when a caller is cancelled during its gap wait", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => makeResponse("{}")),
      );
      const { client, sleeps } = newPacedClient();

      await client.get("/a");
      const acB = new AbortController();
      const b = inCall(acB, () => client.get("/b"));
      const bRejected = expect(b).rejects.toBeInstanceOf(CallCancelledError);
      await flush();
      expect(sleeps.map((sleep) => sleep.ms)).toEqual([200]);

      acB.abort();
      await bRejected;
      const c = client.get("/c");
      await flush();

      expect(sleeps.map((sleep) => sleep.ms)).toEqual([200, 200]);
      sleeps[1]?.wake();
      await c;
    });

    it("never sends a PUT cancelled while queued for its slot", async () => {
      const fetchMock = vi.fn(async () => makeResponse("{}"));
      vi.stubGlobal("fetch", fetchMock);
      const { client, sleeps } = newPacedClient();

      await client.get("/a");
      const ac = new AbortController();
      const put = inCall(ac, () => client.put("/a", { x: 1 }));
      const rejected = expect(put).rejects.toBeInstanceOf(CallCancelledError);
      await flush();

      ac.abort();
      await rejected;
      sleeps[0]?.wake();
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("never sends a shared read whose waiters all left while it was queued", async () => {
      const fetchMock = vi.fn(async () => makeResponse('{"id":1}'));
      vi.stubGlobal("fetch", fetchMock);
      const { client, sleeps } = newPacedClient({ cache: true });

      await client.get("/other");
      const ac = new AbortController();
      const read = inCall(ac, () => client.get("/activities/1"));
      const rejected = expect(read).rejects.toBeInstanceOf(CallCancelledError);
      await flush();

      ac.abort();
      await rejected;
      sleeps[0]?.wake();
      await flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("shared reads", () => {
    const body = '{"id":1}';

    it("lets a joiner finish when the creator is cancelled", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const acCreator = new AbortController();
      const creator = inCall(acCreator, () => client.get("/activities/1"));
      const creatorRejected =
        expect(creator).rejects.toBeInstanceOf(CallCancelledError);
      await flush();
      const joiner = client.get("/activities/1");
      await flush();

      acCreator.abort();
      await creatorRejected;
      expect(pending[0]?.init.signal?.aborted).toBe(false);

      pending[0]?.resolve(makeResponse(body));
      expect((await joiner).data).toEqual({ id: 1 });
      expect(mock).toHaveBeenCalledTimes(1);
      await client.get("/activities/1");
      expect(mock).toHaveBeenCalledTimes(1);
    });

    it("still serves the creator when a joiner is cancelled", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const creator = client.get("/activities/1");
      await flush();
      const acJoiner = new AbortController();
      const joiner = inCall(acJoiner, () => client.get("/activities/1"));
      const joinerRejected =
        expect(joiner).rejects.toBeInstanceOf(CallCancelledError);
      await flush();

      acJoiner.abort();
      await joinerRejected;
      pending[0]?.resolve(makeResponse(body));

      expect((await creator).data).toEqual({ id: 1 });
      expect(mock).toHaveBeenCalledTimes(1);
    });

    it("lets an attempt on the wire finish and fill the cache when every waiter left", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const acA = new AbortController();
      const acB = new AbortController();
      const a = inCall(acA, () => client.get("/activities/1"));
      const b = inCall(acB, () => client.get("/activities/1"));
      const rejected = Promise.all([
        expect(a).rejects.toBeInstanceOf(CallCancelledError),
        expect(b).rejects.toBeInstanceOf(CallCancelledError),
      ]);
      await flush();

      acA.abort();
      acB.abort();
      await rejected;
      expect(pending[0]?.init.signal?.aborted).toBe(false);

      pending[0]?.resolve(makeResponse(body));
      await flush();
      const later = await client.get("/activities/1");
      expect(later.data).toEqual({ id: 1 });
      expect(mock).toHaveBeenCalledTimes(1);
    });

    it("does not retry or cache a read abandoned on the wire that then fails", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient(2);
      const ac = new AbortController();
      const read = inCall(ac, () => client.get("/activities/1"));
      const rejected = expect(read).rejects.toBeInstanceOf(CallCancelledError);
      await flush();

      ac.abort();
      await rejected;
      pending[0]?.resolve(makeResponse("busy", { status: 503 }));
      await flush();
      expect(mock).toHaveBeenCalledTimes(1);

      const later = client.get("/activities/1");
      await flush();
      expect(mock).toHaveBeenCalledTimes(2);
      pending[1]?.resolve(makeResponse(body));
      expect((await later).data).toEqual({ id: 1 });
    });

    it("starts its own read for a caller arriving while an abandoned one is on the wire", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const ac = new AbortController();
      const first = inCall(ac, () => client.get("/activities/1"));
      const firstRejected =
        expect(first).rejects.toBeInstanceOf(CallCancelledError);
      await flush();

      ac.abort();
      await firstRejected;
      const second = client.get("/activities/1");
      await flush();
      expect(mock).toHaveBeenCalledTimes(2);

      pending[1]?.resolve(makeResponse('{"id":2}'));
      expect((await second).data).toEqual({ id: 2 });
      pending[0]?.resolve(makeResponse('{"id":1}'));
      await flush();

      const later = await client.get("/activities/1");
      expect(later.data).toEqual({ id: 2 });
      expect(mock).toHaveBeenCalledTimes(2);
    });

    it("still answers its waiter after clearResponseCache and stores nothing", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const read = client.get("/activities/1");
      await flush();

      client.clearResponseCache();
      pending[0]?.resolve(makeResponse(body));
      expect((await read).data).toEqual({ id: 1 });

      const later = client.get("/activities/1");
      await flush();
      expect(mock).toHaveBeenCalledTimes(2);
      pending[1]?.resolve(makeResponse(body));
      await later;
    });
  });

  describe("writes", () => {
    it("never interrupts a started PUT and still invalidates the cache", async () => {
      const { mock, pending } = heldFetch();
      const client = newCachingClient();
      const prime = client.get("/activities/1");
      await flush();
      pending[0]?.resolve(makeResponse('{"id":1}'));
      await prime;
      expect(mock).toHaveBeenCalledTimes(1);

      const ac = new AbortController();
      const put = inCall(ac, () => client.put("/activities/1", { x: 1 }));
      await flush();
      expect(mock).toHaveBeenCalledTimes(2);

      ac.abort();
      await flush();
      expect(pending[1]?.init.signal?.aborted).toBe(false);
      pending[1]?.resolve(makeResponse('{"id":1,"x":1}'));
      expect((await put).data).toEqual({ id: 1, x: 1 });

      const reread = client.get("/activities/1");
      await flush();
      expect(mock).toHaveBeenCalledTimes(3);
      pending[2]?.resolve(makeResponse('{"id":1,"x":1}'));
      await reread;
    });

    it("reports a started PUT that times out after the cancel as a timeout, without a retry", async () => {
      const { mock, pending } = heldFetch();
      const client = newClient(2);
      const ac = new AbortController();
      const put = inCall(ac, () => client.put("/activities/1", { x: 1 }));
      const rejected = expect(put).rejects.toBeInstanceOf(RequestTimeoutError);
      await flush();

      ac.abort();
      pending[0]?.reject(timeoutError());
      await rejected;
      expect(mock).toHaveBeenCalledTimes(1);
    });
  });

  it("does not spend an attempt's timeout budget waiting in the pacing queue", async () => {
    // The fake honours its signal as fetch does: it refuses an expired one.
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.signal?.aborted) throw init.signal.reason;
      return makeResponse("{}");
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new FetchClient("https://example.test", {
      timeoutMs: 100,
      minIntervalMs: 60,
      maxRetries: 0,
    });

    const results = await Promise.allSettled([
      client.get("/a"),
      client.get("/b"),
      client.get("/c"),
      client.put("/d", { x: 1 }),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const result of results) expect(result.status).toBe("fulfilled");
  });
});

describe("FetchClient upstream attempt counters (#69)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const MIN = 60_000;

  /** A client whose wall clock the test sets. */
  const newClient = (
    clock: { wall: number },
    options: ConstructorParameters<typeof FetchClient>[1] = {},
  ) =>
    new FetchClient("https://example.test", {
      maxRetries: 2,
      baseDelayMs: 1,
      sleep: async () => {},
      wallNow: () => clock.wall,
      ...options,
    });

  const cachingOptions = {
    maxRetries: 0,
    cache: {
      ttlForPath: (path: string) =>
        path.startsWith("/activities/") ? 1000 : null,
    },
  };

  it("counts every attempt of a retried GET", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse("boom", { status: 503 }))
      .mockResolvedValueOnce(makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient({ wall: 0 });
    await client.get("/thing");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(client.getAttemptCounts().last15Minutes).toBe(2);
    expect(client.getAttemptCounts().utcDay).toBe(2);
  });

  it("counts a write that answers 503 once, since writes never retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeResponse("boom", { status: 503 })),
    );

    const client = newClient({ wall: 0 });
    await client.put("/thing", {}).catch(() => {});

    expect(client.getAttemptCounts().last15Minutes).toBe(1);
  });

  it("counts nothing for a cache hit", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient({ wall: 0 }, cachingOptions);
    await client.get("/activities/1");
    await client.get("/activities/1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getAttemptCounts().last15Minutes).toBe(1);
  });

  it("counts nothing for a joined in-flight read", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);

    const client = newClient({ wall: 0 }, cachingOptions);
    await Promise.all([
      client.get("/activities/1"),
      client.get("/activities/1"),
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getAttemptCounts().last15Minutes).toBe(1);
  });

  it("drops an attempt from the rolling window at exactly 15 minutes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const t0 = Date.UTC(2026, 9, 7, 12, 0, 0);
    const clock = { wall: t0 };

    const client = newClient(clock);
    await client.get("/thing");

    clock.wall = t0 + 15 * MIN - 1;
    expect(client.getAttemptCounts().last15Minutes).toBe(1);
    clock.wall = t0 + 15 * MIN;
    expect(client.getAttemptCounts().last15Minutes).toBe(0);
    // The UTC day keeps counting after the rolling window has let go.
    expect(client.getAttemptCounts().utcDay).toBe(1);
  });

  it("resets the day count at midnight UTC", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const clock = { wall: Date.parse("2026-10-07T23:59:59.999Z") };

    const client = newClient(clock);
    await client.get("/thing");
    expect(client.getAttemptCounts()).toEqual({
      last15Minutes: 1,
      utcDay: 1,
      utcDate: "2026-10-07",
    });

    clock.wall += 1;
    expect(client.getAttemptCounts()).toEqual({
      last15Minutes: 1,
      utcDay: 0,
      utcDate: "2026-10-08",
    });
  });

  it("keeps an exact in-window count across compaction of 5,000 attempts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const t0 = Date.UTC(2026, 9, 7, 12, 0, 0);
    const clock = { wall: t0 };

    const client = newClient(clock);
    // One attempt every 360 ms for 30 minutes.
    for (let i = 0; i < 5000; i += 1) {
      clock.wall = t0 + i * 360;
      await client.get("/thing");
    }

    const now = clock.wall;
    let expected = 0;
    for (let i = 0; i < 5000; i += 1) {
      if (t0 + i * 360 > now - 15 * MIN) expected += 1;
    }
    expect(client.getAttemptCounts().last15Minutes).toBe(expected);
    expect(client.getAttemptCounts().utcDay).toBe(5000);
  });

  it("does not count a read cancelled while it waits for its pacing slot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const client = newClient(
      { wall: 0 },
      {
        maxRetries: 0,
        minIntervalMs: 200,
        now: () => 0,
        // The second request waits for its slot until the test cancels it.
        sleep: () => new Promise<void>(() => {}),
      },
    );

    await client.get("/first");
    const ac = new AbortController();
    const queued = runInCallScope({ signal: ac.signal }, () =>
      client.get("/second"),
    );
    queued.catch(() => {});
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    ac.abort();

    await expect(queued).rejects.toBeInstanceOf(CallCancelledError);
    expect(client.getAttemptCounts().last15Minutes).toBe(1);
  });

  it("moves the windows with the wall clock, not the pacing clock", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const pacing = { now: 0 };
    const clock = { wall: Date.UTC(2026, 9, 7, 12, 0, 0) };

    const client = newClient(clock, { now: () => pacing.now });
    await client.get("/thing");
    pacing.now += 60 * MIN;

    expect(client.getAttemptCounts().last15Minutes).toBe(1);
    clock.wall += 15 * MIN;
    expect(client.getAttemptCounts().last15Minutes).toBe(0);
  });
});

describe("a call's upstream_requests counts intervals.icu only (#410)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("notes an attempt on the call scope only with countsForCall", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => makeResponse("{}")),
    );
    const counted = new FetchClient("https://a.test", { countsForCall: true });
    const uncounted = new FetchClient("https://b.test");
    const scope: { upstreamRequests?: number } = {};

    await runInCallScope(scope, async () => {
      await counted.get("/one");
      await uncounted.get("/two");
      await uncounted.get("/three");
    });

    expect(scope.upstreamRequests).toBe(1);
    // /health's per-client counters still see every attempt.
    expect(uncounted.getAttemptCounts().utcDay).toBe(2);
  });

  it("counts intervalsApi's attempts and none of orsApi's, as a route tool makes them", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const scope: { upstreamRequests?: number } = {};

    // suggest-run-route, stitch-route and amend-route all route through
    // orsApi (orsClient.ts) and read runs through intervalsApi.
    await runInCallScope(scope, async () => {
      await intervalsApi.get("/__test/410/activities");
      await orsApi.get("/__test/410/directions");
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(scope.upstreamRequests).toBe(1);
  });
});

describe("FetchClient upstream health (#412)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const at = Date.parse("2026-11-13T01:02:03.000Z");
  const newClient = (options: ConstructorParameters<typeof FetchClient>[1]) =>
    new FetchClient("https://example.test", {
      maxRetries: 0,
      sleep: async () => {},
      wallNow: () => at,
      ...options,
    });

  it("reports nothing before the first attempt", () => {
    expect(newClient({}).getUpstreamHealth()).toEqual({
      lastSuccessAt: null,
      lastFailure: null,
    });
  });

  it("records a 401 as the last failure, with its status and time only", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeResponse("bad key", { status: 401 })),
    );
    const client = newClient({});

    await client.get("/athlete/0?key=secret").catch(() => {});

    expect(client.getUpstreamHealth()).toEqual({
      lastSuccessAt: null,
      lastFailure: {
        status: 401,
        kind: "http",
        at: "2026-11-13T01:02:03.000Z",
      },
    });
  });

  it("records the time of a 2xx and keeps an earlier failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(makeResponse("boom", { status: 503 }))
        .mockResolvedValueOnce(makeResponse("{}")),
    );
    const client = newClient({ maxRetries: 1 });

    await client.get("/thing");

    expect(client.getUpstreamHealth()).toEqual({
      lastSuccessAt: "2026-11-13T01:02:03.000Z",
      lastFailure: {
        status: 503,
        kind: "http",
        at: "2026-11-13T01:02:03.000Z",
      },
    });
  });

  it("does not record a 404, which answers one request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(makeResponse("nope", { status: 404 })),
    );
    const client = newClient({});

    await client.get("/activity/i1").catch(() => {});

    expect(client.getUpstreamHealth().lastFailure).toBeNull();
  });

  it("records a timeout and a network fault with a null status", async () => {
    const timeout = Object.assign(new Error("timed out"), {
      name: "TimeoutError",
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValueOnce(timeout)
        .mockRejectedValueOnce(new TypeError("fetch failed")),
    );
    const client = newClient({});

    await client.get("/one").catch(() => {});
    expect(client.getUpstreamHealth().lastFailure).toMatchObject({
      status: null,
      kind: "timeout",
    });

    await client.get("/two").catch(() => {});
    expect(client.getUpstreamHealth().lastFailure).toMatchObject({
      status: null,
      kind: "network",
    });
  });

  it("records nothing for an attempt the call cancelled", async () => {
    const ac = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(
                Object.assign(new Error("aborted"), { name: "AbortError" }),
              ),
            );
          }),
      ),
    );
    const client = newClient({});

    const read = runInCallScope({ signal: ac.signal }, () =>
      client.get("/slow"),
    );
    read.catch(() => {});
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    ac.abort();

    await expect(read).rejects.toBeInstanceOf(CallCancelledError);
    expect(client.getUpstreamHealth().lastFailure).toBeNull();
  });
});

describe("intervalsCacheTtl", () => {
  it.each([
    ["/activity/i1", 600_000],
    ["/activity/i1/intervals", 600_000],
    ["/activity/i1/streams.json", 600_000],
    ["/activity/i1/file", 600_000],
    ["/activity/i1/weather-summary", 600_000],
    ["/activity/i1/fit-file", null],
    ["/athlete/0/gear", 600_000],
    ["/athlete/0/sport-settings/Run", 3_600_000],
    ["/athlete/0/sport-settings", 600_000],
    ["/athlete/0/hr-curves.json", 600_000],
    ["/athlete/0/activities", 60_000],
    ["/athlete/0/activities/search-full", 60_000],
    ["/athlete/0/activities/interval-search", 60_000],
    ["/athlete/0/activities/i1", 600_000],
    ["/athlete/0/activities/i1,i22,i333", 600_000],
    ["/athlete/0/activities/search", null],
    ["/athlete/0/activities/1,2", null],
    ["/athlete/0/events", 60_000],
    ["/athlete/0/wellness", 300_000],
    ["/athlete/0/wellness/2026-09-24", 300_000],
    ["/athlete/0/wellness.json", 300_000],
    ["/athlete/0/wellness.csv", 300_000],
    ["/athlete/0", null],
  ])("%s", (p, ttl) => {
    expect(intervalsCacheTtl(p)).toBe(ttl);
  });
});

describe("FetchClient readOnly POST", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const newClient = () =>
    new FetchClient("https://example.test", {
      sleep: async () => {},
      cache: { ttlForPath: (path) => (path === "/route" ? 60_000 : null) },
    });

  it("caches and coalesces identical bodies, keys by body", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);
    const api = newClient();
    await Promise.all([
      api.post("/route", { a: 1 }, { readOnly: true }),
      api.post("/route", { a: 1 }, { readOnly: true }),
    ]);
    await api.post("/route", { a: 1 }, { readOnly: true });
    await api.post("/route", { a: 2 }, { readOnly: true });
    expect(fetchMock.mock.calls.map((c) => c[1].body)).toEqual([
      '{"a":1}',
      '{"a":2}',
    ]);
  });

  it("retries a readOnly POST on 503, never a plain POST", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse("{}", { status: 503 }))
      .mockResolvedValueOnce(makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);
    await newClient().post("/route", { a: 1 }, { readOnly: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const plain = vi
      .fn()
      .mockResolvedValue(makeResponse("{}", { status: 503 }));
    vi.stubGlobal("fetch", plain);
    await expect(newClient().post("/other", { a: 1 })).rejects.toThrow();
    expect(plain).toHaveBeenCalledTimes(1);
  });

  it("does not invalidate cached reads", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => makeResponse('{"ok":true}'));
    vi.stubGlobal("fetch", fetchMock);
    const api = new FetchClient("https://example.test", {
      sleep: async () => {},
      cache: { ttlForPath: (path) => (path.startsWith("/r") ? 60_000 : null) },
    });
    await api.get("/r");
    await api.post("/r/x", { a: 1 }, { readOnly: true });
    await api.get("/r");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("route client cache TTL policies", () => {
  it("caches geocoding a day and directions 30 minutes", () => {
    expect(orsCacheTtl("/pelias/v1/search")).toBe(24 * 60 * 60_000);
    expect(
      orsCacheTtl("/openrouteservice/v2/directions/foot-walking/geojson"),
    ).toBe(30 * 60_000);
    expect(
      orsCacheTtl("/openrouteservice/v2/isochrones/foot-walking"),
    ).toBeNull();
    // The retired host's paths (#538) are no longer cached.
    expect(orsCacheTtl("/geocode/search")).toBeNull();
    expect(orsCacheTtl("/v2/directions/foot-walking/geojson")).toBeNull();
  });
});
