# Server architecture

How `apps/server` works: transport, HTTP layer, cache, error taxonomy, and the
single-home rules that stop derived numbers and tool metadata from drifting.

Related docs: [mcp-apps.md](mcp-apps.md) for the UI packages,
[tools.md](tools.md) for the exposed surface,
[operations.md](operations.md) for running a deployed instance.

## Runtime and transport

- Bun (TypeScript). Streamable HTTP on port 3000 (`/mcp`), deployed as a Docker
  container behind an HTTPS tunnel or reverse proxy. Monorepo: Bun workspaces +
  Turborepo (`apps/*`, `packages/*`).
- **2026-07-28, plus read-only 2025-era serving.**
  `apps/server/src/mcpEndpoint.ts` serves the 2026-07-28 revision per request
  — stateless, `_meta` envelope, `server/discover`,
  `MCP-Protocol-Version`/`Mcp-Method`/`Mcp-Name` headers (SEP-2243; the SDK
  rejects an enveloped request without them), `resultType` plus
  `ttlMs`/`cacheScope` on results. An envelope naming any other revision gets
  HTTP 400 and `-32022` UnsupportedProtocolVersion with
  `data.supported: ["2026-07-28"]`. Every such request carries `clientInfo`
  and gets JSON rather than SSE unless the handler streams progress. See #33.
- `createMcpHandler` runs with `legacy: "stateless"`, so a 2025-era request
  (no envelope claim, e.g. an `initialize` handshake) is served too: a fresh
  server answers each one, with no session. claude.ai needs this. Its chat
  client (`Anthropic/ClaudeAI`) speaks 2026-07-28, but it loads an app's
  `ui://` resource and data tool with a separate `claude-ai` 0.1.0 client
  that speaks 2025-11-25. Under `legacy: "reject"` (2.5.1 and earlier) every
  chart card in claude.ai failed with "Failed to load this connector": the
  operator log had one refused `initialize` and one 405 `GET` per card.
- The write guard: the SDK runs its header-vs-body check (`-32020` on a
  mismatch) only for enveloped requests, so a 2025-era request can carry any
  `Mcp-Method`/`Mcp-Name` past a proxy or WAF rule keyed on them. The SDK
  passes each request's `era` to the server factory. On `legacy`,
  `createServer` lists no tool that is not annotated read-only (`WRITE_TOOLS`:
  `log-activity`, `update-activity`, `update-wellness`, `update-gear`, and `stitch-route` and
  `amend-route`, which write this server's route store), and `dispatchToolCall` gets `readOnly: true`
  and refuses such a tool before it reads the arguments. The refusal is an
  `isError` result, logged as an `error` call. A new write tool is guarded
  through its annotations, with no change here.
- Protocol sessions are gone with the revision that removed them. No
  `Mcp-Session-Id` is minted; standalone GET/DELETE answer 405.
- The endpoint parses every POST body itself with `parseJsonWithLargeInts` and
  hands the SDK a `parsedBody`. That seam keeps 64-bit ids losslessly intact;
  do not bypass it.
- The `cacheHints` server option stamps a 5-minute `ttlMs` on
  list/read/discover results, because that surface only changes on redeploy.
  It was an hour, and a client honouring that showed the old tool schemas
  well after a deploy.
  `cacheScope` stays on the SDK's `private` default since `/mcp` can sit
  behind `MCP_AUTH_TOKEN`.
- `httpServer.ts` holds what `index.ts` passes to `Bun.serve`: the routes
  and `idleTimeout: 120`. Bun's default idle timeout is 10 s, and a tool call
  that reports progress answers as an SSE stream whose keep-alive comes only
  every 15 s (`SSE_KEEP_ALIVE_MS`, `mcpEndpoint.ts`). So a streamed call that
  waited more than 10 s on intervals.icu was cut with a connection reset
  (#51). The idle timeout must stay above the keep-alive interval;
  `httpServer.test.ts` checks that. The limit also applies to a plain JSON
  reply, which sends nothing until it is ready: with a limit of 10 s, one that
  took 16 s was cut on Bun 1.4.5 and 1.5.0; with 120 s it was not. The protocol
  tests call `handleRequest` directly, so they cannot see this.
- The endpoint parses every body itself and passes the SDK `parsedBody`,
  which skips the SDK's own limit, so it reads with the SDK's
  `readRequestBody` capped at `MAX_REQUEST_BODY_BYTES` (4 MiB,
  `mcpEndpoint.ts`): a declared size over it is refused unread, a chunked
  body as soon as it passes it, both as a JSON-RPC 413 with an
  `mcp_rejected` line (#265, #325). `maxRequestBodySize`
  (`BUN_MAX_REQUEST_BODY_BYTES`, 16 MiB) is Bun's backstop above it; a body
  declaring more is refused before `fetch` runs, with no line.
- Shutdown drains (`createShutdown`, `httpServer.ts`). On SIGTERM or SIGINT,
  `server.stop()` refuses new connections at once and resolves when the
  requests in flight finish. Shutdown waits for that for up to
  `SHUTDOWN_GRACE_MS` (8 s), then `mcp.close()` aborts what is left and the
  process exits. A second signal exits at once. The grace period must stay
  below the time between SIGTERM and SIGKILL (`stop_grace_period` in
  `docker-compose.yml`, 10 s; also Docker's default).
- gzip (`httpCompression.ts`, #415). `Bun.serve` compresses nothing, and an
  MCP App's `app.html` is about 0.9 MB (route-map 2.2 MB) in a
  `resources/read` answer; gzip cuts it to under a third. The endpoint gzips
  an answer of 8 KB or more (`GZIP_MIN_BYTES`) when `Accept-Encoding` allows
  gzip and the body is complete before it is sent: a JSON body, or an SSE
  body for a request whose methods all answer once (`ONE_ANSWER_METHODS`,
  `mcpEndpoint.ts`). The second case matters most: the 2025-era path answers
  every POST as SSE, and claude.ai loads its cards over it. A `tools/call`
  or `subscriptions/listen` stream is never compressed, because gzip holds
  bytes back and a progress message or keep-alive would arrive late. A
  2025-era `tools/call` (an app's data tool) therefore goes out plain even
  when large. Without the header, nothing changes. Compressing route-map's
  HTML takes about 35 ms; `docker-smoke.sh` checks both eras decode
  byte-equal.

## HTTP layer (`fetchClient.ts`)

All rate-limit awareness and backoff lives here — add retry/limit logic here,
never per-tool.

- Parses only `Retry-After` into a snapshot
  (`intervalsApi.getRateLimitSnapshot()`), in either form the header takes:
  seconds, or an HTTP date read as the seconds left until it. intervals.icu sends no
  `X-RateLimit-*` quota windows (verified 2026-09-24), so none are parsed and
  the client paces itself instead; see "Request pacing" below. The snapshot
  is stored only when a response carries `Retry-After`, so a header-less
  response never replaces it and the snapshot stays `null` today.
- Retries 429s honouring `Retry-After` (bounded, so a call never blocks on a
  full 15-minute window). The 429 path reads that response's own snapshot, so
  a header-less 429 still gets a `RateLimitError` ("wait a few minutes").
- Counts every request attempt it starts (`getAttemptCounts()`, shown as
  `upstream_requests` in `/health` for `intervalsApi` and as
  `upstream.ors.requests` for `orsApi`). The count sits in the same closure
  that puts the attempt on the wire, so retries and writes count, and cache
  hits, joined reads and attempts cancelled in the queue do not. Only a client
  built with `countsForCall` (`intervalsApi`) also notes the attempt on the
  call scope (`noteUpstreamAttempt`), because a call's `upstream_requests` is
  documented as intervals.icu requests and a route call can make 12
  OpenRouteService requests (#410).
- Records when an attempt last got a 2xx and the last attempt that failed
  (`getUpstreamHealth()`, `upstream` in `/health`, #412): a 401, 402, 403,
  429 or 5xx status, a timeout or a network fault. Another 4xx answers one
  request, and a cancelled attempt is no failure. The record holds a status,
  a kind and a time, never the URL.
- Retries transient 5xx and network faults with bounded exponential backoff —
  GET/HEAD only, never writes. Transient includes Cloudflare's 520-524
  (intervals.icu sits behind Cloudflare; these mean Cloudflare got no answer
  from it in time).
- The body read is part of the attempt: the timeout signal covers it, a GET
  whose body stalls or is cut off retries, and a timeout during the read is a
  `RequestTimeoutError` like one during the connect (#52).
- `responseType: "bytes"` reads a successful body as a `Uint8Array` (an
  activity's original FIT file, `getActivityFile`), through the same retry,
  pacing, cache and coalescing; an error body is still read as text for its
  message. A text read would replace the bytes that are not valid UTF-8.
- `FetchClient` stops the upstream work of a cancelled call scope; see
  "Cancellation".
- Four clients share the class: `intervalsApi` (intervals.icu, all athlete
  data, through `intervalsClient.ts`) and `orsApi` (OpenRouteService routing
  and geocoding, `orsClient.ts`, paced 1.5 s apart for its 40 a minute, 10 s
  cap, one retry), `tileApi` (map tiles, `mapTiles.ts`) and `openMeteoApi`
  (air quality and UV, `openMeteoClient.ts`, two 2 s attempts, at most 5 s in all,
  kept an hour, used only while `AIR_QUALITY` is on; an answer with no usable value
  is not kept, and a failed request is remembered for a minute). Do not add a client for data
  intervals.icu holds.
- A request with `readOnly: true` is a POST that changes nothing (ORS routing,
  which takes a body): it retries and caches like a GET, and its body is part of
  the cache key. Without the flag a POST is a write and is never retried.
- An error body goes into `HttpError.message` only as a one-line summary
  (`summarizeErrorBody`): an HTML page becomes its `<title>`, anything else
  is cut to 200 characters. `handleApiError` uses the same summary. The raw
  body stays on `response.data`, with `response.contentType`. A Cloudflare
  error page once put about 6,000 characters of HTML into a tool error.
- `response.cloudflareChallenge` is true when the response carried
  `cf-mitigated: challenge`: Cloudflare stopped the request before
  intervals.icu, so the API key was never checked.
- An exhausted-limit 429 surfaces as a structured `RateLimitError`.
  `handleApiError` (`intervalsClient.ts`) turns it into an actionable message
  **without flattening it**: the rethrow is the same `RateLimitError`,
  unmodified (`detail` is the bare window description a tool can quote). Every other HTTP failure becomes an
  `IntervalsApiError extends HttpError`, so the status survives the translation.
- Flattening either into a plain `Error` silently breaks callers that degrade
  on type or status (e.g. scan tools' `instanceof RateLimitError` abort). A
  caller may only degrade on a type or a status that is still there.
- Tool-facing error text has one home: `toolErrorText` in
  `tools/_errors.ts`. It maps `RateLimitError` to the window/reset line
  (quoting `detail`), `HttpError.status` 404 to the tool's not-found sentence
  and 402 to its subscription sentence, `response.cloudflareChallenge` to a
  challenge sentence (checked before 401/403, which name
  `INTERVALS_API_KEY`), and everything else to
  `❌ Failed to <context>: <message>`; every `isError` text on the surface
  starts with `❌`. Tool catch blocks and the dispatcher's final catch call it
  for the text and write the `{ content, isError: true }` literal themselves
  (the helper's own comment explains why it is not the whole result). A
  refusal outside the outer catch returns `errorResult(text)`, and a failure
  the tool words itself takes its text from `notedErrorText`. The
  dispatcher's own texts (unknown tool, invalid arguments, missing API key)
  have no error to translate, so they get the prefix from
  `prefixedErrorText` in the same file. `toolErrorText` also notes the
  error's class and HTTP status in the call scope (`noteCallFailure`,
  imported from the leaf `callScope.ts`) for the call's log line. Never
  string-match a message for "Record Not Found", "404", or a
  `SUBSCRIPTION_REQUIRED:` prefix: the typed errors survive `handleApiError`
  precisely so callers can branch on them, and a message that merely
  mentions "404" is not a missing record.

## Request pacing

intervals.icu sends no `X-RateLimit-*` or `Retry-After` headers (verified
2026-09-24), so there is nothing in a response to react to. Instead
`intervalsApi` (`fetchClient.ts`) enforces `minIntervalMs: 200`: a minimum
gap between the *start* of consecutive request attempts, shared across
concurrent callers via a single next-available-slot clock, not a per-caller
delay. Draft limits (go-live unconfirmed): 5,000 requests/day and 2,500 per
rolling 15 minutes per key, about 10/s per IP. 200ms spacing respects the
per-IP rate. Sustained, it allows 4,500 requests per 15 minutes, more than the
2,500 draft limit, so `FetchClient` counts attempts for `/health`.

A caller whose call is cancelled leaves the queue at once. It passes its turn
on when it would have come, and it gives its slot back.

The slot clock is `performance.now()` (monotonic), bound and captured when
the client is built. A wall-clock step back (VM resume, NTP) therefore cannot
stall the next request. Cache TTLs stay on the wall clock on purpose, so a
host suspend expires cached entries. Capturing the bound function also keeps
the singleton on the real clock under vitest's default fake timers, which fake
`performance` from 0. Only the clock is real. The default sleep still calls
the global `setTimeout`, so under fake timers a request that must wait for
its slot needs the timers advanced.

A background read sends `noRetry`: one attempt, so it never takes a second
slot while a call waits (`trackIndexFill.ts`).

The attempt counters' rolling 15 minutes and UTC day use the wall clock
(`wallNow`), like intervals.icu's own windows. If the wall clock steps back,
the counters can over-count until it catches up.

## Response cache

`fetchClient.ts` also owns an opt-in TTL + LRU cache
(`apps/server/src/cache.ts`, `TtlLruCache`) for immutable-ish GETs. Policy
lives in `intervalsCacheTtl`, keyed by request path: add caching there, not
per-tool. Path patterns and current TTLs (`fetchClient.ts`):

| Path | TTL | Rationale |
| ---- | --- | --------- |
| `/activity/{id}/streams*` | 10m | One superset URL per activity (see [Streams](#streams)); immutable once processed |
| `/activity/{id}/intervals` | 10m | Same |
| `/activity/{id}` | 10m | Invalidated on `update-activity` writes |
| `/activity/{id}/file` | 10m | The original upload's bytes, read for its weather (`activityWeather.ts`); it never changes, and the TTL bounds the memory a 150 KB to 1 MB file holds |
| `/activity/{id}/weather-summary` | 10m | Wind over part of an activity, one read per half (`loadWindByHalf`) |
| `/athlete/{id}/gear` | 10m | Rarely changes; invalidated on `log-activity`, `update-activity` and `update-gear` writes |
| `/athlete/{id}/sport-settings/{sport}` | 1h | Rarely changes |
| `/athlete/{id}/sport-settings` | 10m | Every group at once (`get-athlete-zones`); shorter than one sport's settings, so a changed LTHR shows soon |
| `/athlete/{id}/hr-curves.json` | 10m | Recomputed from history, like the pace curves; invalidated on `log-activity` |
| `/athlete/{id}/activities` | 1m | A newly recorded activity should show up quickly; invalidated, with the searches below, on `log-activity` and `update-activity` |
| `/athlete/{id}/activities/search-full` | 1m | Same freshness as the listing |
| `/athlete/{id}/activities/interval-search` | 1m | Same freshness as the listing |
| `/athlete/{id}/activities/{ids}` (`i`-prefixed, comma-separated) | 10m | The same rows as `/activity/{id}`; dropped with the activities list on `update-activity` |
| `/athlete/{id}/events` | 1m | Planned workouts; a workout just completed should show as done quickly; invalidated on `log-activity` |
| `/athlete/{id}/weather-forecast` | 10m | The nearest rows change every few minutes, by about 0.3 °C; later rows do not. Start times are chosen against the clock, not the first cached row |
| `/athlete/{id}/wellness*` | 5m | intervals.icu updates wellness through the day; invalidated on `update-wellness` and `log-activity` writes |
| `/athlete/{id}/pace-curves.json` | 10m | Recomputed from history a few times a day at most; invalidated on `log-activity` and `update-activity` |

Everything else is left uncached.

- Date-range reads (`list-activities`, `get-wellness`) key on calendar-day
  `oldest`/`newest` bounds (`YYYY-MM-DD`), not an epoch timestamp, so no
  quantization step is needed: two calls resolving the same default window
  (e.g. `todayLocal(tz)`) build the same query string and hit the same cache
  entry for free. An epoch-based bound would key every call uniquely and the
  TTL would never hit; a calendar-day string already has coarse enough
  granularity that it doesn't.
- Cache key is the full URL (query included, so date windows stay
  separate); TTL and invalidation match the query-stripped path. So one
  resource is read through one URL: `getActivity` always asks for
  `?intervals=true` (#322) and `loadIntervalsStreams` for one superset (#71).
- A successful write invalidates every cached read on the same branch —
  descendants (so `update-activity` drops the activity's cached
  detail/streams/zones/laps) **and** ancestors, since a write to a
  sub-resource can change how its parent reads. No current tool writes a
  sub-resource, but `invalidateWritten` (`fetchClient.ts`) still walks both
  directions so a future one is covered without a second rule. This
  automatic invalidation only fires when the PUT itself resolves
  successfully; `updateActivity` (`intervalsClient.ts`) additionally
  invalidates the activity, the athlete's activities list, the gear list,
  and the athlete pace curves (their `activities` map carries the run names
  `get-best-efforts` reports) in a `finally`, so a *failed* PUT that may
  still have mutated state server-side (a 5xx, a network fault, a timeout)
  does not leave a stale pre-write entry being served afterward.
- `skipCache: true` bypasses entirely; the `update-activity` append read uses
  it so it never composes onto a stale description.
- **The cache is bounded by entries and bytes.** It holds at most 200 entries
  and about 32 MiB of response text (`RESPONSE_CACHE_MAX_BYTES`), measured as
  the body's length before parsing. LRU eviction runs until the cache is under
  both bounds. A response bigger than the whole budget is served and
  coalesced, but not cached. Every write sweeps out expired entries, so an
  entry that nobody reads again does not wait for LRU eviction.
- **The cache never shares references.** Every value it hands out (a hit, the
  miss that populated it, a coalesced awaiter's copy) is a `structuredClone`,
  so a consumer may sort, splice, or rename in place without rewriting the
  entry for every later reader inside the TTL. Trade-off: one clone per read;
  payloads are parsed JSON (oversized ids already arrive as digit strings from
  `parseJsonWithLargeInts`), so the copy is lossless. Cloning was chosen over
  deep-freezing because freezing would turn a caller's in-place mutation into
  a strict-mode `TypeError` and change the plain-mutable-data contract every
  handler has today.
- **Concurrent identical cacheable GETs coalesce.** A private in-flight map,
  keyed like the cache, holds the promise for a cacheable GET/HEAD until it
  settles; an identical request arriving meanwhile awaits that promise instead
  of going upstream, which is how an app's `view-`/`get-…-data` pair costs one
  fetch even when both miss together. A rejection reaches every awaiter and
  caches nothing, so the next call fetches again. A write's invalidation walk
  drops matching in-flight entries too, and an entry that was dropped mid
  flight never stores its (pre-write) result. `skipCache` reads bypass the map
  as well as the cache; paths the policy declines are never coalesced.
  The shared read runs on its own `AbortController`, never a caller's signal.
  A cancelled waiter detaches and the read carries on for the others. The
  last waiter to leave abandons the read, and nobody joins an abandoned
  entry. The promise has a no-op `catch`, because every waiter may have left
  and nobody is then sure to observe a rejection.

## Streams

Every stream read goes through `loadIntervalsStreams` in
`intervalsStreams.ts`, never a bare `intervalsApi.get`. It calls
`GET /activity/{id}/streams.json?types=...`; intervals.icu returns each
requested type as `{type, data, data2, valueTypeIsArray, ...}` (`latlng`
puts latitude in `data` and longitude in `data2`; see docs/api-notes.md for
the full response shape and per-type null patterns from a live probe).

**One request per activity.** Callers ask for whichever stream types their
tool or app needs, but `loadIntervalsStreams` always requests
`INTERVALS_STREAM_TYPES`: all 14 types any caller uses, sorted. So every
tool's and app's read of one activity is the same URL. It is fetched once
and then served from the [response cache](#response-cache) or the in-flight
map. The loader returns only the columns the caller asked for. `moving`
counts `velocity_smooth` only when the caller asked for it, so each tool's
output is the same as before #71. Before #71 the cache key carried each
tool's own type list, and one "analyse this run" chat could fetch the same
streams five times. A type added to the list is paid for on every read.

Only a genuine 404 or an empty result throws
`IntervalsStreamsUnavailableError`, the one error a caller may degrade on
("this resource has no recorded samples"). It carries the activity id so the
message names what was missing. Catching anything broader misreports other
failures (auth, rate limits) as absences. `withSwimIntervalTimes`
(`swimIntervals.ts`) is the one exception: it reads the streams only to improve
a number the activity already has, so any failure but a cancelled call keeps
intervals.icu's figure, and the text says what that includes (#683).

**A heart-rate dropout becomes `null` here, once, for every caller.**
intervals.icu sends 0, not `null`, for a heart-rate sample where the sensor
lost contact (docs/api-notes.md). `loadIntervalsStreams` maps every
`heartrate` sample of 0 or below to `null`. A downsampled bucket then
averages only real samples, a bucket with only dropouts is `null`, and the
apps draw a gap. `watts` and `cadence` keep their zeros: 0 W while coasting
and 0 cadence while stopped are real values. The run-power rule (0 W while
moving is a dropout) stays in the analysis modules that read power. The
`hr <= 0` guards in the analysis modules are now defensive only.
`get-activity-streams` once read the client directly and reported the zeros
as 0 bpm (#46).

**`moving` is derived here, once, for every caller.** intervals.icu never
returns a `moving` stream. A sample is stopped when its `velocity_smooth` is
known and below `MOVING_MIN_VELOCITY_MPS` (0.5 m/s), or when the time since
the previous sample is over `MOVING_GAP_THRESHOLD_SECONDS` (5 s) and the
distance across that gap gives a speed below 0.5 m/s. A watch auto-pause is
a time gap with almost no distance, so it is a stop. A gap covered at
running speed is sparse sampling (Garmin "smart recording"), so its time
stays moving time. When `distance` is unknown at either end of a gap, the
gap alone counts as a stop. So the loader always requests `distance`, and
returns it only to a caller that asked for it. The analysis modules keep a
stopped sample's distance but drop its time; before #73 every gap over 5 s
was a stop, and a smart-recording run read at about twice its real pace.
The rule assumes that intervals.icu keeps smart-recording gaps in the
`time` stream; that is not verified yet (docs/api-notes.md).

**Wire precision has one table.** `STREAM_DECIMALS` in `streamPrecision.ts`
gives each scalar stream its decimal places, and no stream gets more than 2.
`get-activity-streams` rounds in its output unit, so its cadence is whole
spm. The chart and route-map payloads round in intervals.icu's unit, so
their cadence (strides/min, which the app doubles) keeps one decimal
(`rawUnitDecimals`). Coordinates keep 5 decimals (`LATLNG_DECIMALS`,
about 1.1 m) in both `get-activity-streams` and the route-map payload, by
design: 2 decimals is about 1.1 km.
Both mappers round last, into new arrays, so band indices, lap markers and
waypoints use the full-precision values. Before #71 the payloads sent raw
bucket means such as `144.66666666666666`: a one-hour run with 12 streams
was about 130 KB of chart JSON, and is now about 58 KB.

**A sample with no time is dropped, and the loader counts it.**
`loadIntervalsStreams` drops a sample whose `time` is `null`, with the same
sample in every other stream, and reports how many in `droppedSamples`.
After a drop, an index that intervals.icu gives into the raw streams (an
activity's `ignore_parts`) points at the wrong sample. So `get-best-efforts`
applies those parts only when `droppedSamples` is 0 (#82). The other way,
`rawStreamIndex` turns a loaded sample's index into the raw one for a request
that takes stream indexes (`weather-summary`, #595).

## Analysis math: one home per definition

**Grade-adjusted pace has one definition, and it follows the activity's GAP
model (#508).** intervals.icu computes its own GAP with the Strava model
(`gap_model: "STRAVA_RUN"`) and serves it per sample as the `ga_velocity`
stream. `resolveGapModel` (`hillAnalysis.ts`) selects the model once per
activity, the way `resolveElevation` selects the altitude: the Strava model
needs the activity to name it, the stream to have a sample, and the analysis
to read the elevation intervals.icu used (so `elevationSource: "barometric"`
on a corrected activity gets Minetti). The tool passes `ga_velocity` into
`HillStreams` only then, and `gapBasis` turns it into per-sample
grade-adjusted metres and seconds: speed times the sample's moving time, and
nothing for a sample without a GAP speed. Every split, half, climb and
descent sums those two arrays, so its GAP is the moving-time mean of
intervals.icu's own samples, which is how intervals.icu computes
`activity.gap` and `interval.gap` (docs/api-notes.md). Before this, the split,
hill and aerobic tools printed a Minetti number beside the Strava number
that `get-activity` and `get-activity-laps` print for the same run, 10 to
25 s/km apart on a hilly run. Each response names the model (`gap_model`:
`strava` or `minetti`) and says why when it could not follow the activity
(`gap_note`); `gap_source` stays for older hosts (`intervals.icu` for
`strava`, else `model`). The aerobic gap basis reads the same choice through
`gradeAdjustedSpeeds`, which returns `ga_velocity` itself.

**A plan on a course uses intervals.icu's measured curve (#617).**
`planningFactor` (`hillAnalysis.ts`) is the factor of `ga_velocity` against grade
from docs/api-notes.md, as a table, with the flat at 1. `raceCourse.ts` is the one
home of the race splits built on it: it joins the course's sections into one
track (each section moved to start at the height the last one ended on, because
two altitude sources can disagree by metres where they meet), adds points so that
no step is over 10 m (the router stores a point only where its line turns), takes
the grade
from `computeGrades` and `gapGrades` as every GAP does, and gives each metre a
share of the target time. On ten hilly runs of one athlete, each km's planned
pace was 3 to 10 s/km (RMS) from a plan made with intervals.icu's own samples;
the Minetti curve was 5 to 17, and an even split 7 to 33 (docs/api-notes.md).

Minetti is the model for an activity without that stream, and for a route
that is not an activity. Its parts are `gapFactor`
(Minetti), `computeGrades` (an altitude window, else intervals.icu's
`grade_smooth`; the altitude the splits and climbs report, #297) and `gapGrades` (that grade averaged over a centred 100 m
window, clamped to ±30%, plus a noise measure). `splitAnalysis.ts` imports
them rather than re-deriving them, along
with `MAX_SAMPLE_GAP_SECONDS` and the HR, cadence and power averages
(`addSensorSample`, `sensorMeans`, shared with `intervalAnalysis.ts`), so a hilly split and a
hilly climb are corrected identically. `MAX_SAMPLE_GAP_SECONDS` (10 s) caps
a sample's weight in the HR, cadence and power averages and the aerobic GAP basis only (split and climb GAP is grade-adjusted distance over moving time, not a capped-weight average). Moving
time, and so pace, adds each sample's full gap in every tool (`deriveMoving`
has already ruled the gap moving), and power coverage divides the capped
power weight by the capped weight total. When the hill, interval and aerobic
tools counted the capped weight as moving time, 15 s smart-recording samples
made a climb or rep a third too fast, and a different pace from
`get-split-analysis` for the same stretch (#222). `gapFactor` never sees a raw
per-sample grade. The Minetti curve is convex, so zero-mean grade noise
applied sample by sample still raises the mean factor (Jensen's
inequality): ±5% noise gave a mean factor of 1.03 and ±10% gave 1.13, so a
noisy barometric track made flat GAP 3% to 13% too fast (#45). The 100 m
average cancels the noise and keeps a steady climb's grade exactly. The RMS
of the raw grade around the average measures the noise; above 3 points,
both tools warn that GAP is approximate. Its own contribution is the distance
binner: `binByDistance` accumulates streams into buckets bounded by a
caller-supplied edge list, dividing a sample interval that straddles a boundary
in proportion — which is why the per-km splits and the exact-midpoint halves
behind the verdict come from one function. Halves are cut at half the recorded
distance, never by grouping splits, so an odd split count or trailing partial
cannot skew the verdict. With no elevation data and no `ga_velocity` there
is no GAP basis, not a flat one: `binByDistance` gets none, every
grade-adjusted figure is null, and the verdict is on the clock only. `normalizeHillStreams` drops an
altitude stream with no real samples (an `allNull` stream) for the same
reason, and `interpolateNulls` throws on one rather than fill it with 0.
Elevation gain is the activity's own `total_elevation_gain` when it has one,
so `get-split-analysis` and `get-activity` agree; `ascentFromAltitude`
(valley-to-peak climbs with a 3 m hysteresis) is the fallback.

**An indoor activity has no elevation source and no grade-adjusted pace
(#517).** intervals.icu marks it with `trainer: true` and sends no altitude,
no `ga_velocity`, no `gap` and no `total_elevation_gain`
(docs/api-notes.md). `isIndoor` (`utils/running.ts`) is the one test. The
rules that follow from it each have their own home: `resolveElevation`
returns no source without an altitude stream and `gapBasis` returns null, so
the split tool is clock-only and the hill tool refuses (its text adds that
the run is indoors); `buildActivityWeather` returns null, because the
weather on the record is the weather outdoors; `classifyRest` names no
traffic light; `loadRunStarts` reads no streams for it.

**The athlete's ignore marks do not remove data (#510).** intervals.icu
keeps marked heart rate, pace and time in the activity's own numbers and
streams, and leaves an ignored part out of the activity's curves only. A
tool that removed the data would not agree with intervals.icu for the same
activity, so the stream tools warn instead: `ignoreWarnings`
(`activityIgnore.ts`) is the one home of those sentences.

**Running efficiency has one definition.** `speedEfficiencyFactor` in
`aerobicAnalysis.ts`: metres per minute per heartbeat, so higher is better
and a slower pace at a proportionally lower heart rate scores the same.
`get-aerobic-analysis` applies it to stream averages, `compare-activities`
to each run's grade-adjusted speed (or moving speed, on both sides, when
either run has no `gap`). The aerobic tool's default `gap` basis reads
`gradeAdjustedSpeeds` (`hillAnalysis.ts`): intervals.icu's `ga_velocity`
when `resolveGapModel` chose it, else `velocity_smooth` times the same
averaged-grade GAP factor the hill and split tools use, so it never builds a
second GAP. (The hill and split tools sum grade-adjusted distance over the
moving time their pace uses instead, #298; the aerobic basis stays
velocity-based and sits about 1% faster than distance over time.) On raw speed, an out-and-back course at a steady heart rate
decoupled by -19% one way round and +16% the other; grade-adjusted, both
are about 0% (#74). intervals.icu's own `decoupling` and
`icu_efficiency_factor` never carry a basis label the tool did not compute:
they are the headline only when the caller asks for no basis, and
otherwise sit in their own `intervals_icu` field. `compare-activities` once divided pace by heart
rate instead, where a slower pace and a lower heart rate add up rather than
cancel, and called an unchanged runner "declined" (#42).

**Pace per 100 m and km/h have one home.** `sportSpeed` in
`utils/running.ts` gives `pace_min_per_100m` (Swim, OpenWaterSwim) and
`speed_kmh` (every other type that is not a run) from distance over moving
time. It takes the sport from `speedSport` and converts with `speedDisplay`,
both from `packages/data`, the apps' one rule and conversion, so text and
apps show every type in the same unit, and a swim slower than
`MIN_MOVING_SPEED_MPS` has no pace in either. list-activities, get-activity
(activity and intervals), compare-activities and `intervalLaps.ts` call it.
Walk and Hike get km/h everywhere: `speedSport` gives pace per km only to
`PACE_ACTIVITY_TYPES`. The apps used to show them as pace per km, because
`speedSport` asked `isRunning`, which includes Walk and Hike for their step
cadence, while the text tools showed km/h (#172). A test in
`running.test.ts` checks that the text unit and `speedDisplay`'s unit match
for every type.

**Training-load weeks have one definition.** `trainingLoad.ts` owns the
window (`trainingLoadWindow`: `days` rounded up to whole Monday-to-Sunday
weeks, to the week that holds `endDate`), the timeline (`aggregateWeeks`:
first week with any activity to the window's last week), the weeks the
run-based rules read (`selectRunWeeks`: first week with a run to the last
week, zero-run weeks kept, the partial week apart), and the rules themselves
(`computeWeekWarnings`, `volumeTrend`). `get-training-load` and the
training-load app feed both call them. A window that started mid-week gave a
steady runner a 1-day first week, then a "200% increase" on the next full
week, and a trend that compared the unfinished current week with full ones.
The app also dropped the zero-run weeks that the text tool kept, so the two
gave different warnings for the same weeks (#43). Only the last week can be
partial now (the week in progress, or a week cut off at a past `newest`), and
no rule uses it as a baseline or in an average.

The weekly efficiency counts steady runs only. Which runs are steady is
`isRepSession` in `repSession.ts`, which `list-activities` also asks before it
names reps: intervals.icu groups 1 km auto-laps like reps, and counting groups
left those runs out of the trend (#581). A steady run cut into uneven laps by
walk breaks and crossings is steady there too.

An activity with no `icu_training_load` adds 0 to every load sum, and
intervals.icu's own `atlLoad` has nothing for it either, so whole-body ATL and
CTL are too low as well. Which activities should have had one is
`isLoadMissing` in `trainingLoad.ts`: a run, or any sport with a part load
(pace, heart rate or power). `missingLoadWarnings` beside it writes the text
for both trend tools; `buildTrainingLoadData` puts the same activities in the
week's `warningReasons` and leaves `warning` false, because that flag means a
volume spike (#580). The missing load is named, never estimated.

The timeline and the run weeks used to stop at the last week with activity,
so a layoff that was still going on did not count: an athlete who had not run
for 2 weeks got the averages and a "limited data" trend of the weeks before.
Both now run on to the window's last week. The warning compares a week with the
average of the complete weeks before it, not with the whole period: with a
whole-period average, the layoff lowered the average and flagged the normal
weeks before it.

`computeWeekWarnings` has one rule: a week over 1.5 times the average of the
4 complete weeks before it (the acute:chronic ratio; 3 weeks at least). A
rise of over 30% on the previous week warned about every normal week after a
recovery, taper or illness week, and a second "unusually high" rule flagged
the same weeks again (#60). So that the first weeks of a window have an
average, `trainingLoadWindow` reaches 4 weeks further back
(`baselineStartDate`) and `loadTrainingLoadInputs` returns those runs as
`baselineRuns`. `baselineWeeks` turns them into weeks, and `selectRunWeeks`
reads them only as the baseline: they never get a row, a total or a warning.

**CTL/ATL/TSB numbers have one home each** (#75), all in `fitnessTrend.ts`.
`ctlAtlTsb` turns raw CTL and ATL into display values: TSB from the raw
values, then each rounded to 0.1. The recurrence, the whole-body wellness
series (`fitnessTrendWellness.ts`) and `get-wellness` all use it. `ctlDelta`
(and `tsbDelta`) gives the change over N calendar days to the last day,
looked up by date, or null when that day is missing. `get-fitness-trend`'s
`ctl_7d_delta`, the steep-ramp bands and the fitness-trend app all read it;
the app gets it as `ctl7dDelta` in its payload, because an MCP App cannot
import server code. The app used to count 7 rows back, and a whole-body
series leaves out days with no wellness, so with 2 missing days it described
9 calendar days as "the last 7 days" and gave a different number from the
text tool. `loadFitnessTrend` passes both the deltas and the bands a
`TREND_LOOKBACK_DAYS` (7) lookback: run-only cuts it from its runway, and
whole-body reads it in the same wellness request, which starts 7 days
before the window. The lookback days are prior days only: never in the
series, the gaps, the seed or a band. Without it the first 7 days of a
window had no prior day, so a 7-day window showed no ramp and no
`ctl_7d_delta`, and a ramp that started in week 1 was dated a week late
(#224). The loader computes `ctl7dDelta` once; the text tool and the app
payload both read that value.

**HR zone bounds have one home.** `resolveHrZones` in `activityZones.ts`:
the activity's own `icu_hr_zones` first, else the Run sport settings group
when its `types` names the activity's type, else no zones with a note.
`get-activity` (`hr_zones`) and `get-running-summary` (`hr_zone_summary`)
both call it; each only shapes the result.

`zoneRanges` in the same file turns ascending upper bounds into ranges:
zone 1 starts at 0, and each later zone starts at the previous zone's upper
bound. `buildZoneSet` (an activity's zone time) and `athleteZones.ts` (the
athlete's settings: HR and pace zones) both call it. `athleteZones.ts` also
holds the LTHR and max HR checks against intervals.icu's HR curves and the
threshold pace check against its critical speed, used by
`get-athlete-zones`. The LTHR estimate follows intervals.icu's own rule
(`lthrEstimate`): the higher of the best 60-minute heart rate and 98% of the
best 20-minute heart rate, both of the last 90 days.

**Route suggestion rules have one home each.** `bestRepeatHill`
(`hillAnalysis.ts`) finds the 60-200 m stretch at 5-12% for hill repeats,
reusing the GAP grades. `startClusters.ts` groups recent run starts (300 m,
recency weighted) into the athlete's usual start; a past run's track carries
the altitude `resolveElevation` chooses, and the run's climb is from the same
stream (#509, #682). `routeCandidates.ts` holds
the candidate rules: past-run matching, the terrain bands (the
athlete's own thirds of climb per km, 8 and 20 m/km under 10 runs) and the
3 m climb hysteresis for generated routes. `routeOsmStats` (`osmIndex.ts`)
measures each candidate against the local OpenStreetMap index.
`routeScore.ts` is the one home of the score: its weights, known lines
(`lineShares`, built once per call from the loaded runs; its line-follower
index is `lineFollowers`) and the per-route
notes (`routeNotes`). `corridors.ts` is the one home of corridor names
(`corridorKey`, `matchCorridor`), the stretches found in history
(`foundStretches`), covering runs (`coveringRuns`), runs passing one or two
places (`runsThrough`), found stretches or corridors on the same line
(`linesOverlap`), a corridor via's directions to try (`directionCombos`: up
to 4, shortest straight-line joins first, each built and scored) and whether
a run follows one (`followsCorridor`, on the rule of `corridorPasses`). A stitched suggestion is stored as its
sections (run, corridor, routed join), except an out-and-back, which is one
section. `placeNear` (`osmIndex.ts`) names a point: the smallest park it is in
or within 50 m of, else the nearest named way within 60 m; it names the ends
of found stretches. `retracedM` (`routeGeometry.ts`) follows `findSpurs`'s
rule. `routeSuggestions.ts` scores every candidate after the OSM measures,
orders them by score, and composes them for `suggest-run-route` and the
`route-map` suggestion mode (`buildSuggestionsMapData`), so the text and the
map offer the same routes. Its ORS budget is per call (12 calls, at most 2
per seed), and the first non-cancellation ORS failure stops generation for
the rest of that call, keeping the routes already made. `historyLegs.ts`
holds the stitched via route rules: where a run passes an anchor, the section
between two (the run's own direction first), the no-retrace rule, same-line
grouping, which combinations are built and where ORS fills. `coarseVia`
(`routeSuggestions.ts`) refuses a via placed no better than a suburb, or on a
place lacking words of its text, for every tool that takes one. A via is a
point or, for a named park, its point and `parkReach` (`osmIndex.ts`);
`nearVia` (`routeCandidates.ts`) is the one pass test, used by past-run
matching, stitched sections and the stitched route check.

**Stored routes have one home per rule.** `routeStore.ts` is the only
module that reads or writes the route files (see [Stored routes](#stored-routes)).
`routeGeometry.ts` holds the track math every stored-route surface shares:
cutting a track at a distance (`sliceTrack`, interpolated ends), joining
(`concatTracks`, counting each straight seam), `nearestOnTrack`, the
version diff (`trackDiff`) and carrying a km from one version to another
(`mapDistance`), and `JOIN_GAP_M` (30 m). `routeBuilder.ts` holds the
rules: how sections are built and joined, each amend operation, the
routing budget, and the summary (`summarizeRoute`) that `stitch-route`,
`amend-route` and the route map all read, so the text and the map give the
same km. It reuses `fitToTarget`, `resolvePlace` and `orsProblem` from
`routeSuggestions.ts`, `stretchWaypoints`, `thereAndBack` and
`trackClimb` from `routeCandidates.ts`, and the budget of 12 calls.
`routeExport.ts` writes GPX and GeoJSON; `staticMap.ts` draws the PNG a
client without MCP Apps gets.

**Run types have one home.** `PACE_ACTIVITY_TYPES` in `packages/data`
(`activity-types.ts`: Run, TrailRun, VirtualRun), because `speedSport` there
needs it; `utils/running.ts` re-exports it for the server.
`get-running-summary` accepts exactly these, and `fitnessTrend.ts`
re-exports them as `RUN_TYPES` for the run-only series and
`get-training-load`. The step-cadence types (`isRunning` in the same file,
re-exported by `utils/running.ts`) add Walk and Hike on purpose: those have a
step cadence but no pace. The apps' `cadenceLabel` and the text tools'
`cadenceSpm` both read that one list.

**Stream wire precision has one home.** `STREAM_DECIMALS` in
`streamPrecision.ts`. `get-activity-streams` and the chart and route-map app
payloads all round with it, so a precision change reaches all three at once
(see [Streams](#streams)).

**Best efforts inside one activity have one home.** `bestEffortWindows` in
`activityBestEfforts.ts`: for each start sample, the first sample whose
distance reaches the target, with the elapsed time scaled to exactly the
target. This is intervals.icu's own pace-curve rule (it reproduced 313 of
313 activity-curve points, docs/api-notes.md), so `get-best-efforts` with
an `id` agrees with the same tool over a window at every distance the run
fully covers. (A run a few metres short of a distance has no stretch of it,
but over a window it can count for a nearby curve point, such as 21000 m
for a half marathon.) `topN` picks the fastest stretches that do not
overlap. `stopped_seconds` reads the loader's `moving` stream with
`velocity_smooth` loaded, as `get-split-analysis` does, so a stop has one
definition: an auto-pause gap, or a sample under 0.5 m/s.

**Taper solving.** `fitnessTrend.ts` owns every CTL/ATL/TSB number, including
the forward-looking ones — `plannedLoads` projects a prescribed load instead of
rest, and `solveTaperPlan` finds the weekly load taper that lands on a target
form on a target date. TSB after n days is linear in the daily loads, so two
projections (rest, and the taper shape at scale 1) pin a line and the exact
scale follows — no bisection, no tolerance. The solver scales only the last
`TAPER_SOLVE_DAYS` (28) days; earlier days hold at the recent daily load. A
day's load lowers race-day TSB only within about 15 days of the race, because
fatigue decays faster than fitness, so load further out leaves more fitness
than fatigue by race day. Scaled over every day, the default shape's line
turned flat at about 35 days and sloped up from about 38, and the plan
contradicted itself: "complete rest falls short" next to 0 load for six weeks
(#221). Over 28 days the line slopes down; the two clamps are the honest
answers: a target even complete rest cannot reach in time, and one that would
take racing every day (`MAX_TAPER_DAILY_LOAD`). Both report the form that actually lands rather
than inventing a plan. Keep new projection math here, not in a tool —
`get-fitness-trend` and the fitness-trend app both read one solve.

The solver sizes its day array from the distance to the target date, so the
date is checked before any fetch: `taperTargetDateError` requires a real
calendar date, after today, and at most `MAX_TAPER_DAYS` (180) ahead. The text
tool and both app tools call it. Before #44 the date had only a regex check:
a typo like 2062-10-17 gave a 13,170-day plan of about 950 KB, 9999-12-31
overflowed the call stack in `Math.max(...shape)` (now a loop), and
2027-02-30 rolled over into March.

**Calendar projection (#303).** With `calendarPlan`, `loadWellnessFitnessSeries`
widens its one wellness read to today plus `projectDays` and returns the
future rows as `planned`; `loadFitnessTrend` uses them as the projection and
reports `projection_source: "intervals.icu calendar"`. They go through
`ctlAtlTsb` only, never `projectLoads`, which feeds one load into both CTL and
ATL while these rows carry separate `ctlLoad` and `atlLoad`. Whole-body and
window-ends-today only; elsewhere the option is ignored with a warning.

intervals.icu has a row for every future day, planned or not, so the rows do
not show where the plan ends (#579). `calendarPlan.ts` finds it: the last day
with a planned workout (`listPlannedWorkouts`, read `PLAN_GAP_DAYS` past the
projection) or with a load, unless the next workout follows within
`PLAN_GAP_DAYS`. It also words the warnings, so the tool, the card and the
view's own text agree. A date form turns positive after that day goes to
`restPositiveDate`, never `tsbPositiveDate`: the output field is read as the
plan's result, and the warning carries the later date. A failed calendar read
degrades to the last day with a load (`certain: false`); a cancelled call
still stops.

**The athlete's loads after the calendar (#618).** `plannedLoads.ts` holds the
rules for `plannedLoads`: how far the projection runs, the entries outside it,
and `continueWithPlannedLoads`. That function keeps intervals.icu's rows up to
the plan's end and runs `projectLoads` on from there. Its seed is the raw row
(`plannedSeeds`), because the displayed rows are rounded to 0.1 and a rounded
seed moves later days. `calendarPlanEnd` is then null, so no surface calls the
later days rest; `plannedLoadsAfter` marks the hand-over.

**Past windows (#80).** `get-training-load`, `get-fitness-trend` and their
app pairs take an optional `newest`, and `days` counts back from it: a
look-back that ends on a past date, which fits the naming scheme (Input
validation, below). `resolveWindowEnd` (`utils/localDate.ts`) is the one
home for that end. It turns `newest` and today into a `WindowEnd`
(`endDate`, `today`, `endsToday`), and it refuses a `newest` after today
before any fetch, because wellness after today is intervals.icu's projection
(docs/api-notes.md). A `newest` equal to today resolves exactly as an
omitted one, so the two calls send the same requests. The callers pass the
`WindowEnd` to `loadTrainingLoadInputs` and `loadFitnessTrend`, so neither
loader reads the clock. A past window solves nothing forward:
`loadFitnessTrend` drops `projectDays`, `plannedLoads` and `taper` when
`endsToday` is false and adds the past-window warning, and the callers skip
`taperTargetDateError` then. `trainingLoadWindow` ends a past window on a
complete week when `newest` is a Sunday; otherwise its last week is the
partial week (`partialWeekStart`), treated like the week in progress.

**Form turning positive has one rule.** `tsbPositiveFrom` in `fitnessTrend.ts`
sets `tsbPositiveDate` for the run-only, whole-body synced and whole-body
lagging paths: today when today's raw TSB is already ≥ 0, else the first
projected date it reaches 0. The projection starts the day after today, so
before #44 a form of +12 today read as "returns positive" tomorrow. The
callers print `tsbPositiveDate === today` as "already positive today".

**Warning bands.** `trendBands` dates every stretch, and `computeFlags` is
the subset that runs to the last day, so the chart and the prose agree. Fresh
bands have hysteresis (start at `FRESH_TSB` +15, hold until TSB drops below
`FRESH_EXIT_TSB` +12), merge across a gap of up to `FRESH_MERGE_GAP_DAYS` (2),
and need `FRESH_MIN_DAYS` (3) unless they run to the last day. Before #44, TSB
moving around +15 for 42 days gave 8 fresh bands, 6 of them 1 day long, and
the chart showed stripes. Reasons are in the present tense only for the bands
that are also flags; a band that ended earlier reads in the past tense. In a
past window, a band that runs to the last day gets a dated reason, not a
present-tense one (`trendBands(series, { endsToday: false, endDate })`).
When the series stops before `endDate` (a trailing wellness gap), the reason
calls its last day "the last day with data in the window", not "the end of
the window".

**Interval detection pairs by adjacency.** `computeIntervalAnalysis` in
`intervalAnalysis.ts` builds work segments and rests in one ordered pass, and
each rest records the segment that ends right before it. The rests and
segments were paired by array position (`segments[i]`, `rests[i - 1]`), so a
standing start (a rest with no segment before it) judged every later rest by
the segment after it (#47). The near-max HR share is measured against the
athlete's max HR (`athlete_max_hr`, else the top `icu_hr_zones` bound), never
the run's own peak, which made an easy run read as hard. The lap path drops
sliver laps rather than the whole lap set (the 15 s minimum only for an
unlabelled lap; a WORK lap with any speed is never a sliver), and needs 2 blocks of consecutive
fast laps with slower laps between; `selectCleanWorkLaps` holds the lap
rules, including the stricter test for 1 km or 1 mile auto-laps, the cut
of a slow warm-up or cool-down lap at the edge of the first or last block, and
the refusal of a steady run that walk breaks cut into uneven stretches. The
fast factor itself stays on the median lap: a time-weighted median would be the
rep pace of a session that is mostly reps.

**Similar sessions have one definition.** `intervalSimilarity.ts` holds the
typical reps (within 20% of the median rep time), the interval-search band
and the same-structure test. `get-interval-analysis` reads each candidate's
reps with `repsFromLaps` (`intervalAnalysis.ts`), the lap rules of its own
analysis, so a candidate is measured with the lap rules of the main analysis
(a stream-sourced session is compared with candidates' laps). The search and the bulk read are optional reads: when one
fails, the main analysis still comes back, `similar.status` is
`unavailable`, `unavailableReason` (`tools/_errors.ts`) words the cause, and
the raw message goes to the operator log.

**Weather has one home.** `activityWeather.ts` builds every tool's
`weather` (`buildActivityWeather`): intervals.icu's weather service, else
the file's own average temperature, and the humidity of the FIT file
(`fitWeather.ts`, which reads HealthFit's session humidity field and
Garmin's `weather_conditions` messages and never throws). The dew point
(`dewPointC`, Magnus formula) comes from the file's own temperature and
humidity, never from one source's temperature and another's humidity. The
comparison's weather difference and its note (`weatherDifference`,
`weatherNote`, more than 5 °C of dew point) live there too. So does the
temperature of an earlier half of a block against a later one
(`compareTemperatures`, for the efficiency and long-run trends of
`get-training-load`):
list rows only, one source for both halves, and no comparison when none
covers both.

The wind and rain come from the activity record (`windOf`, which also reads a
weather summary, and is the one place m/s becomes km/h). `windNote` compares
two activities' headwind shares, and `loadWindByHalf` reads the wind over each
half of a run for get-split-analysis: two requests, and none unless the record
already has wind, because asking intervals.icu for missing weather can make it
analyse the activity again (docs/api-notes.md). The wind is modelled, so no
pace is corrected for it.

**Where two runs' difference starts has one home.** `compareKmSplits` in
`kmComparison.ts` pairs two runs' 1 km splits, which come from
`analyseSplits` (`tools/getSplitAnalysis.ts`), as get-split-analysis' own do,
so a km is the same km, pace and GAP in both tools. Its
efficiency is `speedEfficiencyFactor`. The verdict fits a least-squares line
to the per-km efficiency gap against the km number (a km without heart rate
does not shift the others): 3 points or more of change from the first km to
the last is growing drift, less is a constant offset.

**Cadence against pace has one home.** `PACE_ZONES`, `computeZoneStats` and
`cadencePaceRegression` live in `@intervals-mcp/data` (`cadence.ts`), so the
cadence-trends app's By pace view and view-cadence-trends' text
(`cadenceTrendLines`) state the same zones and slope. The zones are the
athlete's: `cadencePaceZones` (`athleteZones.ts`) turns the Run sport
settings' threshold pace and pace zones into min/km limits from the same
`zoneRanges` as get-athlete-zones, and the feed carries them
(`paceZones`, `paceZoneSource`). The fixed `PACE_ZONES` (4:00, 4:30 and
5:30 /km) are only the fallback when the settings have no threshold pace
or the read fails. Runs with a recorded distance under 1 km
(`MIN_CADENCE_RUN_DISTANCE_M`) are left out and counted (`excludedShort`),
as cadence-less runs are.

**The decoupling and efficiency factor computed from streams have one
path.** `streamAerobicAnalysis` (`tools/getAerobicAnalysis.ts`) reads the
streams, converts speed to grade-adjusted speed on the gap basis, excludes
the warm-up and runs `computeAerobicAnalysis`. get-aerobic-analysis and
get-running-summary (which fills a missing intervals.icu value from it)
both call it.

### Card sentences

Card sentences are built where their numbers are: `trainingLoad.ts`,
`fitnessTrendApp.ts` and `wellnessTrendApp.ts` write the takeaways,
`loadFitnessTrend.ts` and `plannedLoads.ts` the notices. The daily brief shares
its words with them: `formState` (`fitnessTrend.ts`), `usualAveragesText`
(`wellnessBaseline.ts`) and `isRecentWeek` (`trainingLoad.ts`), so the brief and
a card cannot disagree. `activitySummary.ts` divides distance by moving time, as
`get-activity` does, instead of the record's `average_speed`, which can be the
device's own.

## OpenStreetMap index

Route suggestions score candidates partly on road crossings, signals, off-road
paths, main roads and parks. These come from a local index, never a live
OpenStreetMap API (the public instances were too slow and often down, see
docs/api-notes.md). The source is the `.osm.pbf` at
`OSM_EXTRACT_URL` (a BBBike city or a Geofabrik region), read in-process by
`osmPbf.ts` with `pbf` and `node:zlib`; there is no osmium. The index covers
a 25 km square around `HOME_START` (`areaAround`); with either setting
missing it is off and one startup line says so.

`osmIndexBuild.ts` builds it in three passes over the file: the outer ways
of park and water multipolygons, then the nodes inside the area (crossings
and signals among them), then the ways, stored as runs of their in-area
points. Memory grows with the in-area nodes (about 16 bytes each), not with
the extract. Classes: `path` (highway footway, path, pedestrian or track; a
shared path as `highway=cycleway` with `foot=designated` or `yes`, or
`designation=shared_path`; not `footway=sidewalk` or `crossing`, the street
footpath in Australian tagging; not `foot` or `access` of `no` or
`private`), `main_road` (trunk, primary and secondary, with links),
`park_edge` (`leisure=park`), `water_edge` (the water's edge:
`natural=coastline`, `natural=water` and `waterway=riverbank`) and
`green_edge` (any other `waterway` except drains, ditches and anything
tagged `tunnel=culvert` or `tunnel=yes`). Multipolygon outer ways take
their relation's class, and a closed ring other than a coastline counts as
an area only when the whole way is inside the area. Named parks
also keep their whole outline (a closed `leisure=park` way, or every outer
way of a park multipolygon); one cut by the area or extract edge is left out.
Crossing and signal nodes under 25 m apart merge into one stop, so a
junction's signal node and its crossings count once. A stop counts once
per pass, so an out-and-back that crosses a road on its leg counts it twice
and keeps the leg's rate per km.

The index is one SQLite file, `DATA_DIR/osm/index.sqlite`, opened with
`node:sqlite` because the tests run under Node as well as Bun. Tables:
`meta` (schema version, area, coverage, source URL, etag, last-modified, data date,
built and checked times), `ways` (class, ring flag, points as a Float64
blob), `way_cells` and `stop_nodes`, both keyed by 0.01 degree cell (about
1 km), and `parks` (name, bounding box, outline ways as one Float64 blob
with NaN pairs between ways; `parkReach` tests inside by even-odd over the
segments, so the ways need no joining). Schema 3 adds `named_ways` (every
named way, its points as a Float64 blob) and `named_way_cells`, which
`placeNear` reads. Schema 4 splits the old `green_edge` class into
`park_edge`, `water_edge` and `green_edge`; an index of an older schema is
not read and is rebuilt at the next refresh, so route measures are null
until that build lands. A missing file is looked for again on every read, so a build that
lands is seen without a restart.

`osmIndexRefresh.ts` runs at startup and daily, outside any tool call. It
rebuilds when the index is missing, was made for another URL, area or schema
version, or was last checked over 7 days ago. The download sends
`If-None-Match` and `If-Modified-Since` from the stored meta; a 304 only
updates `checked_at`. Otherwise the file is saved, built into
`index.sqlite.tmp`, renamed into place, and only then is the read handle
dropped, so a reader in between cannot reopen and cache the old file. A
fetch is capped at 30 minutes. A failure logs one line, keeps the old index
and waits for the next daily check. Plain `fetch`, not `FetchClient`: this
is a background file download, not a cached API read.

The index also stores `coverage`: the area intersected with the extract's
header bounding box (just the area when the header has none). Only nodes
inside it are kept, `routeOsmStats` returns null for a track leaving it, and a
build with no node in the area fails. The configured square stays in `area`,
which the refresh compares. `openIndex` also returns nothing once
`OSM_EXTRACT_URL` or `HOME_START` is unset.

`routeOsmStats` reads it: the route is sampled every 10 m. A sample counts
as on a path within 15 m or on a main road within 20 m of a way of that
class, only when the way's heading is within 30 degrees of the route's, so
a crossing street does not count as running along it. It counts as green
within 50 m of a park, water or waterway edge, or inside a ring (as before
the split); as by a park within 50 m of a park edge or inside a park ring
(`park_share`); and as on the waterfront within 50 m of a `water_edge`
(`waterfront_share`; inside a lake ring, on a bridge or pier, does not
count). Crossings are the
merged stops with a node within 12 m of the route, per km, and signals the
signalised ones among them. It returns null without an index, when any
point lies outside the coverage, or for a track shorter than a sample.
`osmIndexInfo` reports `unconfigured`, `missing` or `ready` with
the data date and the days since the last successful check;
`routeSuggestions.ts` (`osmWarnings`) turns them into one warning for
routes that could not be measured, and another when the last check is over
14 days old.

`shoreIndex` reads the water's edges (`water_edge` ways, as stored) and
the off-road paths and named ways within a radius of a start, for the
waterfront loops of `waterfrontRoute.ts`: its `snap` gives the nearest point
within 50 m on a path heading within 30 degrees of the edge, else on any
named way.

`summarizeRoute` (`routeBuilder.ts`) measures a stored route's whole track
too, so `stitch-route`, `amend-route`, `export-route` and `view-route-map`
share one path share and never blend the index's meaning with
OpenRouteService's footway share (which counts street footpaths). A track
the index does not cover keeps the OpenRouteService share over its routed
sections. A section's own share stays as stored.

## Per-call telemetry

`dispatchToolCall` is timed end to end and emits one structured JSON line per
call via `telemetry.ts`: the finish time (`ts`), tool name, duration, outcome,
the failure (`error_class`, `http_status`), the rate-limit snapshot, which
client made the call (`era`, `client_apps`, `client_elicitation`,
`client_extensions`, `client_name`, `client_version`) and the
W3C trace ids (`trace_id`, `parent_id`). The timer starts **before token
resolution**, so a not-connected call is recorded too — it cost the caller a round trip. A
handler returning `isError` counts as an error alongside a throw, or the
counters would flatter the server. A call whose client cancelled or
disconnected records outcome `cancelled` instead. It counts in `calls` and
`cancelled`, not in `errors`: a client leaving is not a server error.
`recordToolCall` can never fail the call it describes: the snapshot read and
the serialize are both guarded, because a logging fault turning a successful
call into an error is worse than a missing log line. The rolling counters back
the authed half of `/health`.

`recordToolCall` stamps `ts` once and uses it for `last_called_at` too. It
bounds the two client strings and the tool name, which is client text when the
tool is unknown: trimmed, stripped of control and format characters and line
separators (a client controls them, and a bidi override could hide text in a
terminal), made well-formed, and cut to 64 code points. A name that is empty
after bounding logs as `unknown`. The `/health` counters key on the name only
for a dispatched tool; every unknown tool shares the one `unknown` key, so a
client cannot grow the map.
`parseTraceparent` reads the ids from `_meta.traceparent` and accepts only a
valid W3C value: lower-case hex, no all-zero id, not version `ff`, and for
version `00` exactly four fields. The `tools/call` handler passes the ids to
`dispatchToolCall` as `trace`.

`error_class` and `http_status` come from the call scope. `toolErrorText`
notes them with `noteCallFailure` (see below), so every catch block that
translates an error reports it without its own code. The two kinds of branch
that return `isError` without it note the error with `notedErrorText`: the stream tools'
`IntervalsStreamsUnavailableError` and analysis-error branches, and
the two ambiguous-write branches of each write tool. The last note wins. A call
that returns `isError` with no note, such as an argument refusal, logs the
`ToolErrorResult` sentinel. An unknown tool and an `invalid_args` call carry no
failure; their `outcome` says why.

The client fields come from the request envelope. The `tools/call` handler
reads the `io.modelcontextprotocol/clientCapabilities` and
`io.modelcontextprotocol/clientInfo` keys off `ctx.mcpReq.envelope` (the
shipped envelope type is `{}`, so by key, with a cast) and passes
`client: { rendersApps, name }` to `dispatchToolCall`. `client_apps` is
`clientSupportsMcpApps(capabilities)`: the client advertised
`io.modelcontextprotocol/ui` with `text/html;profile=mcp-app`. The same
boolean reaches each handler as the fourth argument (`ToolCallContext`), and the
`view-*` handlers use it for their first line only (`viewHeader`,
`viewResult`): `Interactive <kind> shown.` to a client that advertised MCP
Apps, and "may not show" to any other, so a result never claims a chart to a
host that does not render one (#77). Every client then gets the chart's data:
the text twin's own text, run in the same call with the view's arguments, or
the view's own lines when it has no twin or the twin fails (docs/tools.md
lists the pairs). A call dispatched without client information records
`client_apps: false`. The log field is how an operator sees how many calls
come from clients that do not advertise MCP Apps.

`client_elicitation` is `clientSupportsFormElicitation(capabilities)`: the
client advertised `elicitation` with form mode, or with no mode named, which
the spec reads as form only (#417). The same boolean reaches the handlers
as `ToolCallContext.clientElicitation`, which turns on the write
confirmation below. A 2025-era request has no envelope, so like
`client_apps` it logs `false` there; the write tools do not run on that path
anyway. A call that returned `input_required` logs that outcome; it counts
as a call and not as an error.

The reverse also happens: a host can render the app for a client that did
not advertise it. On 2026-10-10 (Sydney) the Claude iOS app showed its
"Failed to load this connector" card for `view-activity-chart`,
`view-activity-zones` and `view-training-load` calls from a cloud agent
session, whose client did not advertise the extension (each result had the
"cannot display" text). The app loads the card through claude.ai's own
2025-11-25 client whichever client made the call, and the server refused that
era then (see Runtime and transport). Hiding the `view-*` tools from clients
that do not advertise the extension (#143) would also hide them from a
session like that one, whose host can render the card. The server cannot see
that the host renders the card: the request comes from the cloud agent's
client, and its capabilities are all the server gets (the 2026-07-28
revision has no `initialize` to read them from instead). So since 2026-10-10
such a client reads that the chart "may not show", which is true either way,
and no longer that it "cannot display" one.

The records stay with the operator: the stderr line and the `/health`
counters. The server does not advertise the `logging` capability, because
the 2026-07-28 revision deprecates it (SEP-2577), and a record holds nothing
the caller does not already know (#72). A request that carries the
`io.modelcontextprotocol/logLevel` envelope key gets its normal response and
no `notifications/message`.

**Reads and clients (#607).** `recordSurfaceRead` writes one `mcp_read` line for
each served `skills/get`, `prompts/get` and `resources/read`, after the answer is
built, so a refused read writes none. The whole of it is guarded: a logging fault
never fails the read. `name` is always the server's own text (a skill URI from
the catalog, a prompt or app name, or the fixed `route-export`), and a prompt's
arguments are never passed to it. `requestClient` in `server.ts` is the one
reader of the envelope for both lines. `recordToolCall` and `recordSurfaceRead`
also count per client for the authed half of `/health` (`clientStats`): 20 names
at most, then `other`, because the client controls the name.

### Rejected requests

`mcpEndpoint.ts` writes one `mcp_rejected` line for each answer of HTTP 400 or
above, except a client-closed 499 (#69) and the 405 to a GET or DELETE, the
spec's "no standalone stream" answer that claude.ai's 2025-era app loader
gets once per chart card (#325). The SDK reports a handler failure
through `onerror` while it builds the response. A private, exchange-scoped
`AsyncLocalStorage` (unrelated to `callScope.ts`) collects those reports for
the exchange that caused them. `handleRequest` reads them once the response
is known and folds them into the one line, so a rejected exchange never
prints a second `MCP handler error:` line. The first report is the `reason`.
A 5xx keeps its stack inside the line, bounded by `telemetry.ts`.

A report that arrives after the response, such as a stream that fails
mid-body, finds `answered` set and prints as `MCP handler error:`, as does a
report for an exchange that was served. The endpoint reads the JSON-RPC code
from a clone of the response. It describes the request from the parsed body
(a batch by its first element) and never reads the `Authorization` header.

`mcpAuth.ts` writes the line for a 401, because that answer never reaches the
endpoint. It does not parse the body, so that line has header-derived fields
only. `/health` and the HEALTHCHECK use `requestHasValidSecret`, which does not
log. It reads the `Authorization: Bearer` header only, never a `?token=`
parameter (#413): a URL lands in tunnel logs and browser history, and the
same secret authorises the write tools.

## Progress notifications

A caller's `progressToken` becomes a `ReportProgress` closure (`progress.ts`),
passed to every handler as its third argument — always present (`NO_PROGRESS`
when none was requested), so a tool never checks whether progress was asked
for.

- `progress` is a plain **tick counter with no `total`**, and the count lives
  in the message: the spec requires one token's progress to strictly increase,
  and a call with several phases ("page 3 of ?", then "activity 87 of 120")
  cannot carry two denominators in one monotonic number.
- The throttle is **time-based** (`MIN_PROGRESS_INTERVAL_MS`): a pool finishing
  50 activities in a second is one line of news, not 50.
  `important: true` bypasses it for phase changes and rate-limit aborts.
- Counts from a bounded pool are completion-ordered, not index-ordered.
- `listActivities` (`intervalsClient.ts`) takes the reporter as an optional
  third argument and reports each window of a scan longer than its 366-day
  cap ("window 2 of 2"); callers pass theirs through. A run-only lookback of
  515 days is 2 requests (#321), and before #51 it sent nothing between them.
- Sends are fire-and-forget; every failure is swallowed.
- Client side, `useServerToolData` and `useServerToolFetcher` (per key) share
  `progressCallOptions`. It sets `resetTimeoutOnProgress` (so a live sweep is
  not killed by the host's default timeout), and each hook exposes the latest
  message for `LoadingState` to render.

## Cancellation

`callScope.ts` holds the per-call state below the handler: an
`AsyncLocalStorage` with the call's abort signal (#70) and the failure that
the call's log line reports (#69). Facts a handler needs to see
stay in `ToolCallContext`. `dispatchToolCall` opens the scope once, from the
`signal` the `tools/call` handler passes (`ctx.mcpReq.signal`). The scope
covers argument validation, `"latest"` resolution and the handler.
`FetchClient` reads it. Work meant to outlive a call must not start inside
one. `liveCalls()` counts the open scopes, for background work that gives way
to calls (`trackIndexFill.ts`).

The SDK aborts `ctx.mcpReq.signal` when:

- the client closes the request. A 2026-07-28 SDK client does this for a user
  cancel and for its own timeout. The endpoint then answers 499 with no body.
- the SSE response stream is cancelled.
- shutdown runs `mcp.close()`.
- the response has been written. This happens after every call.

A `notifications/cancelled` sent as a separate POST reaches a fresh
per-request server and does nothing.

A cancel reaches the server only when the HTTPS tunnel or reverse proxy closes
its upstream request when the client goes.

`FetchClient` reads the signal once per request and stops a cancelled call's
upstream work:

- A caller's own read combines the call signal with the per-attempt timeout
  (`AbortSignal.any`), so a cancel aborts an attempt on the wire.
- The timeout is created when the attempt starts, never while the attempt
  waits in the pacing queue. A queued request therefore cannot time out
  before it is sent.
- After a cancel, no attempt, retry, backoff or pacing wait starts. A queued
  caller leaves and gives its slot back.
- `CallCancelledError` is classified before the timeout check, so a cancel is
  never a `RequestTimeoutError`. Its `cause` is the abort reason.
- Coalescing: a cancelled waiter detaches. The last waiter to leave abandons
  the shared read. Its waits and retries stop. An attempt already on the wire
  runs to its outcome and may fill the cache, because intervals.icu already
  has the request. An abandoned read is never joined.
- Writes: a write that has not started never starts. A write that has
  started is never interrupted. A `CallCancelledError` from a write
  therefore means it was not sent.
- A cache hit is still served to a cancelled call.

Above `FetchClient`:

- The write tools (`log-activity`, `update-activity`, `update-wellness`,
  `update-gear`)
  treat `CallCancelledError` from the write as a definite non-write
  (`isDefiniteWriteRejection` in `tools/_errors.ts`). The write never left,
  so the text is a plain failure, not "may already have been applied".
- `finish` in `dispatchToolCall` records outcome `cancelled` when the signal
  has aborted. It reads the signal before it returns, because the SDK aborts
  it after every response. The SDK drops the result of an aborted call.

There is no whole-call deadline. The 2026-07-28 SDK client already turns its
own timeout into a cancel. A server deadline would need new error text and
could cut a legitimate long scan. The `cancelled` counter shows first whether
stuck calls happen.

Shutdown exits right after `mcp.close()`, so a call cut there may not get its
`tool_call` line.

## API key access

`dispatchToolCall` resolves the intervals.icu API key once per call via
`getIntervalsApiKey()` (`apps/server/src/config.ts`) and passes it to the
handler as its second argument. Tools never read
`process.env.INTERVALS_API_KEY`; adding a tool means accepting
`(args, token)`, not adding a guard. A missing or blank key throws a typed
`MissingApiKeyError`; dispatch maps that to one not-configured message naming
`INTERVALS_API_KEY`. The startup time zone lookup (`athleteTimeZone.ts`) is
the one caller of `getIntervalsApiKey()` outside dispatch.

## Configuration and time zone

`checkConfig()` (`config.ts`) is the startup gate. It checks every variable
at once, and `index.ts` exits 1 on any error. `index.ts` stays a thin shell
that coverage excludes, so the logic lives in tested modules, and
`scripts/docker-smoke.sh` proves the exit on the image's Bun.

`getTimeZone()` is the one synchronous home for the zone every local date
uses: "today", default date windows, and the server instructions.
`timeZoneSetting()` returns the same zone with its source (`env`,
`intervals.icu` or `fallback`) for `/health` and the startup log. The
athlete's zone is module state in `config.ts`, so none of the callers change
and `config.ts` never imports the client (no `config` to `intervalsClient`
cycle).

- **Precedence.** A `TZ` other than exactly `UTC`, then the athlete's zone,
  then the process zone (UTC when Intl cannot name a usable one). Exactly
  `UTC` counts as unset because `docker-compose.yml` injects `TZ=${TZ:-UTC}`;
  `Etc/UTC` pins UTC. An invalid `TZ` never reaches `getTimeZone()`, because
  `checkConfig()` stops startup for it.
- **Startup wait.** `index.ts` awaits `initAthleteTimeZone()` before
  `Bun.serve`, because `getTimeZone()` is synchronous at every call site,
  including the instructions `createServer` builds per request. The wait is
  bounded (`TIME_ZONE_STARTUP_WAIT_MS`, 5 s); a late answer still applies,
  and the next request sees it.
- **Re-runs.** Only after a transient failure (429, Cloudflare challenge,
  timeout, 5xx, network fault, schema mismatch): after 1, 5 and 15 minutes,
  then hourly. This is a one-shot startup task run again, not an HTTP retry:
  each run goes through `FetchClient`'s own bounded retries and pacing. A
  Cloudflare challenge (`response.cloudflareChallenge`) is a 403 that never
  reached intervals.icu, so it counts as transient. Any other 4xx refusal can
  never succeed, so it logs one `WARNING` and stops. The lookup runs outside
  any tool call, so it has no call scope or signal.
- **Security.** `GET /athlete/{id}` returns the athlete record, which carries
  `icu_api_key`. `getAthleteTimeZone`'s schema is a plain `z.object` that
  keeps only `timezone`, so parsing strips the key. `intervalsCacheTtl` has
  no TTL for `/athlete/{id}`, so the record is never cached; do not add one.
- **Instructions.** The athlete's zone reaches `serverInstructions` through
  `getTimeZone()`. The text's 1,800-character budget already covers the
  longest name Intl accepts (32 characters,
  `America/Argentina/ComodRivadavia`, #147), and
  `server.integration.test.ts` checks that over the wire for the athlete
  path.

## Resource ids

Every tool argument naming an activity id goes through
`intervalsActivityIdInput` (`apps/server/src/tools/_ids.ts`), never an
ad-hoc `z.number()` or `z.union([z.number(), z.string()])`. It accepts an
optional `i` prefix (e.g. `i189807578`); a string id passes through as given,
prefix and all, which the API accepts.

Some ids already exceed 2^53, so an id sent as a JSON number is rounded by the
host's `JSON.parse` before validation sees it and the true digits are
unrecoverable. The schema therefore advertises ids as **string only**
(`idJsonSchemaOverride`, applied in `toInputSchema`) so a host cannot generate
the lossy shape, while still
accepting a safe-integer number at runtime and normalising every id to its
digit string. `mcpEndpoint.ts` parses the inbound `/mcp` body with
`parseJsonWithLargeInts` for the same reason, and handlers pass ids through as
strings rather than parsing them back.

Every activity-id input except `update-activity`'s accepts the special value
`"latest"`, which means the newest Run, TrailRun, or VirtualRun in the last
366 days. Resolution happens once per call by `resolveLatestIds` (`latestActivity.ts`)
in `dispatchToolCall` after validation, walking 31-day windows newest first and
stopping at the first run, from cached `listActivities` reads. If no run is
found, the tool returns an `isError` result naming the fix. `update-activity`
cannot use `"latest"` because a write must name its specific target; it validates
against digits only.

`dispatchToolCall` records what `"latest"` resolved to: the keys it
changed (`id`, or `activityId1`/`activityId2`) go into the result's
`_meta["intervals-mcp/resolvedArgs"]` (`RESOLVED_ARGS_META_KEY`,
`latestActivity.ts`), only on a successful call that resolved one. The id is
not in the result text, and hosts do not generally pass `_meta` to the model.
An app pins its own arguments to it (`useHostRoot`, docs/mcp-apps.md), so a
re-mounted view stays on the same run rather than a newer one, and the host
can read the resolved id from `_meta`.

## Structured output

A tool that returns data publishes an `outputSchema` and a matching
`structuredContent`, so a caller chains on fields instead of regexing ids out
of prose. Schemas live in `tools/outputs.ts`, **grouped, not per file**. A
pace is a `*_min_per_km` string (`m:ss`, null when there is none), and every
one comes from `formatPaceSeconds` in `utils/running.ts`, so pace formatting
cannot drift between tools that report it. `warnOnSchemaDrift` validates every
payload outside production, so a shape that stops matching its schema is noisy
in dev rather than silently wrong in a host. `get-activity-zones` deliberately
reuses `mapIntervalsZones` (the activity-zones app's mapper) so the text tool
and the chart cannot describe different zones. Empty results still emit a valid
payload (`count: 0`), because a caller branching on `structuredContent` should
not have to handle "absent" as a third case.

**Output schemas outlive a deploy.** A host can keep the tool list it read
before a deploy and validate the new release's results against it. In 2.7.0
every get-running-summary and compare-activities call failed on such a host:
the cached 2.6.0 schemas required `weather_temp_c`, which 2.7.0 removed, and
closed every object with `additionalProperties: false`, so each new field was
an error too. Two rules prevent this:

- `toOutputSchema` (server.ts) publishes every output object open (no
  `additionalProperties: false`), so adding a field is always safe. The
  integration suite checks it on the wire.
- `apps/server/output-schema.lock.json` records each required field of each
  tool's output with its JSON types and allowed values, one line per field.
  `outputSchemaCompat.test.ts` fails when a field goes away, becomes
  optional, or takes a new type or value, and names it. To change or remove
  a field, add the new one and keep the old one for at least a release. If a
  break is intended, regenerate and say so in the PR: a host with the old
  list rejects every call to that tool until it reloads the list.

```bash
cd apps/server && UPDATE_OUTPUT_SCHEMA_LOCK=1 bunx vitest run src/outputSchemaCompat.test.ts
```

A field that is only added needs the regeneration too (that diff only adds
lines), so that its later removal is caught. `server.outputSchema.test.ts`
calls every tool over the wire with recorded intervals.icu responses and
validates each `structuredContent` with the SDK's Ajv validator, as a host
does. zod's own `parse` strips unknown keys, so it cannot see this class of
mismatch.

## Response size budget

Every model-visible tool response, text plus the `structuredContent` JSON,
stays under `RESPONSE_BUDGET_CHARS` (40,000 characters, `tools/_responseBudget.ts`).
Some hosts forward both copies to the model, and Claude Code refuses a result
over 25,000 tokens: a 61 KB `get-activity-streams` payload and a 150 KB
`get-race-prediction` one both shipped before the budget existed (#40, #41).

- A tool whose input can ask for more than fits measures the built response
  and shrinks it, rather than reject the call or change the schema:
  `get-activity-streams` re-downsamples to fewer points, `list-activities`
  returns a shorter page with `truncated: true`, `get-activity-laps`,
  `get-running-summary`, `get-activity` and `get-running-dynamics` keep the
  first laps that fit and `get-wellness` the newest days (`fitListToBudget`;
  `lap_count`, `interval_count` or `count` stays the full count). The text says what was cut
  and how to get the rest. Measuring beats a fixed cell cap because widths
  differ (a `latlng` cell costs about four `heartrate` cells).
- A response that a closed set bounds, not an input, needs no shrink.
  `get-athlete-stats` lists one row per activity type in each of its four
  `by_type` periods (a fifth, last year to date, has `total` only), and the spec's type enum lists 60 (`Activity.type` itself is a plain string). Its "every activity type" size
  case puts all 60 in every period (about 32,800 characters). A date range
  adds a fifth full `by_type`, which can pass the budget, so that response
  is measured: over it, the text lists types for the range only and says
  so, and `structuredContent` keeps every row.
- `get-running-recap` has at most 13 month rows and 10 distances, so only its
  race list is cut (`fitListToBudget`; `race_count` stays the full count).
- `get-training-load` over a year of weeks measures its text plus structured part
  and trims the oldest weeks first, with a warning: a week loses its per-run
  `activities` list and its `long_run` details together, so recent weeks keep
  both. Weekly totals, `long_run_id` and the comparison of the long runs stay.
- A text response never points at data the reader cannot reach. Some hosts
  pass only the text, so "(N more)" names the call that returns the rest
  and the exact input for it ("get-activity-laps with fromLap 21 lists the
  rest"), or the cap is raised where no tool does. `responseSize.test.ts`
  follows each pointer and checks that call starts where the cut stopped.
- `responseSize.test.ts` runs every model-visible tool through
  `dispatchToolCall` at its largest inputs against fixtures sized to fill
  them, and fails on a tool with no case, so a new tool cannot skip it.
  `scripts/live-check.ts` prints each response's size and flags one over
  budget. App-only data feeds never reach the model and are not budgeted;
  their stream values are rounded with `STREAM_DECIMALS` (see
  [Streams](#streams)).

## Stored routes

`routeStore.ts` keeps one JSON file per route in `<DATA_DIR>/routes`
(`getDataDir`, `config.ts`; `/data` in the image, a named volume in
docker-compose.yml).

- A route holds a pool of segments and its versions; a version lists
  segment ids. A change adds only the segments it routed, so ten versions
  of one route do not store ten copies of its unchanged sections. Tracks are
  rounded to 6 decimals of degree and 0.1 m, and recorded runs are thinned
  to a point every 5 m (after their climb is measured).
- Ids: `r` plus 10 base32 characters for a route `stitch-route` made, `s`
  for one `suggest-run-route` generated, `c` for a corridor
  (`manage-corridors`; kind `corridor`, one-way flag `one_way`, never
  swept). `stitch-route`'s id is a hash of its request, a suggested route's
  a hash of its track, so a repeat stores nothing. `isRouteId` guards
  every path, so an id cannot leave the directory.
- A write goes to a temporary file and is renamed over the old one.
  Changes to one route run one at a time (a promise chain per id), and
  `appendVersion` checks the base version inside that lock, before the
  builder routes anything.
- Retention: a read sets the file's modified time, so the file's own time
  is its last use. `sweepRoutes` never touches a corridor; it deletes a
  draft unused for `ROUTE_RETENTION_DAYS` (default 30), a suggested route
  after 3 days, and a temporary file after a day. It runs at most every 6
  hours, from a store call; startup does not wait for it.
- `stitch-route` and `amend-route` are annotated `WRITE_IDEMPOTENT`: they
  add a route or a version and never overwrite one, and the same call again
  changes nothing more (the same stitch returns its route; a repeated amend
  is refused as stale). As writes, the 2025-era path neither lists nor runs
  them. The route-map app's edit controls therefore fall back to asking the
  chat to call `amend-route` where the host loads the app over that path
  (docs/mcp-apps.md).
- `suggest-run-route` stores its generated routes although it is read-only:
  a suggested route is a cache of what it generated, kept 3 days, and a
  store that cannot write only leaves `route_id` null.
- Results never carry geometry. A tool that attaches an image
  (`view-route-map` for a client without MCP Apps) or links a file
  (`export-route`, a `resource_link`) puts it in the result's
  `attachments`; the `tools/call` handler appends them to `content` after
  the text, so the view twins and the ignored-argument note keep reading
  text blocks only. The linked file is not in the result: a client reads
  it with `resources/read`, which rebuilds it from the arguments the link's
  uri holds (`readRouteExport`). An embedded text resource was shown
  inline as text by claude.ai, so it is not used. `export-route` still
  simplifies its track until the file fits 32,000 characters.
- The picture `view-route-map` attaches for a client without MCP Apps
  has a basemap: `renderRoutePicture` (`mapTiles.ts`) asks `planRouteMap`
  (`staticMap.ts`) for the whole Web Mercator zoom that fits the track
  and the tiles under the 640 x 480 picture (at most 12), fetches them
  through `tileApi`, its own `FetchClient` (full URLs, a 5 s attempt and
  one retry, tiles cached a week in up to 16 MiB, two at a time, a
  User-Agent naming this server, as OpenStreetMap's tile policy asks), and
  reads them with `decodePng` (`pngDecode.ts`: non-interlaced 8-bit, and
  1-4-bit grey and palette). `renderRoutePng` fades them 30 % toward
  white, draws the route with a white casing over them, and writes an RGB
  PNG (about 300-400 KB on a city map). All tiles or none: one failed
  tile draws the grid picture instead, and the text says the tiles could
  not be loaded. Only a cancelled call stops it. `STATIC_MAP_TILE_URL=none`
  turns the basemap off; the tests run with it off, so no test reaches a
  tile server. The tool text carries the attribution
  (`STATIC_MAP_ATTRIBUTION`); the picture has no text, as the server has
  no fonts.
  `view-run-heatmap`'s picture takes the same path (`renderHeatmapPicture`,
  `planHeatmap`, `renderHeatmapPng`).
- A client that cannot read resources cannot hand a linked file to the
  athlete, so `export-route` also gives `download_url`, in its text and
  `structuredContent`: `offerDownload` (`fileDownloads.ts`) keeps the same
  bytes in memory under a random 128-bit id for an hour (at most 100
  files, oldest dropped first), and `routeRequest` serves
  `/downloads/<id>/<file name>` as an attachment through `handleDownload`.
  The id is the only secret: the path is not behind `MCP_AUTH_TOKEN`,
  because a browser cannot send the header and the token never goes in a
  URL (#413). The base is `getPublicBaseUrl()` (`config.ts`, PUBLIC_URL
  less a trailing `/mcp`); with no PUBLIC_URL there is no link
  (`download_url: null`). A restart ends every link. A path on the
  server's disk is no use to a remote client, so the server writes no
  file for one.

## Track index

`trackStore.ts` keeps a simplified track of every outdoor run in
`<DATA_DIR>/tracks` while `TRACK_INDEX` is on (#602). It is off by default,
because the files are a full location history (docs/operations.md).

- One `<activity id>.json` per run holds recorded samples 5 m apart
  (`thinIndices`, the spacing of stored routes) as integer deltas: position,
  distance, altitude, elapsed and moving seconds, heart rate, and `gapBasis`'
  metres and seconds summed to each point (`timedTrack`), so
  `get-corridor-efforts` times a run with no stream request (#603). Both ends of
  a stop are kept too, so a stop just outside a corridor stays out of it. At 5 m no corridor match
  changed against the full track in the probe; at 10 m some did
  (docs/api-notes.md). A backward step in the recorded distance becomes a
  running maximum, because `indexAtDistance` assumes there is none.
- A stored track keeps the altitude and GAP of the elevation it was built
  with. When that choice changes, `FORMAT` goes up, so the fill reads every
  run again and one corridor never mixes the two rules (3: #682). One rule can
  still give two runs different sources, so the track names its GAP model and
  carries its climb when the run's own total follows the other stream.
- `index.json` lists every known run with its list row's `analyzed` and
  elevation correction, and the values its track was read with. So the file is
  also the list of work left, and a restart carries on from it. An index that
  is cut off, of another format or of another owner (a hash of the athlete id
  and the API key, since the default id only means the key's owner) is not
  read, and the fill starts an empty one. Any other read error stops the pass.
- Each track file holds the values it was read with too, so `adoptTracks`
  rebuilds a lost index from the files. `deleteStrayFiles` runs only once the
  whole history is listed. A file that does not decode is noted when it is read
  and fetched again by the next pass.
- `trackIndexFill.ts` fills it from `index.ts`, never from a tool call: at
  startup and hourly. It reads through `loadIntervalsStreams` and
  `resolveElevation` with `skipCache` and `noRetry`, so it evicts no cached read
  and sends each request once. Before every request it waits 3 seconds and
  then until `liveCalls()` (`callScope.ts`) is 0, so a call finds at most one
  of its requests ahead in the pacing queue. New runs go before changed ones.
  A 429 stops the pass and holds the next one off. The whole history is listed
  a year at a time and ends after `EMPTY_YEARS` (3) years without an activity.
- A run is dropped only when a complete listing of its dates lacks it.
  `analyzed` does not move on every edit, so the name comes from the list row.
- `loadRunStarts` (`startClusters.ts`) serves it. Its window is explicit:
  `"recent"` (at most 40 runs of 180 days) for route suggestions, start
  clusters, known lines and found stretches, whose thresholds count runs, and
  `"all"` for `sameRoute`, corridor counts and efforts, and `through`. `"all"` takes a
  recent run from disk when its row still matches the index, else from its
  streams, thinned and rounded as the index stores it (`indexedTrack`), so the
  fill changes no answer about a run already read. `"recent"` always reads the streams: a thinned track has a slightly
  different climb, and a route built from it a different length. `"all"`
  returns the recent runs apart (`history.recent`) and how far back the
  history is whole (`historyScope`, `historyNote`). With no index and a
  directory the fill could not use (`trackStoreFailed`), `"all"` gives a
  recent read and says so.

## Run heatmap

`runHeatmap.ts` builds `view-run-heatmap`'s lines (#605). The rule is
`lineFollowers`' (`LineGrid`, `routeScore.ts`): a 10 m sample within 20 m and
30 degrees of a kept sample is the same line, otherwise it is a new one. So
GPS noise does not make parallel lines, as a grid does (docs/api-notes.md).

- Runs go in newest first. A second pass cuts the kept lines where their
  count changes step on the scale, and a run is on a piece when it follows at least half of it.
  A run is in a piece's set once, so laps do not add to it.
- `loadRunsBetween` (`startClusters.ts`) reads the runs: from the track index,
  else the newest 40 from their streams, with the number left out and why.
- `fitLines` keeps the lines within 250,000 characters: simplified to 5 m,
  then to 8 m, then the lines with the fewest runs go, and a warning says so.
- The scale (`HEAT_STEPS`, `HEAT_COLORS`, 9 steps of one hue per theme) and
  the packed line format are in `packages/data/src/heatmap.ts`, for the app
  and the picture alike.
- The model gets the numbers and place points rounded to about 100 m. The
  lines go only to `get-run-heatmap-data`.

## Skills over MCP

`skills.ts` serves the `io.modelcontextprotocol/skills` extension (SEP-2640,
#527) from the folders under `apps/server/skills/`. The catalog
([tools.md](tools.md#skills)) lists them.

- **Wiring.** The SDK's `SkillsExtension.attach()` needs an `McpServer`
  (it registers a resource template and reads `mcp.server`). `createServer`
  builds the low-level `Server` and owns `resources/read` for the app
  resources and route exports, so `skills.ts` builds each entry with the
  SDK's `skillEntry` (digests, sizes, frontmatter, the folder-name rule) and
  `registerSkills` declares the extension and sets `skills/list` and
  `skills/get` with the 3-argument custom-method `setRequestHandler`.
  `readSkillFile` answers `skill://` URIs inside the existing
  `resources/read` handler.
- **Era.** `registerSkills` runs only when `era` is `modern`, and
  `readSkillFile` returns nothing for a legacy request: the extension needs
  the 2026-07-28 revision, and a 2025-era `skills/list` gets `-32601`.
- **Loading.** `loadSkillCatalog` reads the folder once and holds every file
  in memory (the files are small and fixed per image). `index.ts` awaits it
  before `Bun.serve`, so a broken skill stops startup, and `createServer`,
  which runs per request, never touches the disk. `SKILLS_DIR` is
  `../skills/` from `import.meta.url`, which is `apps/server/skills` from
  `src/skills.ts` and from the bundled `dist/index.js` alike; the runner
  copies that folder (`dockerRuntime.test.ts`), and `.dockerignore` keeps
  its Markdown in the build context.
- **Paging and cache.** Every skill fits on one page, so no cursor is ever
  issued and any cursor sent gets `-32602`, as an unknown skill URI does.
  `skills/list` and `skills/get` carry the static surfaces' `ttlMs` and
  `cacheScope: "private"`; `resources/read` already has them. The spec has no
  list-changed notification for skills: a host sees a change on its next
  `skills/list`.
- **Limits.** The loader enforces 100 skills, 100 KB per file and 400 KB per
  skill. The sizes are our own limits, tighter than the 512 files and 16 MiB
  per skill that the spec and Claude Code allow: a skill goes into the model's
  context, so it must stay short. Claude Code shows at most 100 skills per
  server. The loader accepts Markdown only, refuses symbolic links,
  and gives every file `text/markdown`.

## Input validation

**Another tool's spelling of a shared input is accepted, never advertised.**
`dispatchToolCall` runs `normalizeArgs` (`argAliases.ts`) before `safeParse`,
driven by each tool's advertised JSON schema rather than a per-tool table
(#78). It renames an activity-id spelling (`id`, `activity_id`, `activityId`;
`activityId1`, `activity_id_1`, `id1` and the same for 2) to the one the tool
takes, a window's last day (`endDate`, `end_date`, `asOf`, `as_of`) to
`newest` on a tool that takes `newest` (#175), and a camelCase/snake_case
variant (`max_points`) to the tool's key, only when the tool's own key is
absent. When two spellings of one key arrive, the first is used and the
second is left for the ignored-arguments note. On a tool that takes both
`id` and `route_id`, a stored route's id sent as `id` is read as
`route_id`: a host holding the schema from before `view-route-map` took
`route_id` offers the model only `id`. It matches an enum value ignoring
case, spaces, hyphens and underscores, with a trailing "k" read as "km"
("Half Marathon", "5K"), only when exactly one option matches. The
advertised schemas and `tool-surface.lock.json` do not change. A call that
still fails validation gets `unknownArgsText` appended, naming each key the
tool does not take and the keys it does. A call that passes drops unknown
keys, so its reply ends with an `ignoredArgsText` line naming them and the
keys the tool takes (#151), never an answer that reads as if they were used.

**One naming scheme for inputs.** The alias layer above exists for models and
hosts that still use older spellings; the advertised schemas follow this
scheme:

- Inputs are camelCase. A single activity id is `id`; a pair is
  `activityId1`/`activityId2`. The app tools and their data feeds take them
  (`activity_id` and `activity_id_1`/`activity_id_2` are accepted, never
  advertised). Prompts are outside the lock and follow it too
  (`annotate-last-run` takes `id`, still accepting `activity_id`).
- Outputs (`structuredContent`) stay snake_case.
- Distance labels are one set across tools, lowercase with explicit units:
  `400m`, `1km`, `5km`, `10km`, `15km`, `10 mile`, `half marathon`,
  `marathon`, `50km`. `get-race-prediction` uses `5km`, `10km`, `15km`,
  `10 mile`, `half marathon`, `marathon`, `50km`; "5K"/"Half Marathon" still
  match through the alias layer.
- `sport` picks a sport settings group (`get-athlete-zones`), matched against
  each group's `types`. It is not an activity filter, which is `type`
  (`list-activities`).
- Windows: `oldest`/`newest` for an explicit range, `days` for a look-back.
  `view-cadence-trends` and `get-cadence-trend-data` take `days` (7-728,
  default 42) and the payload carries `days`; a `weeks` argument becomes
  `days: weeks * 7` through the alias layer.
- `get-best-efforts` is the one exception, and it stays one on purpose
  (#82): it advertises `window` ("all", "1y", "90d", or
  "YYYY-MM-DD..YYYY-MM-DD"), because "all", "1y" and "90d" are
  intervals.icu's own pace-curve ids, which have no `oldest`/`newest` form.
  The alias layer reads `oldest`/`newest`/`days`/`weeks` as a `window`
  range when no `window` and no `id` is sent (#151): the range ends at
  `newest` or today, and starts at `oldest`, else `days` back inclusive,
  else a year back. With an `id` the range keys stay unread, and the
  ignored-arguments note names them.

Changing an advertised name changes `tool-surface.lock.json` (see the
tool-identity invariant in CLAUDE.md), so it is a deliberate release note.

**A look-back can end on a past date.** `get-training-load`,
`get-fitness-trend` and their app pairs take `newest` together with `days`,
and `days` counts back from `newest` (#80). This is the pattern for a
look-back that ends before today; do not add `oldest` to it.
`resolveWindowEnd` (`utils/localDate.ts`) refuses a `newest` after today.
"Past windows" under Analysis math has the mechanics.

**`update-activity` validates against fresh reads, not cached ones.** Its
input schema (`superRefine`, `tools/updateActivity.ts`) rejects a `name`
that is empty or whitespace-only, and rejects `descriptionMode` without
`description`; `append` mode additionally rejects an empty or
whitespace-only `description` (an empty string in `replace` mode is the
explicit way to clear a description instead; `null` and `""` are
treated as equal when diffing, so clearing an already-empty description
sends no PUT). `gearId` is checked against a `skipCache: true` `list-gear`
read, so gear added moments earlier is accepted; an unknown id fails and
lists the available gear ids and names, while a retired id is accepted with
a warning. The activity itself is also read fresh (`skipCache: true`)
before gear validation, so a missing activity reports not-found rather than
an unrelated gear error. Between those two reads, a `description` with no
`descriptionMode` is refused, with no further request, when it would drop
existing text: the activity's description is not blank, and the new text
does not contain it (compared trimmed). The error previews that text and
asks for `append` or `replace`. An explicit `replace` still writes, and its
text reply quotes the text it removed, because some hosts drop
`structuredContent` and with it `changes[].before` (#49).
`utils/activityWrite.ts` holds the pure, unit-tested pieces this depends
on: `buildActivityPatch` (keeps only fields that differ from the current
value), `diffActivityWrite` (before/after echoes plus a warning when a
fresh re-read does not match what was sent), `composeDescription`
(replace/append), and `discardedDescription` (the existing text a write
would drop, shared by that refusal and the reply).

**Confirming a replace through the host (#417).** An explicit `replace`
(`descriptionMode`, or `update-wellness`'s `commentsMode`) that would drop
text asks the host to confirm it when the client advertised form-mode
elicitation. `confirmWrite` (`tools/_confirm.ts`) decides the round, after
every other check and just before the PUT, so the athlete is never asked
about a write the server would then refuse. With no answer it returns an
`inputRequired()` result (protocol revision 2026-07-28, multi-round-trip):
one form-mode elicitation under `confirm_write`, whose message quotes the
current and new text and every other field the same PUT changes, with one
boolean `confirm` (not in `required`, which hosts treat differently; a missing
value reads as no). The handler returns it as
`{ content: [], inputRequired }`; the dispatcher logs outcome
`input_required` and skips the ignored-argument note, and only the
`tools/call` handler answers with it, as it adds `attachments` to
`content`. The client asks the athlete and calls again with the same
arguments plus `inputResponses` and the echoed `requestState`, which
`tools/call` hands on as `DispatchOptions.input`. The retry reads the
record fresh and rebuilds the change; only an accept with `confirm: true`
whose `requestState` equals the SHA-256 of that change (tool, id or date,
the text dropped, the patch) lets the PUT go out. A decline, an
unticked box or a cancel writes nothing and answers with `changes: []` and a
warning, not an error. A decline and an unticked box are `declined`; a
`cancel`, which is what a host sends when the form times out or is closed, is
`unanswered`, and its text never says that the athlete declined (#611). An accept for another change (the stored text moved between
rounds, or the arguments changed) asks again. The fingerprint is not a
security control, because the client that echoes it also answers the
form; it binds the yes to the text the athlete saw. A client without the
capability keeps the earlier behaviour: the model shows the change and
the replace writes at once. The append path and the no-mode refusal never
ask.

The same round covers two other writes the athlete cannot see before they
happen (#530): `update-gear` with `retired: true` (bound to the gear id and
the retirement date) and `manage-corridors` `delete` (bound to the corridor
id and its version count, after a read that reports a missing corridor
first). Both outcomes carry their `warning` and `advice` from `_confirm.ts`,
the one text every such tool uses.

**`update-wellness` and `update-gear` follow the same pattern.**
`update-wellness` (`tools/updateWellness.ts`) reads the day fresh, refuses
`comments` with no `commentsMode` that would drop the day's comments (the
same `discardedDescription` rule), sends only the scores and comments that
differ (`buildWellnessPatch` in `utils/wellnessWrite.ts`; a cleared score is
`-1`), and diffs the fresh re-read (`diffWellnessWrite`). A date after today
is refused before any request. `update-gear` (`tools/updateGear.ts`) makes
exactly one change per call (its schema refuses zero or several), so one
call is one write. It checks the gear and reminder ids against a
`skipCache: true` gear list, refuses a reminder that duplicates an existing
name and distance (so a blind retry adds nothing), and confirms against a
fresh re-read. Both invalidate their branch in the client's `finally`
(`/athlete/{id}/wellness`, `/athlete/{id}/gear`).

**`log-activity` creates, so a repeat can be a duplicate (#604).**
`tools/logActivity.ts` refuses, before any request, a pace no runner holds
(minutes sent as seconds) and a run that ends after now in the configured time
zone. Then it lists the activities from two days before the start (the longest
run it takes is 48 hours) to the day the run ends, with `skipCache`, and
refuses when one shares time with the run (`findOverlaps`,
`utils/manualActivity.ts`). An activity's end is its elapsed time, so one that
ran past midnight or was paused still counts. One with no stored time that
started up to 6 hours earlier is in doubt, because its end is unknown: the
confirmation names it, and a client without elicitation gets a refusal, because
this server cannot delete an activity.

Times are compared as instants. The start is read in `getTimeZone()`
(`localInstants`, `utils/localDate.ts`) and an activity by its `start_date`
(UTC); its local time counts too when that is missing, or when the activity was
recorded in another zone. A start that a clock change skips is refused. One
that it repeats has two readings: the run is refused as after now only when
both are, and an activity that overlaps one reading but not the other is in
doubt. The check does not use `external_id`: what this endpoint does with a
matching one is not known (docs/api-notes.md). The list, the confirmation and
the settled POST run under one promise-chain lock, so of two calls in flight
together the second lists after the first POST settled and is refused as an
overlap. The lock covers one process only, and it cannot see a POST that timed
out here and lands later. That is why the ambiguous text asks for a second look
after a minute: the activity list is cached for a minute, so a first look can
store a miss.

Every call confirms through `confirmWrite`, bound to the whole entry, because
the athlete cannot see the side effects: a default shoe that gains distance,
and a load that moves fitness. A client without elicitation gets the same
facts from the tool description. One POST goes out
(`createManualActivity`), then the new activity is read fresh and compared
with the entry, and the reply names the gear and load that were stored. The
POST answers with the whole activity, but only its `id` is parsed, so a changed
field cannot hide that the run exists. The client's `finally` invalidates the
activity lists and searches, gear, wellness, both curves and the calendar
events. Only runs are accepted, because no other sport was probed.

**A write that may have landed is never silently treated as failed.**
`log-activity`, `update-activity` (`tools/updateActivity.ts`), `update-wellness` and
`update-gear` share `isDefiniteWriteRejection` (`tools/_errors.ts`) to tell
a definite rejection of the write from an ambiguous one: a 4xx `HttpError` (the request itself was
rejected, e.g. a bad gear id) or a `RateLimitError` (throttled before it
ran) never reached the write, so those report a normal error. Anything
else (the PUT times out (`RequestTimeoutError`), returns a 5xx, a network
fault, or the client fails to parse an otherwise-200 response) leaves the
write's outcome unknown, same as a failure after the PUT resolved (the
confirming re-read, or diffing its response). All of these report an
`isError` that says so explicitly and points at the read tool to check
(`list-activities`, `get-activity`, `get-wellness`, `list-gear`) before sending the same
update again, rather than either claiming success,
reporting a flat failure, or inviting a blind retry that could double the
effect of a write that already landed.

## Tool metadata

**Permissions.** Every tool takes one of the three annotation constants in
`apps/server/src/tools/_annotations.ts` — never an inline `annotations`
object. These are user-facing: hosts bucket tools into "read-only" (grantable
once) and "write/delete" (re-prompts forever) from them. `READ_ONLY` states
`destructiveHint: false` even though the spec calls it meaningless alongside
`readOnlyHint: true`, because the documented **default is `true`** and a host
that checks it first files every read tool under write/delete. Nothing may set
`_meta["anthropic/requiresUserInteraction"]`: it forces a prompt on every call
with no "don't ask again", and allow-rules do not skip it.

**Identity is a published contract.** Grants are stored against a tool's name
and schema, so renaming a tool or reshaping its input schema silently drops
every athlete's "Allow always". `apps/server/tool-surface.lock.json`
fingerprints `name + annotations + inputSchema + outputSchema + _meta` per tool
(description excluded — model-facing prose would churn the lock), and
`toolSurface.test.ts` fails on drift, naming which existing tools changed.
Breaking the lock is allowed, just deliberate:

```bash
cd apps/server && UPDATE_TOOL_SURFACE_LOCK=1 bunx vitest run src/toolSurface.test.ts
```

Say so in the PR when you regenerate — users pay with one round of
re-prompting.

**Titles and instructions.** Every tool, prompt and app resource has a
display `title`, and so does `serverInfo`. A host that shows titles then
shows "Running summary" instead of `get-running-summary`. Titles are outside
the lock, like descriptions. `annotations.title` is inside it, so the server
never sets it. `serverInstructions` (`instructions.ts`) builds the short
orientation that `server/discover` sends to every chat: where ids come from,
which tool to call first for one run, how to route fitness questions, the
whole-body versus run-only rule, units and the configured time zone, and how
to use the write tools safely. `createServer` builds it so that it can name
the time zone. The skills (`apps/server/skills/`, served by `skills.ts`)
are the long form, and docs/Intervals_MCP_Server.md is generated from them
for clients without skills (docs/tools.md#skills). The
integration suite checks the 1,800-character cap and that every tool the
text names exists.

**Server icon and website.** `SERVER_INFO` (`serverInfo.ts`) is what
`createServer` passes as the implementation info (#416). Besides the name,
title and version it has `websiteUrl` (the README, the same as
`server.json`) and one icon, a 64 px PNG as a `data:` URI, so a host that draws
connector icons shows it in place of a placeholder. Claude asks for one inline
PNG or JPEG of 64 to 128 px, and removes an SVG (#628). It is inline because the
server often has no public address. Every result's `_meta` repeats the server
info, so `serverInfo.test.ts` keeps the icon under 600 characters.
None of this is inside the tool-surface lock.

## Protocol-surface testing

Protocol-surface tests go over the wire. `mcpTestClient.ts`
(`connectTestClient(name)`) drives a real exchange through
`createMcpEndpoint(createServer)`: it stamps the `io.modelcontextprotocol/*`
envelope keys into `params._meta` plus the `MCP-Protocol-Version` (equal to the
envelope's revision), `Mcp-Method` and `Mcp-Name` headers,
reads capabilities from `server/discover`, and parses bare JSON or SSE
(`parseResponse` picks the response out from among notifications either way).

`server.integration.test.ts` runs the whole surface — every capability, a
well-formed object `inputSchema` per tool (no `$ref`: a host cannot resolve
one against a document it never gets), every id advertised as a string,
`structuredContent` alongside the text, `isError` rather than a JSON-RPC
error for a rejected argument, the app resources and their `_meta.ui`, the
prompts, the server instructions, and the display titles — and pins the
result envelope (`resultType`, cache fields, per-response `serverInfo`).
`mcpEndpoint.test.ts` pins how each era reaches the server factory (a
claim-less request with a spoofed `Mcp-Name` is still `legacy`) and the
rejection of an unserved revision. The integration suite drives claude.ai's
2025-era app loader through `sendLegacy` (`initialize`, `resources/read`, an
app data tool) and pins the write guard: no write tool in a 2025-era `tools/list`, and a
refused call to each past a spoofed `Mcp-Name`.
Asserting against the in-memory `TOOL_DEFS` table proves nothing: an annotation or
schema that does not serialize cannot influence a host. The bootstrap was
copied into three suites before the shared client existed; add to the client
rather than making a fourth copy.

## Testing the MCP endpoint by hand

```bash
# Health check
curl http://localhost:3000/health

# 2026-07-28 request — no handshake; the envelope rides in params._meta
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: server/discover" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {"name": "test", "version": "1.0"}, "io.modelcontextprotocol/clientCapabilities": {}}}}'
```
