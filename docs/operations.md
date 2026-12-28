# Operations

Running and operating a deployed instance: configuration, the API key, health,
rate limits, and endpoint security. For the code behind these see
[architecture.md](architecture.md).

## Environment variables

| Variable | Required | Description |
| -------- | -------- | ----------- |
| `INTERVALS_API_KEY` | Yes | intervals.icu personal API key (Settings, Developer Settings) |
| `INTERVALS_ATHLETE_ID` | No | Athlete id: `0` (default, the API key's own athlete), a number, or i-prefixed such as `i12345` |
| `TZ` | No | IANA zone for today and default date ranges, e.g. `Australia/Sydney`. Unset, blank or exactly `UTC` (compose's default) means the athlete's intervals.icu time zone ([Time zone](#time-zone)); `Etc/UTC` pins UTC; an unknown zone stops startup |
| `MCP_AUTH_TOKEN` | No | Shared secret; when set, `/mcp` and the detailed half of `/health` require `Authorization: Bearer <token>`, never a `?token=` URL parameter. Use at least 32 characters; a shorter one logs a startup `WARNING`, and surrounding whitespace stops startup |
| `PORT` | No | Server port, 1-65535; blank or unset means `3000`. The image's `HEALTHCHECK` reads it |
| `BIND_ADDR` | No | `docker-compose.yml` only: the host address port 3000 is published on. Default `127.0.0.1`, this machine only, which the tunnels need; `0.0.0.0` publishes it to the LAN ([Docker notes](#docker-notes)) |
| `ORS_API_KEY` | No | OpenRouteService key (free Standard plan, 200 routes a day) for generated routes in `suggest-run-route`. Unset, it offers past runs and stitched routes only and place names cannot be looked up |
| `HOME_START` | No | Usual run start as `lat,lng`, e.g. `37.79,-122.39`. Unset, the start is inferred from recent GPS runs; a malformed value stops startup |
| `OSM_EXTRACT_URL` | No | URL of an `.osm.pbf` for the local OpenStreetMap index that ranks route suggestions (crossings, signals, off-road paths, main roads, parks). Needs `HOME_START`; the index keeps 25 km around it. A city extract is smallest, e.g. `https://download.bbbike.org/osm/bbbike/Sydney/Sydney.osm.pbf` (55 MB, weekly); a Geofabrik region also works (Australia is 973 MB). Unset: crossings are not counted. A value that is not an http(s) URL stops startup |
| `DATA_DIR` | No | Directory for stored routes (`stitch-route`, `amend-route`, and the routes `suggest-run-route` generates). With `TRACK_INDEX` on, run tracks too. Default `./data`; the image sets `/data`, which `docker-compose.yml` mounts as the named volume `route-data` |
| `ROUTE_RETENTION_DAYS` | No | Days a stored route that is not read or changed is kept, 1-3650 (default 30). A suggested route nobody used is kept 3 days. A bad value stops startup |
| `TRACK_INDEX` | No | `on` keeps a simplified track of every outdoor run in `<DATA_DIR>/tracks`, so same-route matching, corridor counts, corridor efforts and the run heatmap cover the whole history instead of the last 40 runs. Default `off`: the files are a full location history. Any other value stops startup. See [Track index](#track-index) |
| `AIR_QUALITY` | No | `on` adds smoke (PM2.5), ozone and UV to `get-run-conditions`, from Open-Meteo. Default `off`, which sends nothing. When `on`, each read sends the forecast location, rounded to 0.1 degrees. Any other value stops startup. See [Air quality](#air-quality) |
| `STATIC_MAP_TILE_URL` | No | Raster tiles under the map picture `view-route-map` or `view-run-heatmap` gives a client without MCP Apps: an http(s) URL with `{z}`, `{x}` and `{y}` of 256-pixel PNG tiles. Unset: OpenStreetMap's `https://tile.openstreetmap.org/{z}/{x}/{y}.png`. `none` (or `off`): no basemap, and the server sends no tile requests. Any other value stops startup. See [Map tiles](#map-tiles) |
| `STATIC_MAP_ATTRIBUTION` | No | The tiles' attribution, which the tool text gives with the picture. Default `© OpenStreetMap contributors`; set it when `STATIC_MAP_TILE_URL` names another provider |
| `PUBLIC_URL` | No | Public URL, e.g. `https://your-machine.tail1234.ts.net` (a trailing `/mcp` is ignored). The base of `export-route` download links: unset, `export-route` gives no download link, only the resource link. Warns at startup when `/mcp` is exposed without `MCP_AUTH_TOKEN`, and its host is allowed as a browser `Origin` on `/mcp` besides localhost |

### Startup checks

The server checks its configuration before it listens. Each of these prints
one line that names the variable: a missing `INTERVALS_API_KEY`, a `TZ` that
`Intl` does not know, a `PORT` outside 1-65535, a malformed
`INTERVALS_ATHLETE_ID`, a `ROUTE_RETENTION_DAYS` that is not a whole number
from 1 to 3650, a `TRACK_INDEX` or
`AIR_QUALITY` that is neither `on` nor `off`, and an `MCP_AUTH_TOKEN` with surrounding whitespace.
The server reports all of them at once and exits with code 1. A token shorter
than 32 characters only logs a `WARNING`.

## Time zone

"Today" and every default date range use one zone. The server picks it in
this order:

1. `TZ`, when it names a zone other than exactly `UTC`.
2. The athlete's `timezone` in intervals.icu, read once at startup from
   `GET /athlete/{id}` (the `INTERVALS_ATHLETE_ID` athlete).
3. The process zone, which is UTC in the image.

`TZ` unset, blank or exactly `UTC` means "not chosen". `docker-compose.yml`
sets `TZ=UTC` when you set nothing, so by default the server follows the
athlete. To pin UTC, set `TZ=Etc/UTC`.

Startup waits up to 5 seconds for the lookup. After that, the server listens
with the fallback zone, and a late answer still applies. A transient failure
(a 429, a Cloudflare challenge, a timeout, a 5xx, a network fault or an
unexpected response shape) runs the lookup again after 1, 5 and 15 minutes,
then hourly. A Cloudflare challenge is a 403 that never reached
intervals.icu, so it counts as transient. A
refusal (any other 4xx, such as a revoked key or a wrong athlete id) keeps
the fallback and logs one `WARNING`. So does an
athlete with no zone set, or a zone the server does not recognise. Set `TZ` to
skip the lookup.

The server reads the zone once per process. After you change your time zone
in intervals.icu, restart the server. The startup log names the zone and its
source, for example `time zone Australia/Sydney (intervals.icu)`, and so does
`/health` (`time_zone`, `time_zone_source`).

## intervals.icu API key

Get your key from intervals.icu: Settings, Developer Settings. Set it as
`INTERVALS_API_KEY`. intervals.icu authenticates this key with HTTP Basic
auth using the literal username `API_KEY`.

Every tool call and every MCP App data fetch uses this key: `dispatchToolCall`
resolves it once per call via `getIntervalsApiKey()` and passes it to the
handler, which sends it as the Basic auth password on every intervals.icu
request. `/health` reports whether it is set (`api_key_configured`); it does
not check the key against intervals.icu itself, but
`upstream.intervals.last_failure` shows a `401` or `403` once a call has met
one.

The key grants full read/write access on the account it belongs to, with no
scoping. Keep `MCP_AUTH_TOKEN` set whenever the server is reachable from
outside localhost, so a stranger who finds the URL cannot use your key.

## Health check

`GET /health` reports server state without spending an intervals.icu API
request: served entirely from local state, safe to poll. The container's
`HEALTHCHECK` uses it.

Unauthenticated callers get liveness only:

```json
{ "status": "ok", "version": "<release>", "commit": "<sha>", "uptime_seconds": 5 }
```

With `MCP_AUTH_TOKEN` sent as `Authorization: Bearer <token>`, or on any
server with no secret configured, it also reports config, rate-limit and
upstream state. The secret is never read from the URL: `/health?token=…`
gets the liveness half.

```bash
curl -H "Authorization: Bearer $MCP_AUTH_TOKEN" http://localhost:3000/health
```

```json
{
  "status": "ok",
  "version": "<release>",
  "commit": "<sha>",
  "uptime_seconds": 5,
  "api_key_configured": true,
  "athlete_id": "0",
  "time_zone": "Australia/Sydney",
  "time_zone_source": "intervals.icu",
  "rate_limit": null,
  "upstream_requests": {
    "last_15_min": 42,
    "utc_day": 310,
    "utc_date": "2026-10-05"
  },
  "upstream": {
    "intervals": {
      "last_success_at": "2026-10-05T01:02:03.000Z",
      "last_failure": { "status": 401, "kind": "http", "at": "2026-10-05T00:58:10.000Z" }
    },
    "ors": {
      "api_key_configured": true,
      "requests": { "last_15_min": 6, "utc_day": 37, "utc_date": "2026-10-05" },
      "last_success_at": "2026-10-05T00:40:00.000Z",
      "last_failure": null
    }
  },
  "tools": {
    "list-activities": {
      "calls": 3,
      "errors": 0,
      "cancelled": 0,
      "total_ms": 1260,
      "upstream_requests": 2,
      "last_called_at": "2026-10-05T01:02:03.000Z",
      "mean_ms": 420
    }
  },
  "clients": {
    "Anthropic/ClaudeAI": {
      "tool_calls": 3,
      "skill_reads": 1,
      "prompt_reads": 0,
      "resource_reads": 0,
      "legacy_requests": 0,
      "last_seen_at": "2026-10-05T01:02:03.000Z"
    }
  }
}
```

`version` is `SERVER_VERSION`, resolved from the root `package.json` that
release-please bumps, so it tracks the release you are running. An `:edge` or
`:main-<sha>` image runs unreleased code and still reports the last release,
so `commit` names the git commit the image was built from (the `GIT_SHA`
build arg `docker.yml` passes). It is `null` for an image you build yourself
and for a run from a checkout. The startup log names both:
`Starting Intervals Extra MCP server <version> (commit <sha>)...`.
`time_zone` is the zone local dates use. `time_zone_source` says where it came
from: `env` (`TZ`), `intervals.icu` (the athlete's setting) or `fallback` (the
process zone); see [Time zone](#time-zone).
`rate_limit` is the `Retry-After` (`retryAfterSeconds`) of the most recent
intervals.icu response that carried one, with when it was seen
(`observedAt`), from `intervalsApi.getRateLimitSnapshot()`. It is `null`
until one does. intervals.icu sends none today (verified 2026-09-24), so it
stays `null` even after calls have been made.
`upstream_requests` counts the requests this process sent to intervals.icu,
retries included. Cache hits and reads that join an in-flight request count
nothing. The two windows are a rolling 15 minutes and the UTC day, both on the
wall clock, and both reset when the process restarts. Compare them with the
draft per-key limits (2,500 per 15 minutes, 5,000 per day). Other servers that
share the key are not counted.
`upstream` holds, for intervals.icu and for OpenRouteService, when a request
last got a 2xx answer (`last_success_at`) and the last request that failed
(`last_failure`). A failure is a `401`, `402`, `403` or `429`, any `5xx`
(`kind: "http"`), a timeout (`kind: "timeout"`) or a network fault
(`kind: "network"`); `status` is `null` for the last two. Another `4xx`, such
as a `404` for an id that does not exist, answers one request and is not
recorded. Both fields are `null` until a request has been made, reset on
restart, and hold no URL, coordinate or key. A `last_failure` newer than
`last_success_at` means the service is failing now: a `401` or `403` from
intervals.icu usually means a revoked key (or a Cloudflare challenge, see
[Rate limits](#rate-limits-and-resilience)), and a `429` from
OpenRouteService a spent daily quota. `upstream.ors.requests` counts the
requests this process sent to OpenRouteService in the same two windows as
`upstream_requests`; compare `utc_day` with the 200 routes a day of the free
plan (geocoding counts there too). `status` stays `ok` whatever `upstream`
says, so an upstream failure never marks the container unhealthy.
`tools` holds per-tool counters since the process started, busiest first.
Each tool's `upstream_requests` sums its calls' log-line field of that name,
so it shows which tools spend the quota.
`clients` counts, per client name, the tool calls and the skill, prompt and
resource reads since the process started, last seen first (#607).
`legacy_requests` is how many of them came in on the 2025 path. A client that
sends no name, as every 2025-era one does, counts as `unnamed`. The name is
the client's own text, so only the first 20 names get a key and the rest share
`other`.
Wiring monitoring: point an uptime check at the unauthenticated shape; send
the secret, as the header, only when you want the config, quota and upstream
detail.

## Per-call log line

Every tool call writes one JSON line to stderr (`docker compose logs -f`),
shown wrapped here:

```json
{
  "event": "tool_call",
  "ts": "2026-10-08T01:02:03.004Z",
  "tool": "view-training-load",
  "duration_ms": 420,
  "outcome": "ok",
  "upstream_requests": 2,
  "rate_limit": null,
  "era": "modern",
  "client_apps": true,
  "client_elicitation": false,
  "client_extensions": ["io.modelcontextprotocol/ui"],
  "client_name": "claude-ai",
  "client_version": "1.4.0"
}
```

A failed call adds the failure and, when the client sent a trace, its ids:

```json
{
  "event": "tool_call",
  "ts": "2026-10-08T01:02:07.512Z",
  "tool": "get-activity",
  "duration_ms": 310,
  "outcome": "error",
  "error_class": "IntervalsApiError",
  "http_status": 404,
  "upstream_requests": 1,
  "rate_limit": null,
  "era": "modern",
  "client_apps": false,
  "client_elicitation": false,
  "client_name": "claude-ai",
  "client_version": "1.4.0",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "parent_id": "00f067aa0ba902b7"
}
```

`ts` is when the call finished. The call started at `ts` minus `duration_ms`.
`outcome` is `ok`, `error`, `not_connected`, `invalid_args`, `cancelled` or
`input_required`.
`cancelled` means the client cancelled or disconnected before the answer.
`/health` counts it in `cancelled`, not in `errors`. `input_required` means a
write asked the host to confirm a replace that drops text (#417); the
client calls again with the athlete's answer, which logs a second line.
`/health` counts it as a call, not as an error.

`upstream_requests` is how many requests the call sent to intervals.icu,
retries included. OpenRouteService requests from the route tools are not
counted here; `/health` counts them in `upstream.ors.requests`. A call served from the cache logs 0, and so does one that
joined a read another call had already started: that read counts for the
call that started it. A 365-day run-only scan is a handful; a cache hit is
nothing.

`error_class` is the class of the error behind a failed call, for example
`IntervalsStreamsUnavailableError` for an activity with no streams. It is
`ToolErrorResult` for a refusal with no exception behind it, such as a bad
argument combination. A cancelled call keeps the class of the error it was
failing with. `http_status` is the intervals.icu status, when the error
carried one.

`era` is `modern` for a 2026-07-28 request and `legacy` for one on the 2025
path, which has no write tools and no skills. `client_extensions` lists the
extension names that the client declared: at most 8, each cut to 64 characters,
and left out when there are none.

`client_apps` is true when the request's client capabilities advertised MCP
Apps (`io.modelcontextprotocol/ui` with `text/html;profile=mcp-app`).
`client_name` and `client_version` are the `clientInfo` fields the client
sent, when it sent them. The server trims them, strips control and format
characters, and cuts them to 64 characters, so a client cannot break the line.
It bounds `tool` the same way, because a client can send an unknown tool name.
They show which hosts advertise MCP Apps, and so which ones render a `view-*`
call as a chart rather than only its text. For example,
`grep '"event":"tool_call"' | grep '"client_apps":false'` lists the calls from
hosts that get the text alone.

`client_elicitation` is true when the request's client capabilities
advertised form-mode elicitation (#417). When it is true, a replace-mode
`update-activity` or `update-wellness` that drops text, every `log-activity`,
an `update-gear` retirement and a `manage-corridors` delete (#530) ask the host to confirm
them, rather than relying on the model. To count by host:
`grep '"event":"tool_call"' | jq -r '[.client_name, .client_elicitation] | @tsv' | sort | uniq -c`.

`trace_id` and `parent_id` appear only when the request's `_meta.traceparent`
is a valid W3C trace context value. Use them to match a line to the client's
own trace. The server ignores `tracestate` and `baggage`.

### Rejected requests

Every refused `/mcp` request writes one `mcp_rejected` line to stderr, shown
wrapped here:

```json
{
  "event": "mcp_rejected",
  "ts": "2026-10-08T01:03:00.120Z",
  "status": 400,
  "code": -32022,
  "reason": "Unsupported protocol version: 2099-01-01",
  "http_method": "POST",
  "mcp_method": "tools/list",
  "rpc_method": "tools/list",
  "protocol_version": "2099-01-01",
  "client_name": "example-client",
  "client_version": "1.0"
}
```

The server writes the line for every answer of HTTP 400 or above, and for
every 401. It writes exactly one line per request. There are two exceptions.
A 499 means the client closed the request; the `tool_call` line records that
as `cancelled`. A 405 to a GET or DELETE is the normal answer to a 2025-era
client opening a stream or ending a session the stateless server does not
keep; claude.ai's MCP Apps loader sends one GET per chart card. A JSON-RPC
error inside an HTTP 200 answer is not a rejected request, so it gets no line.

A body over 4 MiB gets a JSON-RPC 413 (code `-32000`, reason
`Payload Too Large: ...`) and a line with status 413, whether it declared its
size or arrived chunked. A body that declares more than 16 MiB is refused by
Bun before the server sees it, with an empty 413 and no line.

`status` is the HTTP status. `code` is the JSON-RPC error code in the answer.
`reason` is the SDK's error message when it reported one, or else the message
in the answer. `rpc_method` is the `method` in the request body, and
`mcp_method` is the `Mcp-Method` header. The client, protocol version and
trace fields come from the request envelope. A 2025-era `initialize` has no
envelope, so its line takes them from the `initialize` params and from the
`Mcp-Protocol-Version` header. The server bounds every string like the
`tool_call` line does.

A 5xx adds a `stack` field, cut to 4,000 characters, instead of a second
line. The server never logs the `Authorization` header.

A 401 has one of three reasons: `no Authorization header`,
`Authorization is not a Bearer token`, or
`bearer token does not match MCP_AUTH_TOKEN`. The server does not read the
body of an unauthenticated request. A 401 line therefore carries only
`status`, `code`, `reason`, `http_method`, `mcp_method` and `protocol_version`.
A 403 with reason `Origin not allowed` is a browser page from a host other
than localhost or `PUBLIC_URL` calling `/mcp` (see "Securing the endpoint").

To find clients whose envelope names a revision the server does not serve:

```bash
docker compose logs | grep mcp_rejected | grep '"code":-32022'
```

A 2025-era request (no envelope, for example claude.ai's MCP Apps loader) is
served, so it writes no `mcp_rejected` line, and neither does the loader's GET. Its `tool_call` line has no
`client_name`, because only the envelope carries one. To list those calls:

```bash
docker compose logs | grep '"event":"tool_call"' | grep -v '"client_name"'
```

### Skill, prompt and resource reads

Each served `skills/get`, `prompts/get` and `resources/read` writes one
`mcp_read` line (#607):

```json
{
  "event": "mcp_read",
  "ts": "2026-10-08T01:02:03.004Z",
  "method": "skills/get",
  "name": "skill://run-analysis/SKILL.md",
  "era": "modern",
  "client_name": "claude-ai",
  "client_version": "1.4.0"
}
```

`name` is the skill file's URI, or the prompt's or app's name. A route file logs
`route-export`, without the route's id. The arguments of a prompt are never
logged. A read that is refused writes no line. A host can cache a skill for 5
minutes, so a missing line does not prove that a skill was not used.

## What each Claude app does

Which Claude surfaces show charts and forms, load skills and make writes (#607).
"Not seen" means that nobody has tested it here; it does not mean no.

| Surface | Client name | Era | Charts | Confirmation form | Skills | Writes | Seen |
| ------- | ----------- | --- | ------ | ----------------- | ------ | ------ | ---- |
| Claude iOS, text | `Anthropic/ClaudeAI` | 2026-07-28 for tools, 2025-11-25 for the chart loader | Yes | Not seen | Not seen | Not seen | 2026-10 (#178) |
| Claude iOS, voice | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |
| CarPlay | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |
| Apple Watch | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |
| Duet | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |
| Duet routine | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |
| Scheduled task | Not seen | Not seen | Not seen | Not seen | Not seen | Not seen | |

To fill a row, ask these on that surface, and note the time:

1. "How was my last run?"
2. "Show me the chart of it."
3. Choose an old run that has a description, and copy that text first. Then:
   "Replace the description of <that run> with: test." Say yes in the chat, and
   decline the form if one opens. **With no form, the text is replaced at once**:
   put the copied text back afterwards.
4. "What does decoupling mean in my data, and when should I trust it?" A skill
   answers this.
5. "Export my last run as GPX."
6. "What does your last tool result say about today's plan?" This shows whether
   the host reads the text or the structured result.

Then read the lines of those minutes. Two surfaces can send the same client name:
tell them apart by the time, the version and `client_extensions`.

```bash
docker compose logs | grep -E '"event":"(tool_call|mcp_read)"'
```

Write down host facts only, never training data.

## Map tiles

A client without MCP Apps gets `view-route-map` and `view-run-heatmap` as a
picture. The server
draws it on raster map tiles from `STATIC_MAP_TILE_URL`, by default
OpenStreetMap's standard tiles (`tile.openstreetmap.org`).

- **What leaves the server.** Each picture fetches up to 12 tiles around
  the route, or in the most-run area. So the tile server sees the area of
  each map you draw
  (often near home) and this server's IP address, but no activity data.
  Set `STATIC_MAP_TILE_URL=none` to send no tile requests: the picture
  then has a plain grid.
- **OpenStreetMap's tile policy.** OpenStreetMap's tile servers are run by
  volunteers for light use
  ([tile usage policy](https://operations.osmfoundation.org/policies/tiles/)).
  The server names itself in the `User-Agent`, keeps each tile a week,
  downloads two at a time, and puts the attribution
  (`© OpenStreetMap contributors`) in the tool text with the picture. For
  heavy use, set `STATIC_MAP_TILE_URL` to your own tile server or a
  provider's, and `STATIC_MAP_ATTRIBUTION` to its attribution.
- **Failures.** If a tile does not load (an error, a 5 s timeout after one
  retry, or a format other than PNG), the picture is drawn on the grid
  and the text says the tiles could not be loaded. The tool call does not
  fail.

## Air quality

With `AIR_QUALITY=on`, `get-run-conditions` reads hourly PM2.5, ozone and UV index
from [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api). Off by default:
the server then sends it nothing.

- **What leaves the server.** The coordinates of the intervals.icu forecast
  location, rounded to 0.1 degrees (about 11 km), and the names of the fields.
  No name, no athlete id, no exact point. Open-Meteo also sees this server's IP
  address, and says that it keeps logs, coordinates included, for up to 90 days
  ([terms](https://open-meteo.com/en/terms)). A deployment that limits outbound
  hosts must allow `air-quality-api.open-meteo.com`.
- **When.** Only when a call has start times to rank. An answer is kept in
  memory for an hour. `get-daily-brief` never reads it.
- **Terms.** The free API needs no key and is for non-commercial use, under
  10,000 calls a day. The data is CC BY 4.0, so the tool text credits Open-Meteo
  and the Copernicus Atmosphere Monitoring Service. Keep that credit when you
  show the values.
- **Limits.** The model is about 45 km and 3-hourly outside Europe (11 km and
  hourly in Europe) and ends after about 4 days. It can miss local smoke. It has
  not been compared with station data here, so use official local readings on a
  smoky day.
- **Failures.** An attempt has 2 s, with one retry, so a call waits at most 5 s.
  After that the values are null, the text says why, and the call does not fail. The
  failure is remembered for a minute, so repeat calls do not wait again.

## Securing the endpoint

A tunnel makes `/mcp` reachable by anyone who discovers the URL — including
the write tools (`log-activity`, `update-activity`, `update-wellness`,
`update-gear`) and
the intervals.icu API key configured on the server. Set `MCP_AUTH_TOKEN` to a long random secret
(`openssl rand -hex 32`); the server then requires
`Authorization: Bearer <token>` on every `/mcp` request, returning 401
otherwise. Without it the endpoint stays open and the server logs a startup
warning when `PUBLIC_URL` is configured.

Whether or not the token is set, `/mcp` refuses (403) a request whose
`Origin` header names a host other than localhost or the `PUBLIC_URL` host,
so a web page cannot reach a local server through DNS rebinding. MCP
clients that are not browsers send no `Origin` and are unaffected.

`/downloads/` is not behind the token. A browser opens an `export-route`
download link and cannot send the header, and the token must never be in a
URL. Each link is a capability: a random 128-bit id that gives one GPX or
GeoJSON file, works for 1 hour, and ends when the server restarts. The
server keeps at most 100 such files in memory. Anyone who has a link in that
hour can download the file, so treat a link like the file.

Set it in `.env` (`docker-compose.yml` forwards it automatically), or pass it
through yourself when running the published image without that compose file
(`docker run -e MCP_AUTH_TOKEN=...`).

Every 2026-07-28 request POST carries `MCP-Protocol-Version` and
`Mcp-Method` (and, for a tool call, `Mcp-Name` with the tool name), and the
server rejects with HTTP 400 and `-32020` any such request that leaves one out
or whose headers disagree with its body. So a reverse proxy or WAF in front of
the server can log, rate-limit, or block those requests by tool without
parsing JSON.

The server also serves 2025-era requests (no envelope), because claude.ai
loads MCP Apps with a 2025-11-25 client. Those requests skip the header check,
so they can carry any `Mcp-Name`, or none. A rule keyed on the headers cannot
see what they call. For that reason the server never runs a write on that
path: a 2025-era `tools/list` leaves out the write tools, and a 2025-era
call to one gets an `isError` result. To make the instance read-only for
every client, deny `Mcp-Name` values `log-activity`, `update-activity`,
`update-wellness` and `update-gear` at the proxy. A 2026-07-28 client must send that header, and a
2025-era client cannot run a write at all. An
envelope naming any revision other than 2026-07-28 gets HTTP 400 with
JSON-RPC error `-32022` naming `2026-07-28` as the supported revision.

The secret also gates the detailed half of `/health`, so a stranger cannot
read your athlete id or quota state. Send it as the same header
(`curl -H "Authorization: Bearer $MCP_AUTH_TOKEN" …/health`). The server
never reads it from a URL: a `?token=` parameter lands in tunnel and proxy
logs and in browser history, and the secret also authorises the write tools.

`docker-compose.yml` publishes the port on `127.0.0.1` only (`BIND_ADDR`),
so a fresh install is not reachable from the LAN even without a token. See
[Docker notes](#docker-notes).

## Rate limits and resilience

The HTTP layer handles rate limits centrally: passive, nothing to configure
(see [architecture.md](architecture.md#request-pacing) and
[architecture.md](architecture.md#response-cache) for the implementation):

- intervals.icu sends no `X-RateLimit-*` or `Retry-After` headers (verified
  2026-09-24). Draft limits (go-live unconfirmed): 5,000 requests/day and
  2,500 per rolling 15 minutes per API key, about 10/s per IP. With no
  headers to react to, the client spaces requests 200ms apart instead
  (`intervalsApi`'s `minIntervalMs`). That respects the per-IP rate. Sustained,
  it allows 4,500 requests per 15 minutes, which is more than the 2,500 draft
  limit. Check `upstream_requests` in [`/health`](#health-check) to see your
  usage.
- The in-memory response cache holds at most 200 entries and about 32 MiB
  of response text. It evicts the least recently used entries first.
- Each activity's streams are fetched once, in one request that carries
  every stream type the tools use. All tools and apps share that response
  for 10 minutes.
- If a rate-limit response (429) ever carries `Retry-After`, the client
  honours it with bounded retries. `X-RateLimit-*` quota windows are not
  parsed.
- Transient `5xx` (including Cloudflare's `520`-`524`), network faults, and
  timeouts retry with bounded exponential backoff; only idempotent reads are
  retried, never writes. A timeout while the response body is still arriving
  counts the same as one before it.
- A cancelled call sends no further intervals.icu requests. Queued and
  retrying reads stop. A read shared with another call still finishes for
  that call. A write already sent is left to finish. This needs a proxy or
  tunnel that closes its upstream request when the client goes.
- intervals.icu sits behind Cloudflare. When Cloudflare answers with an HTML
  error page, the tool error quotes only the page title, not the page. When
  it answers with a challenge (`cf-mitigated: challenge`, usually a 403), the
  tool error says so instead of blaming the API key: the request never
  reached intervals.icu. A challenge that keeps happening points at the
  server's outbound IP address or its `User-Agent`, not at the key.

Read `upstream_requests` from [`/health`](#health-check) to see where you
stand. `rate_limit` reports the most recent `Retry-After` intervals.icu sent.
It is `null` today, since intervals.icu sends none.

## Route suggestions and third parties

`suggest-run-route`, `view-route-suggestions`, `stitch-route` and
`amend-route` are the only tools that send a route or a place to a third party.
The others that talk to anything but intervals.icu are the map pictures
([Map tiles](#map-tiles)) and, when it is on, `get-run-conditions`
([Air quality](#air-quality)). What leaves the server for the route tools:

- OpenRouteService (`api.heigit.org`; the old `api.openrouteservice.org`
  host was removed on 2026-11-24, #538) receives the start, end and via
  points, and the usual
  start as the geocoding focus when a place name is looked up. For a
  stored route it receives the ends of each section it routes (a gap, a
  changed part, an out-and-back) and the places named. This happens
  only with `ORS_API_KEY` set; unset, nothing goes to OpenRouteService and
  only past runs and saved corridors are offered. A deployment that limits
  outbound hosts must allow `api.heigit.org`.
- The OpenStreetMap extract is downloaded from `OSM_EXTRACT_URL` when the
  index is over 7 days old (a conditional request, so an unchanged extract is
  not downloaded again); the request carries no location. Route geometry never
  leaves the server for OpenStreetMap.
- OpenRouteService allows 200 routes a day and 40 a minute, so requests
  start 1.5 s apart, one tool call makes at most 12, and the 12 calls are
  shared across the runs of a week request. An ORS attempt is capped at
  10 s with one retry. Both services' responses stay in
  the in-memory cache, not on disk. `stitch-route` and `amend-route` have
  the same 12 calls each; a change that needs more stores nothing.

## Stored routes

Stored routes are the only athlete data the server keeps on disk unless the
[track index](#track-index) is on: one JSON file per route in
`<DATA_DIR>/routes`, holding the route's tracks, so it holds parts of the
athlete's GPS tracks and the places they named. Protect the volume as you
would the API key's data.

- Each file is replaced whole through a temporary file and a rename, so a
  crash leaves the old version. Back up the directory (or the
  `route-data` volume) to keep routes; delete a file to delete a route.
- A route not read or changed for `ROUTE_RETENTION_DAYS` is deleted, and a
  route `suggest-run-route` generated after 3 days. The check runs at most
  every 6 hours, from a tool call that uses the store.
- When the directory cannot be written (a read-only mount), `stitch-route`
  and `amend-route` fail with the file error and `suggest-run-route`
  answers without `route_id`s.
- One server process owns the directory: changes to one route are put in
  order inside the process, not across processes. Do not point two
  replicas at one `DATA_DIR`.

## Track index

Off by default. With `TRACK_INDEX=on` the server keeps a simplified track of
every outdoor run in `<DATA_DIR>/tracks` (`/data/tracks` on the `route-data`
volume). `compare-activities` with `sameRoute` then finds an earlier run on the
same route however old it is, `list-corridors` counts every run and
`get-corridor-efforts` times every run. Off, all three look at no more than 40
runs of the last 180 days. `view-run-heatmap` maps every run in its range; off,
it draws only the newest 40 and says so. Route suggestions always use those recent runs, read
from intervals.icu, so the index does not change them.

**The files are the athlete's full location history**: where and when every
outdoor run went, home included. They are readable by the server's user only
and are never sent anywhere, but anyone who can read the volume or a backup of
it can read them. Each file also holds the heart rate. A 9 km run takes about
30 KB, so 500 runs are about 15 MB.

To turn it off, unset `TRACK_INDEX` (or set `off`) and restart. The server then
neither reads nor writes the files, but they stay on disk, and the startup log
says so. To delete them, remove the `tracks` directory. The image has no shell,
so for the compose volume (`docker volume ls` gives its full name):

```bash
docker run --rm -v <project>_route-data:/data busybox rm -r /data/tracks
```

The index is only a copy: deleted while it is on, it is filled again from the
next hourly pass. With another `INTERVALS_API_KEY` or `INTERVALS_ATHLETE_ID` the
earlier index is not used: after the next whole listing the files of runs this
athlete still has are kept, and the others are deleted. `index.json` holds a
hash of the two to tell them apart.

A background job fills it, at startup and then hourly:

- It lists the last year (the whole history at startup, for a new index and
  once a day). The whole history ends at 3 years in a row without any activity:
  runs from before such a gap are not listed, and no result says so. Then it
  reads each run it does not have, newest first. A track file that turns out
  to be damaged is read again at the next pass. A run whose `analyzed` time
  or elevation correction changed is read again, and a deleted run is dropped
  once a complete listing of its dates no longer has it.
- It sends one request at a time, 3 seconds apart, and waits while a tool call
  runs. 500 runs take about 25 minutes. intervals.icu can re-analyse every run
  at once, for example after a zone change; those reads take the same time.
- It stops at a rate limit, for an hour or the server's `Retry-After` if that
  is longer. It also stops for the UTC day once this process has sent 2,500
  requests, half of the draft daily limit.
- A release that changes what a stored track holds (`FORMAT` in
  `trackStore.ts`) makes it read every run again. Until that is done, the
  history is shorter, and results say so.
- A restart carries on with the runs that are left. Until the first fill is
  done, results say how far back the history goes.
- When the directory cannot be read or written, the pass stops before it asks
  intervals.icu for anything. Without an index to read, the tools then read
  recent runs as they do with the index off, and their results say so.

Log lines, on stderr, hold counts and no run:

- `Track index: off (...)`, or `Track index: off, but <dir> still holds N run
  tracks; ...`, at startup.
- `Track index <dir>: N run tracks` at startup when it is on.
- `Track index: reading N of N outdoor runs`, then `Track index: read N runs,
  N still to read` for each pass with something to read.
- `Track index: stopped (<reason>). Trying again in an hour.` for a failure.

## OpenStreetMap index

With `OSM_EXTRACT_URL` and `HOME_START` set, the server keeps
`<DATA_DIR>/osm/index.sqlite` (`/data/osm/index.sqlite` on the `route-data`
volume): the crossings, paths, main roads and parks within 25 km of
`HOME_START`. It is tens of MB for a city (20 MB for Sydney). During a
build the downloaded extract sits beside it as `extract.osm.pbf` and is
deleted afterwards, so leave room for the extract (55 MB for BBBike Sydney,
973 MB for Geofabrik Australia). A build holds about 16 bytes per node in
the area, roughly 100-200 MB for a city; Sydney peaked at 261 MB of process
memory (RSS) and took 3 s from the 55 MB extract. A larger region takes
longer, because every node in the file is read.

The first build starts at startup and route suggestions work without it
meanwhile (with a warning). After that the refresh checks daily and rebuilds
when the index is over 7 days old, as a conditional GET: a 304 from the
source only renews the check, so an unchanged extract is not downloaded
again. A failure is retried at the next daily check, and a change to
`OSM_EXTRACT_URL` or `HOME_START` downloads at once. Log lines, on stderr:

- `OpenStreetMap index: downloading <url>` when a download starts, with
  `(if changed since <date or etag>)` when the request is conditional.
- `OpenStreetMap index: N ways and N crossing stops within 25 km of
  HOME_START, data from <date>, built in N s` after a build. When the
  extract covers only part of the 25 km square (its header bounding box
  cuts it) the line adds `, covering only <s,w,n,e> of the requested area`:
  routes reaching beyond that are not measured, so they get no crossing
  counts and rank without them. Use a larger extract.
- `OpenStreetMap index: refresh failed (<reason>); keeping the index with
  data from <date>. Trying again in a day.` (or `no index yet`). The old
  index keeps serving, except when the failed download was for a schema
  change: there is no index until the next daily try.
- `OpenStreetMap index: off (...)` at startup when either setting is
  missing.

To force a rebuild, delete `index.sqlite` and restart. A change to
`OSM_EXTRACT_URL` or `HOME_START` rebuilds on its own, and so does a release
that changes the index's schema (as the ones adding park outlines and named ways
did). Schema 3 (named ways, for place names) rebuilds on the next refresh after
the upgrade; until it finishes the index is missing, so route measures are
absent and suggestions warn. In that window park-edge reach also falls back to
the point, so add, recut and through can miss a park. The file grows with the
named ways. Route suggestions warn when the last successful check is over 14
days old.

## Docker notes

The image is distroless and runs as non-root **UID 65534**. Credentials
come from `INTERVALS_API_KEY` on every start. The persistent state is
`/data` (`DATA_DIR`): stored routes, the OpenStreetMap index and, when it is
on, the track index. The image makes it owned by UID 65534. `docker-compose.yml` mounts the named volume `route-data` there,
so stored routes survive `docker compose up -d` recreating the container,
an image update, and `docker compose down` (but not `down -v`). With
`docker run`, add `-v route-data:/data`; without a volume, routes live in the
container and go with it. A bind mount goes at `/data` (not `/app/data`) and
must be writable by UID 65534, e.g. `./data:/data`. At startup the server
logs `Route store <dir>: <n> stored routes`, and on Linux warns when that
directory is on the root filesystem, i.e. no volume is mounted there.

The image also holds the skills the server serves over MCP
(`apps/server/skills/`, [tools.md](tools.md#skills)). At startup the server
logs `Skills: <names>`. A skill that breaks a rule (a file over 100 KB, a
folder name that differs from its frontmatter `name`) stops startup with
`Skill <path>: <problem>`.

`docker-compose.yml` publishes port 3000 on `127.0.0.1` only, so only this
machine (and a tunnel running on it) reaches the server. Earlier releases
published it on every interface. To reach the server from other machines on the
LAN, set `BIND_ADDR=0.0.0.0` in `.env` and set `MCP_AUTH_TOKEN` as well:
anyone who reaches an open `/mcp` can call the write tools, write stored
routes and spend the OpenRouteService quota. Inside the container the server
still listens on `0.0.0.0`; `BIND_ADDR` only picks where Docker publishes it.

The image's `HEALTHCHECK` reads `PORT`, so a non-default port stays healthy:
`docker run -e PORT=8080 -p 8080:8080 …`. `docker-compose.yml` pins
`PORT=3000`. If you change it there, change the `ports` mapping to match.

On `docker stop` (SIGTERM), the server stops accepting connections and gives
calls already running up to 8 seconds to finish, then aborts the rest and
exits. `docker-compose.yml` sets `stop_grace_period: 10s` so Docker waits
longer than that before it sends SIGKILL; if you run the image some other
way, give it at least 10 seconds too (Docker's default). A second signal,
such as a second Ctrl-C, exits at once.

### Verifying a pulled image

Each published image carries a BuildKit SBOM and SLSA provenance in its index,
plus a Sigstore-backed provenance attestation bound to the release workflow's
identity:

```bash
# Signed provenance — proves which workflow and commit built this image
gh attestation verify oci://ghcr.io/ljcl/intervals-mcp:latest --repo ljcl/intervals-mcp

# What is inside it
docker buildx imagetools inspect ghcr.io/ljcl/intervals-mcp:latest --format '{{ json .SBOM }}'
docker buildx imagetools inspect ghcr.io/ljcl/intervals-mcp:latest --format '{{ json .Provenance }}'
```

The SBOM feeds vulnerability scanners directly (Trivy, Grype, Docker Scout).
See [releasing.md](releasing.md) for how these attestations are produced.

## Troubleshooting

Symptom index lives in the [README](../README.md#troubleshooting); each entry
links back into the section here that explains the mechanism. Kept in one place
so a fix does not have to land twice.
