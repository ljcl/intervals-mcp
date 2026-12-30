# intervals-mcp

Remote MCP server connecting AI tools to intervals.icu run data.

## Documentation

Reference docs live in `docs/`. Read the relevant one before working in its area;
this file holds only the invariants that apply to every change.

| Doc | Read before |
| --- | ----------- |
| [docs/architecture.md](docs/architecture.md) | Changing server internals (transport, HTTP layer, cache, errors, analysis math, tool metadata) |
| [docs/mcp-apps.md](docs/mcp-apps.md) | Adding or changing an MCP App package, `packages/ui`, or `packages/data` |
| [docs/tools.md](docs/tools.md) | Adding, renaming, or describing tools/prompts/skills — it is the single catalog; keep it current |
| [docs/api-notes.md](docs/api-notes.md) | Calling the intervals.icu API; record verified behaviour here |
| [docs/operations.md](docs/operations.md) | Configuring or debugging a deployed instance |
| [docs/development.md](docs/development.md) | Turborepo, coverage gates, Storybook gates, Docker image build |
| [docs/releasing.md](docs/releasing.md) | Shipping — PR titles are Conventional Commits; release automation does the rest |
| [docs/project.md](docs/project.md) | Filing/triaging issues, editing the project board |
| [docs/Intervals_MCP_Server.md](docs/Intervals_MCP_Server.md) | Capability reference to upload as project knowledge in a Claude project, for a client without skills over MCP. Generated from `apps/server/skills/`: edit the skills, not this file |

## Architecture invariants

One line each; full rationale in docs/architecture.md. These exist because
breaking them has shipped bugs — do not work around them locally.

- **2026-07-28 is the revision; 2025-era requests are served read-only.**
  `mcpEndpoint.ts` serves both statelessly per request with
  `legacy: "stateless"`, because claude.ai loads MCP Apps with a 2025-11-25
  client. A claim-less request skips the `Mcp-Method`/`Mcp-Name` header check,
  so a proxy rule keyed on those headers cannot see it: `createServer` gets the
  request's `era`, and on `legacy` its `tools/list` leaves out every tool not
  annotated read-only and `dispatchToolCall` (`readOnly`) refuses one. Never
  serve a write on the 2025 path. No sessions (`Mcp-Session-Id` is gone;
  GET/DELETE answer 405). An envelope naming an unserved revision gets HTTP
  400 `-32022`. The endpoint parses every POST body itself with
  `parseJsonWithLargeInts` → SDK `parsedBody`; that seam keeps 64-bit ids
  intact.
- **Rate limits and retries live in `fetchClient.ts`, never per-tool.**
  Parses only `Retry-After` into a snapshot (intervals.icu sends no
  `X-RateLimit-*` windows); bounded retries honour `Retry-After`; transient 5xx (Cloudflare 520-524 too)/network faults retry
  GET/HEAD only, never writes. The body read is inside the attempt, so its
  timeout retries and is a `RequestTimeoutError`. Error bodies reach a
  message only through `summarizeErrorBody` (an HTML page becomes its title).
  A cancelled call starts no new attempt, retry or wait; a started write is
  never interrupted (docs/architecture.md#cancellation). The snapshot is
  stored only when a response carries `Retry-After`; `FetchClient`
  counts upstream attempts for `/health` and records each client's last
  success and failure (`getUpstreamHealth`); only `intervalsApi`
  (`countsForCall`) also notes them, through `noteUpstreamAttempt`
  (`callScope.ts`), for the call's `upstream_requests`, which counts
  intervals.icu requests only.
- **Error types survive translation.** `handleApiError` rethrows
  `RateLimitError` unmodified (its `detail` is the bare window description a
  tool can quote) and wraps everything else in `IntervalsApiError extends HttpError`
  (`intervalsClient.ts`), so `tools/_errors.ts` can branch on the type or
  status without string-matching. Flattening to plain `Error` silently kills
  callers' `instanceof`/status checks; degrade only on a type or status that
  is still there.
- **Caching policy lives in `intervalsCacheTtl`** (`fetchClient.ts`;
  path-keyed TTLs; key is full URL, TTL matches query-stripped path; a
  `readOnly` POST, as ORS routing is, is retried and cached
  like a GET with its body in the key). Writes
  invalidate descendants AND ancestors; `skipCache: true` guards append
  reads. intervals.icu sends no rate-limit headers, so its client
  (`intervalsApi`) paces itself instead: `minIntervalMs` enforces a minimum
  gap between the start of consecutive request attempts, across concurrent
  callers, rather than reacting to a response after the fact. The cache is
  bounded by entries and `RESPONSE_CACHE_MAX_BYTES`; pacing runs on the
  monotonic clock, TTLs on the wall clock.
- **Intervals stream reads go through `loadIntervalsStreams` in
  `intervalsStreams.ts`**; only a genuine 404 or empty result throws
  `IntervalsStreamsUnavailableError`, the one error a caller may degrade on
  (but `swimIntervals.ts` keeps intervals.icu's time on any failure).
  It maps a `heartrate` sample of 0 or below (a sensor dropout, which
  intervals.icu sends as 0) to `null`, once, for every caller; `watts` and
  `cadence` zeros stay 0. It derives `moving` too: a time gap is a stop only
  when the distance across it gives a speed under 0.5 m/s, so it always
  requests `distance` (#73). It always requests the one superset
  `INTERVALS_STREAM_TYPES` and returns only the requested columns.
- **Derived numbers have exactly one home.** GAP: `hillAnalysis.ts`
  (`resolveGapModel` picks intervals.icu's own `ga_velocity` or Minetti,
  and `gapBasis` is the metres and seconds every GAP number sums;
  `gapFactor`, `computeGrades`, and `gapGrades`, the 100 m averaged grade,
  are the Minetti parts; `gradeAdjustedSpeeds` for a GAP stream; the factor for a
  plan on a course not run yet: `planningFactor`, never Minetti);
  `splitAnalysis.ts` and `get-aerobic-analysis` import, never re-derive.
  Race splits over a course's hills, its main climbs and what they cost:
  `raceCourse.ts`, read by `loadRaceCourse.ts`; climbs and descents of an altitude
  track: `climbLegs` in `splitAnalysis.ts`.
  Best-effort stretches inside one activity: `bestEffortWindows` in
  `activityBestEfforts.ts` (the pace-curve rule).
  CTL/ATL/TSB and any projection/taper math: `fitnessTrend.ts` (TSB from
  wellness: `ctlAtlTsb`; 7-day change: `ctlDelta`, sent to the app in its
  payload; form as a percentage of fitness: `formPercent`, and the band
  limits for each `FormDisplay` in `trendBands`; the athlete's setting is
  read by `loadFormDisplay` in `formDisplay.ts`, kept for an hour). Where a
  calendar projection's plan ends, and its warnings: `calendarPlan.ts`. How far a
  projection runs, and `plannedLoads` after the calendar plan: `plannedLoads.ts`. A planned
  workout's steps, their text and whether any has a target: `workoutSteps.ts`;
  planned against done, and a planned name that disagrees with its stored
  distance: `plannedWorkouts.ts`; planned steps against the laps that ran them:
  `planVsLaps.ts`; the calendar read of an activity's paired workout:
  `loadPairedWorkout` in `tools/_pairedWorkout.ts`. HR-zone bounds: `resolveHrZones` in `activityZones.ts`; zone
  ranges from bounds: `zoneRanges` there (shared by `buildZoneSet` and
  `athleteZones.ts`, which holds the settings zones and the LTHR, max HR
  and threshold pace checks). Run types: `PACE_ACTIVITY_TYPES` in `packages/data`
  (`activity-types.ts`; `utils/running.ts` re-exports it). Indoor
  activities (`trainer`): `isIndoor` there. The athlete's ignore marks:
  `ignoreWarnings` in `activityIgnore.ts` (a warning, never removed data).
  Step-cadence spm and averaged running dynamics: `activityCadenceSpm`/
  `buildRunningDynamics` in `utils/running.ts` (shared by `get-activity` and
  `compare-activities`). Lap text rendering: `formatLapLine` in
  `intervalLaps.ts` (shared by `get-activity-laps` and `get-running-summary`).
  Cadence unit label (spm, strokes/min, rpm): `cadenceLabel` in
  `packages/data` (`activity-types.ts`; `intervalLaps.ts` re-exports it for
  the text tools, the apps import it); `cadenceUnit` in `intervalLaps.ts` is
  the legacy `units.cadence` value. Swim SWOLF and distance
  per stroke: `swimStrokeMetrics` in `utils/running.ts`. A swim interval's moving time,
  from the streams: `swimIntervals.ts`, read through `intervalMovingTime` in
  `intervalLaps.ts`.
  Interval reps from laps: `selectCleanWorkLaps`/`repsFromLaps` in
  `intervalAnalysis.ts`, `activityReps` there for a whole activity, and
  `unsteadyRunKind` there for the run whose decoupling gets no band (a rep session or one hard effort); similar-session rules, and which planned
  sessions share a target pace: `intervalSimilarity.ts`; one target pace across a
  block: `targetProgress.ts`.
  Average HR, cadence and power of a climb, split or rep: `addSensorSample`/
  `sensorMeans` in `hillAnalysis.ts`; a mean weighted by moving time:
  `timeWeightedMean` there. Rounding that keeps null, and a count with its
  noun: `roundOrNull`/`plural` in `formatters.ts`; a pace that can be missing:
  `paceMinPerKm` in `utils/running.ts`. Smallest and largest of a chart series
  with gaps: `valueRange` in `packages/data` (`ramp.ts`).
  Rep session or 1 km/1 mile auto-laps, from a list row: `isRepSession` in
  `repSession.ts` (shared by `get-training-load`, `list-activities`, `list-gear` and
  `search-wellness-comments`).
  Running efficiency factor (m/min per beat): `speedEfficiencyFactor` in
  `aerobicAnalysis.ts` (shared by `get-aerobic-analysis` and
  `compare-activities`). Training-load weeks, warnings and trend:
  `trainingLoadWindow`/`aggregateWeeks`/`selectRunWeeks` in `trainingLoad.ts`
  (shared by `get-training-load` and its app feed); a week's long run and
  HR zone seconds are summed there too. The steady runs mostly above zone 2:
  `steadyRunIntensity.ts`. Two blocks side by side, and how their
  days line up: `trainingBlocks.ts` (`compare-training-blocks`). A block's long runs side by side and
  their earlier half against the later: `longRunProgress.ts`. An activity whose training load is
  missing: `isLoadMissing`, and its warnings `missingLoadWarnings`, there too
  (both trend tools, the load line of `get-activity`). The easy/moderate/hard split of zone
  seconds: `intensitySplit` (its seconds: `intensitySeconds`) in `packages/data`
  (`zones.ts`; the activity-zones app and `get-training-load` import it). Speed to pace/speed, its
  label and unit in the MCP Apps: `speedDisplay` in `packages/data/src/speed.ts`;
  in the text tools: `sportSpeed` in `utils/running.ts`, which wraps it.
  Corridor efforts (timing a pass, which ones rank, when two are level, the
  trend): `corridorEfforts.ts`, on the passes of `corridorPasses` in
  `corridors.ts`, the one rule for route planning too.
  Stream wire precision: `STREAM_DECIMALS` in `streamPrecision.ts`.
  The run heatmap's lines and their run counts: `runHeatmap.ts`; its colour
  scale and packed lines: `heatmap.ts` in `packages/data`.
  The fallback picture of a map (Web Mercator plan, tiles, line):
  `planRouteMap`/`renderRoutePng` in `staticMap.ts`; PNG reading:
  `decodePng` in `pngDecode.ts`.
  Hill for repeats: `bestRepeatHill` in `hillAnalysis.ts`. Start clusters:
  `startClusters.ts`, with the run history and how far back it goes
  (`historyScope`, `historyNote`). Route candidate rules (past-run matching, terrain bands,
  generated climb): `routeCandidates.ts`. Waterfront loops (edge windows,
  their waypoints, near corridors): `waterfrontRoute.ts`. Stitched via legs (passes, sections,
  same line, combinations, fills): `historyLegs.ts`. Stored-route track math
  (cut, join, version diff, carrying a km between versions, the 30 m join gap,
  dead-end spurs): `routeGeometry.ts`; stored-route rules and the summary the
  text and the map share: `routeBuilder.ts`. Road crossings, signals, off-road
  path share, main-road km, green, park and waterfront share of a route: `routeOsmStats` in
  `osmIndex.ts` (built by `osmIndexBuild.ts`, refreshed by
  `osmIndexRefresh.ts`). Route score, its weights, known lines and route notes:
  `routeScore.ts`; retraced metres: `retracedM` in `routeGeometry.ts`. Place
  names at a point: `placeNear` in `osmIndex.ts`. Corridor names, found
  stretches, covering runs, runs through a place, overlaps and a corridor via's
  direction combinations: `corridors.ts`; the line-follower index under known
  lines: `lineFollowers` in `routeScore.ts`.
  Which altitude stream an analysis reads (corrected `fixed_altitude` or the
  recorded `altitude`), `elevation_source` and its note: `resolveElevation`
  in `elevationSource.ts`, which reads the recorded one when the two gains are
  too far apart (`autoGainRatio`, `autoGainMinM`) or part over one stretch (`autoStepMinM`), and no caller named a source (the route tools' past-run tracks use it too; the
  source of an activity's own total: `activityGainSource` there); for
  `elevationSource: "both"`, each source
  (`resolveBothElevations`), its summed gain (`streamGainM`) and the
  sensitivity warnings, whose thresholds are `ELEVATION_SENSITIVITY` there.
  Forecast windows, their ranking and the heat note (never a pace):
  `runConditions.ts`, read by `loadRunConditions.ts`; at the parse in
  `intervalsClient.ts` the forecast's coordinates are rounded to 0.1 degrees and its
  place string dropped, and neither is ever returned or logged. Smoke, ozone and
  UV bands and their notes: `airQuality.ts`; they never change the ranking, and no
  text says that the air is safe.
  The daily brief's choice of facts and its headline (never a score or a
  verdict, and no number of its own): `dailyBrief.ts`; it reads the default ranges
  of the tools that own the numbers, so they share cached reads.
  Weather, dew point, wind (m/s to km/h, headwind notes, wind by half) and the
  weather note: `activityWeather.ts` (FIT humidity read by `fitWeather.ts`);
  the temperature of two halves of a block, on one source:
  `compareTemperatures` there.
  Read `weather-summary` only for an activity whose record already has wind,
  and never call `/activity/{id}/map?weather=true`: that GET re-analyses the
  activity and stores the result (docs/api-notes.md). Two runs' per-km
  difference and its drift verdict: `compareKmSplits` in `kmComparison.ts`, on the splits of
  `analyseSplits` (`get-split-analysis`). The activity chart's splits are the same
  (`analyseSplits`, mapped by `activityChartSplits.ts`), and its Reps view is
  `get-interval-analysis`'s own result. Stream decoupling/EF:
  `streamAerobicAnalysis` (`get-aerobic-analysis`, `get-running-summary`,
  the long runs of `get-training-load` through `tools/_longRunDrift.ts`).
  Gear use over a window, a reminder's estimated date and the auto-assign check:
  `gearUsage.ts`. Niggle episodes (the 14-day gap, the training before a start):
  `niggleEpisodes.ts`. Food and fluid totals and their averages (today left
  out, never 0): `mapIntake`/`averageIntake` in `tools/getWellness.ts`.
  Usual range of HRV, resting HR and sleep (7-day average against the 60 days
  before): `wellnessBaseline` in `wellnessBaseline.ts`, its wording
  `usualRangeText` in `packages/data`; whether a day has synced:
  `isWellnessSynced` in `tools/getWellness.ts`.
  Reading all history in 366-day windows, and when it stops:
  `readHistoryWindows` in `utils/historyWindows.ts` (`list-activities`,
  `search-wellness-comments`).
  Run totals over a period and their text line: `runTotals.ts` (shared by
  `get-athlete-stats` and `get-running-recap`); recap periods, streaks and
  month rows: `runningRecap.ts`.
  Cadence pace zones and the cadence-against-pace slope: `cadence.ts` in
  `packages/data`. Each pace names its moving time (`moving_time_source`).
  Breaks from running and the return after each: `runningBreaks.ts`.
  The sources behind a race prediction, today's or a past one: `predictionSources` in
  `racePrediction.ts`; past races against it: `racePredictionHistory.ts`.
  The sentences of an MCP App card (`takeaway`, `notices`, `about`) beside the text
  tool's wording of the same fact: `CardNote` in `cardText.ts`. An activity's date,
  distance, time, average speed, HR and climb for a card: `activitySummary.ts`. Weekly
  averages: `weeklyAverages` in `trainingLoad.ts`, and which spike is recent:
  `isRecentWeek` there. Form in words: `formState` in `fitnessTrend.ts`; the 7-day
  averages against usual in words: `usualAveragesText` in `wellnessBaseline.ts`.
  Text tool and app reading different copies is the failure mode these prevent.
- **Stored routes live in `routeStore.ts`** (one JSON file per route under
  `getDataDir()`, `/data` in the image, a compose volume). Nothing else
  touches those files. Corridors (kind `corridor`, id prefix `c`) live there
  too and are never swept. A version is appended, never rewritten; amend-route
  refuses a `base_version` that is not the latest, checked inside the
  per-route lock before any routing. Every routing call counts against the
  per-call ORS budget, and a call that runs out stores nothing. Results
  never carry geometry: `export-route` links it (a `resource_link` that
  `resources/read` rebuilds, and a 1-hour `/downloads/` capability URL
  from `fileDownloads.ts`, under `getPublicBaseUrl()`, not behind the
  bearer secret), `view-route-map` draws it. An image or a
  file's link rides in the result's `attachments`, which only the
  `tools/call` handler adds to `content`.
- **The track index lives in `trackStore.ts`** (`<DATA_DIR>/tracks`, off
  unless `TRACK_INDEX` is on: it is a full location history). Only
  `trackIndexFill.ts` fills it, never a tool call: one request at a time, none
  while `liveCalls()` is above 0, `noRetry`, and a run is dropped only after a
  complete listing of its dates. A disk fault stops a pass; it is never read as
  an empty index. Tools read it through `loadRunStarts` with an explicit
  window; rules that count runs keep `"recent"`.
- **Skills have one home: `apps/server/skills/<name>/`**, served by
  `skills.ts` (`io.modelcontextprotocol/skills`, SEP-2640) on the 2026-07-28
  era only. The catalog is read once at startup and held in memory;
  `createServer` never reads the disk. Markdown only, the folder name equals
  the frontmatter `name`, our own limits (100 skills, 100 KB per file,
  400 KB per skill) are enforced at load, and a skill names only real tools
  (`server.integration.test.ts`). No `allowed-tools`. The skills are the
  long-form guide: docs/Intervals_MCP_Server.md is generated from them
  (`capabilityReference.test.ts`, `UPDATE_CAPABILITY_REFERENCE=1`), and every
  prompt is named in a skill (`skills.test.ts`).
- **Telemetry:** `dispatchToolCall` emits one JSON line per call; timer starts
  before token resolution (not-connected calls count); a returned `isError`
  counts as an error unless the call was cancelled (`cancelled`);
  `recordToolCall` can never fail the call it describes; each line records
  `era`, `client_apps`, `client_elicitation`, `client_extensions` and
  `client_name` from the request envelope; each served `skills/get`,
  `prompts/get` and `resources/read` writes one `mcp_read` line
  (`recordSurfaceRead`), never with a prompt's arguments, and `/health` counts
  both per client (20 names, then `other`); each line also
  records `ts`, bounded client strings and tool name, W3C trace ids and
  `error_class`/`http_status` noted in the call scope; every refused /mcp
  request (HTTP 400+ except 499 and a GET/DELETE 405, and 401) writes one
  `mcp_rejected` line, never with `Authorization`.
- **Progress:** every handler gets a `ReportProgress` closure (third arg,
  always present). Tick counter without `total` (spec demands monotonic
  increase; multi-phase calls can't carry two denominators); time-based
  throttle with `important: true` bypass; fire-and-forget.
- **`Bun.serve` options live in `httpServer.ts`.** `idleTimeout` stays above
  the SSE keep-alive (`SSE_KEEP_ALIVE_MS`): Bun's 10 s default cut streamed
  calls mid-flight. Shutdown drains in-flight calls for `SHUTDOWN_GRACE_MS`,
  which stays below compose's `stop_grace_period`; tests check both.
- **The API key comes from `getIntervalsApiKey()`** (`config.ts`), passed to
  handlers as argument 2; never read `process.env.INTERVALS_API_KEY`
  elsewhere. A missing key maps to one not-configured message naming the env
  var.
- **The time zone has one home: `getTimeZone()` (`config.ts`).** Never read
  `process.env.TZ` or Intl's default zone elsewhere; `checkConfig()` is the
  startup gate (docs/architecture.md#configuration-and-time-zone).
- **intervals.icu data goes through `intervalsClient.ts`; routing and
  geocoding go through `orsClient.ts`; OpenStreetMap data through the local
  index (`osmIndex.ts`), never a live OSM API; the raster basemap tiles
  under `view-route-map`'s picture through `tileApi` in `mapTiles.ts`
  (STATIC_MAP_TILE_URL, from `getStaticMapTiles()`); air quality and UV through
  `openMeteoClient.ts` (Open-Meteo), only while `AIR_QUALITY` is on.** The retired Strava client has been deleted; do not
  add another client for data intervals.icu already holds.
- **Ids go through `intervalsActivityIdInput`** (accepts an optional `i`
  prefix, e.g. `i189807578`), in `tools/_ids.ts`. Advertised schema is
  string-only (`idJsonSchemaOverride`) because ids above 2^53 are rounded by
  hosts' `JSON.parse` unrecoverably; safe-int numbers accepted at runtime,
  normalised to digit strings; handlers pass strings through without parsing
  back.
- **Tools returning data publish `outputSchema` + matching
  `structuredContent`** from `tools/outputs.ts` (schemas grouped, not per
  file). Text tools reuse the apps' mappers rather than re-deriving, e.g.
  `get-activity-zones` calls `mapIntervalsZones` from `activityZones.ts`. Empty
  results emit a valid payload (`count: 0`). `warnOnSchemaDrift` keeps dev
  honest. Hosts cache schemas across deploys: output objects stay open
  (`toOutputSchema`), and `output-schema.lock.json` fails a required field
  that goes away or widens (`UPDATE_OUTPUT_SCHEMA_LOCK=1`; say so in the PR).
- **`update-activity` never claims success or silently fails on an
  ambiguous write.** It reads the activity fresh, refuses a description
  with no `descriptionMode` that would drop existing text, then validates
  `gearId` against a `skipCache: true` `list-gear` read, in that order, so
  a missing activity reports not-found before any gear error. If the PUT
  itself times out, or anything fails after it resolved (the confirming
  re-read, parsing), it cannot tell whether the write landed, so it says so
  and points at `get-activity` rather than inviting a blind retry.
  `update-wellness` and `update-gear` follow the same pattern (pointing at
  `get-wellness`/`list-gear`); all three decide "never sent" with
  `isDefiniteWriteRejection` (`tools/_errors.ts`). `update-gear` makes one
  change per call, so a call is one write. A replace that drops text, from
  a client with form-mode elicitation, first returns `input_required`
  through `confirmWrite` (`tools/_confirm.ts`) and writes only on an accept
  bound to the same change by `requestState`; a decline sends nothing, and a
  cancel is reported as not answered, never as a refusal. The
  same round guards an `update-gear` retirement and a `manage-corridors`
  delete.
- **`log-activity` adds a completed run and nothing else.** One POST, never
  retried. It refuses a run that ends after now or overlaps a listed activity
  (`findOverlaps` in `utils/manualActivity.ts`: elapsed time, compared as
  instants through `localInstants`, fresh list from two days before), and
  always confirms through `confirmWrite`; an overlap in doubt is refused when
  the client cannot confirm. The list, the confirmation and the POST run under
  one in-process lock, so two calls cannot both send. The duplicate
  check never relies on `external_id`. The confirmation says that
  intervals.icu can assign the default shoe; the reply names the stored gear
  and says when there is no load. `createManualActivity` invalidates every
  read a new activity changes, whatever the outcome.
- **Annotations come from the three `_annotations.ts` constants**, never inline
  objects — they decide whether hosts grant reads durably or re-prompt forever.
  `READ_ONLY` states `destructiveHint: false` explicitly (its documented
  default is `true`). Nothing may set `_meta["anthropic/requiresUserInteraction"]`.
  `server.annotations.test.ts` holds an exhaustive read/write classification
  table — a new tool must be added to it.
- **Tool identity is a published contract.**
  `tool-surface.lock.json` fingerprints `name + annotations + inputSchema +
  outputSchema + _meta`; `toolSurface.test.ts` fails on drift. Regenerate
  deliberately (`UPDATE_TOOL_SURFACE_LOCK=1 bunx vitest run
  src/toolSurface.test.ts`) and say so in the PR — users pay a round of
  re-prompting. The top-level `title` and `description` are outside it;
  never set `annotations.title`, which is inside it.
- **Tool descriptions stay under 1,800 characters** (Claude Code cuts one
  at 4,096 when it loads it up front, 16,384 when it defers it; the cap
  leaves room for hosts that cut shorter): what and when, which sibling to
  use instead, then only behaviour the schema does not show. Name the plain
  questions a tool answers: a host that defers tools finds them by keyword
  search. No "Parameters:" section; the field `.describe()`
  texts carry the inputs. Shape and rules: docs/tools.md.
- **Server instructions have one home: `serverInstructions`
  (`instructions.ts`).** Sent in `server/discover` to every chat, so they
  stay under 1,800 characters and name only tools that exist; the
  integration test checks both. Every tool, prompt and app resource has a
  display `title`, and so does `serverInfo` (`serverInfo.ts`, which also
  holds the icon and `websiteUrl`).
- **Protocol-surface tests go over the wire**
  (`server.integration.test.ts` via `mcpTestClient.ts`): capabilities, object inputSchemas (no `$ref`), string
  ids, `structuredContent`, `isError` not JSON-RPC errors, app resources,
  prompts. Extend the shared client, never a new bootstrap copy.
- **Tool error text has one home: `toolErrorText` (`tools/_errors.ts`).** It
  branches on `RateLimitError` / `HttpError.status` (404, 402, 401/403)
  and the typed `response.cloudflareChallenge` flag (checked before 401/403),
  never on message text; every `isError` text starts with `❌`. Imports come
  from `fetchClient.ts` and the leaf `callScope.ts` only (tool tests mock the
  client module with bare factories, so an import from there would be
  `undefined` under those mocks). Catch blocks and the dispatcher's final
  catch call it for the text and write the `{ content, isError: true }`
  literal themselves; a refusal outside the outer catch returns
  `errorResult(text)`, and a failure the tool words itself takes its text from
  `notedErrorText`. `toolErrorText` also notes the failure's class and
  status (`noteCallFailure`). A text with no error to translate (the
  dispatcher's unknown-tool, invalid-arguments and missing-key texts) gets the
  prefix from `prefixedErrorText` in the same file. Tests reject with the
  `__fixtures__/errors.ts` shapes (`handledRateLimit`,
  `handledNotFound`, `handledSubscriptionRequired`), never a plain
  `Error("404 Not Found")`.
- **The response cache never shares references and coalesces in-flight
  GETs.** Every value `FetchClient` hands out (hit, populating miss, coalesced
  awaiter) is a `structuredClone`; concurrent identical cacheable GETs share
  one upstream promise (failures never cached, write invalidation drops
  in-flight entries, `skipCache` bypasses both). The shared read runs on its
  own controller, never a caller's signal. Never return a cached object
  by reference or add a per-tool in-flight map.
- **State needed below the handler (`FetchClient`) lives in `callScope.ts`**,
  opened once by `dispatchToolCall`; handler-visible per-call facts stay in
  `ToolCallContext`. Work meant to outlive a call never
  starts inside one.
- **The Bun version has one home: root `packageManager`.** CI reads it via
  `bun-version-file`; `dockerRuntime.test.ts` pins the Dockerfile's
  `FROM oven/bun:<tag>` lines to the same x.y.z, because Dependabot bumps the
  base image but never `packageManager`, and the lockfile must be resolved and
  installed by the same Bun. The same test pins `.tool-versions` (mise/asdf)
  so a local install cannot resolve the lockfile with a stale Bun. Node's
  home is the `.tool-versions` `nodejs` line (full x.y.z): CI's setup action
  installs it, and the test pins the Dockerfile's `FROM node:<tag> AS node`
  (the Node that builds the MCP Apps) to it.

## Key Directories

- `apps/server/`: MCP server (tools, HTTP transport, config)
- `apps/server/skills/`: skills served over MCP (one folder per skill; catalog in docs/tools.md#skills)
- `apps/storybook/` — Storybook host rendering the UI packages (co-located stories)
- `packages/activity-chart/` — React + Recharts MCP App for interactive activity charts
- `packages/cadence-trends/` — React + Recharts MCP App for cadence trend analysis
- `packages/training-load/` — React + Recharts MCP App for weekly distance and training load in two panels, with a trend line, spike weeks and a panel for the chosen week
- `packages/route-map/` — React MCP App for activity GPS maps, stored routes, route suggestions and the run heatmap (MapLibre basemap by default, pure-SVG offline grid fallback; no Recharts)
- `packages/compare-activities/` — React + Recharts MCP App comparing two activities: a bar per km for two runs, an overlay of their streams, and a table of the totals
- `packages/activity-zones/`: React MCP App for per-activity HR and pace time in zone (rows, no Recharts; power zones dropped for now; see docs/api-notes.md)
- `packages/fitness-trend/` — React + Recharts MCP App charting CTL/ATL/TSB with warning bands and a dashed taper, calendar-plan or rest projection
- `packages/wellness-trend/` — React + Recharts MCP App charting HRV, resting HR and sleep from get-wellness's numbers, one panel each on a shared date axis
- `packages/data/` — Shared pure data utilities (formatting, activity types, smoothing). Formatters live here, once (`formatting.ts`): MCP App packages cannot import each other, so a formatter two apps need has exactly one home; duplicated copies are invisible to knip and Biome. Server-side equivalent: `apps/server/src/formatters.ts`; sport-specific transforms in `utils/running.ts`
- `packages/ui/` — Shared presentational React components: the parts of a card (CardStack, CardHeader, Takeaway, StatStrip, ChartFrame, ChartPanel, Note, SourceNote, RowGrid, IntensityBar, Swatch), Pill, Tooltip, Legend, AppShell and the empty, error and loading states, plus the app-shell runtime (`AppRoot`, `useServerToolData`, `useServerToolFetcher`, `useModelContextSync`, `useAskClaude`, `useMobileMode`)
- `packages/design-system/` — Shared design tokens, color constants, and Storybook preview
- `packages/vite-config/` — Shared Vite config for MCP App single-file builds
- `packages/tsconfig/` — Shared TypeScript configurations
- `docs/` — Reference documentation ([index](docs/README.md))

## Agent Skills

Project-scoped Agent Skills are vendored under `.agents/skills/` and surfaced to Claude Code via
symlinks in `.claude/skills/`. Externally-sourced skills are tracked in `skills-lock.json` (source
+ content hash); locally-authored skills are not locked.

- `mcp-authoring` — locally-authored, framework-neutral guidance for building and reviewing MCP
  servers and apps (primitives, tool schema design, MCP App UI, OAuth, testing). Use it when
  changing server tools, resources, or the MCP App packages.
- `backlog-sweep` — locally-authored procedure for re-verifying open GitHub issues against the
  current code and fixing drift. Run it after an epic, breaking change, or wide refactor merges,
  or before planning a batch of backlog work.
- `bun` — Bun runtime, package manager, test runner, and bundler usage (well-known source).
- `github-actions-docs` — docs-grounded help for the workflows under `.github/` (GitHub source).

## Styling

- Use CSS Modules (`*.module.css`) for all React component styling — no inline `style={}` for static styles
- Use `data-*` attributes for state-driven variants (e.g. `data-active`, `data-hidden`)
- Keep inline `style` only for truly dynamic values computed at runtime (e.g. per-entry colors from props)
- Recharts component props (`stroke`, `fill`, `strokeWidth`, etc.) are library API and stay as props
- Design tokens come from `packages/design-system` via CSS custom properties (`var(--color-*)`, `var(--font-*)`)
- Spacing: use `var(--space-*)` tokens (`--space-0-5` through `--space-6`, a 4px grid with half-steps) instead of hardcoded px
- Border radius: full-rounded elements use `var(--border-radius-full)`
- Line heights outside the default 1.5: use `var(--line-height-tight)` or `var(--line-height-relaxed)`
- Uppercase label letter spacing: `var(--letter-spacing-wide)`
- Shared Recharts numeric tokens live in `packages/design-system/src/chart-tokens.ts`. Use `getChartTokens(mode)`, `CHART_MARGIN`, `xAxisProps(mode)`, `yAxisProps`, `gridProps` and the cursors in any new chart view
- `MOBILE_BREAKPOINT_PX` lives in design-system and is re-exported from `packages/ui`

### Headless primitives (Base UI)

[Base UI](https://base-ui.com/) (`@base-ui/react`, pinned in `packages/ui`) is the headless
primitive of record for any non-trivial interactive control — anything that needs focus
management, positioning, dismissal, or roving tabindex (Select, Menu, Dialog, Popover, Combobox,
Slider, ToggleGroup, etc.). Reach for it before hand-rolling these. Keep all styling in CSS Modules
with `data-*` selectors (Base UI exposes `data-pressed`, `data-disabled`, etc.; you can also keep
passing your own `data-*` where the existing selectors expect them). Use `@base-ui/react`, not the
frozen `@base-ui-components/react`.

Not every component needs a primitive. `Tooltip` (rendered inside Recharts' tooltip, which owns
positioning), `Skeleton`, and `AppShell` are presentational and stay hand-rolled.

Chart accessibility: every Recharts chart sets `accessibilityLayer` (keyboard focus + arrow-key
tooltip stepping; off on a phone where the chart has no tooltip, and in activity-chart, whose panels
share one cursor, docs/mcp-apps.md) plus `title`/`desc` props rendered as SVG `<title>`/`<desc>`, with narration
built by a unit-tested `a11y.ts` in each MCP App package; this convention owns the
interactive-control migration.

## MCP App essentials

The complete shell/mobile/theming/view-tool guide plus per-app details:
[docs/mcp-apps.md](docs/mcp-apps.md) — read it before adding or substantially changing an app.
Non-negotiables:

- Every app's `main.tsx` is `AppRoot`'s four-branch state machine (connect error → unusable input
  → waiting for input → content) from `packages/ui`; pre-content states render inside the same
  `AppShell` so card chrome is stable from first paint.
- An app with a required id declares `missingArgsMessage`; omitting it strands the app on a
  permanent skeleton calling the server with `id: undefined`.
- Mount fetch: `useServerToolData`. Keyed/on-demand fetches: `useServerToolFetcher` — never a
  hand-rolled effect, never a "cached or in flight" guard (a failed fetch satisfies neither, so
  the effect refetches forever).
- A card is one `CardStack` with its parts in the order of
  [Card anatomy](docs/mcp-apps.md#card-anatomy): one takeaway from the server, four stats at most,
  one unit per plot. `AppShell` alone insets it. `checkCohesion` tests the layout after every story.
- A card has no number or verdict of its own, and a color has one meaning (the role tokens in
  `tokens.css`): warning tokens for care, danger tokens for a failure only.
- Every app opens with `CardHeader`; no-data renders `EmptyState` (test what the chart actually
  needs, not just row count); layout comes from `mode` via `getChartTokens(mode)`.
- Fullscreen: a chart card passes `fill` to `AppShell` and puts its chart in `FillChart`; never size a
  chart by `displayMode` in an app.
- Mobile detection: `useMobileMode(hostCtx)` only. Bias toward mobile — false positives are
  cosmetic, false negatives make charts unreadable.
- New app checklist: an `"./app.html": "./dist/app.html"` entry in the package's `exports`
  (the server resolves resources through it at runtime and throws without one), one
  `APP_RESOURCES` table entry in `server.ts` (drives both resource descriptor and content
  `_meta.ui`), one runner `COPY` line in the Dockerfile (`dockerRuntime.test.ts` enforces
  coverage in both directions), stories with desktop + `claudeIosCard` variants, and
  `fullscreenStory` ones for a chart, and one entry in `apps/storybook/stories/shippedCards.ts`.

## Commands

```bash
bun install               # Install all deps (workspace-aware)
bun run check             # Full verification: lint + knip + test (with coverage thresholds) + typecheck + build + boundaries
bun run check:affected    # Same, but only packages changed since main (root lint, knip and typecheck:root always run)
bun run build             # Build all packages (via Turborepo)
bun run build:affected    # Build only changed packages
bun run test              # Run all tests (via Turborepo)
bun run test:stories      # Run every Storybook story as a Vitest browser-mode smoke test
bun run check:story-docs  # Fail when a Storybook component has no Docs page
bun run test:stories:coverage # Same, plus render-path coverage into coverage-stories/
bun run test:coverage     # Tests with coverage (per-package coverage/ output)
bun run coverage:summary  # Aggregate coverage into one markdown table (CI job summary)
bun run shots --list      # List story ids; `bun run shots <id>…` screenshots them to story-shots/; `--compare <git ref>` writes before/after pairs
bun run cards             # PNG sheets of all the shipped cards to story-shots/cards/
bun run typecheck         # Typecheck all packages plus root scripts/configs (via Turborepo)
bun run typecheck:affected # Typecheck only changed packages
bun run lint              # Lint all packages (Biome, root task)
bun run lint:fix          # Auto-fix lint issues
bun run knip              # Dead code / unused export analysis
bun run audit             # Dependency audit gate (bun audit, high and above, less AUDIT_IGNORES)
bun run boundaries        # Package boundary enforcement
bun run dev               # Dev mode (via Turborepo)

# Server only
cd apps/server
bun run start        # Start server
bun run dev          # Watch mode
bun run test         # Run server tests (Vitest)
bun run test:watch   # Watch mode

# UI development
cd apps/storybook
bun run storybook    # Storybook on port 6006

# Single-file rebuilds
cd packages/<mcp-app>
INPUT=app.html bunx vite build

# Docker
docker compose build
docker compose up -d
docker compose logs -f
```

## Verification gate

Run before declaring a task complete, opening a PR, or cutting a release — each step is a hard
requirement (details: [docs/development.md](docs/development.md#verification-sweep)):

```bash
bun run check             # fastest local gate; prefer check:affected on a branch
bun run test:stories      # needs Playwright browsers
docker compose build      # when the change affects the container
```

Coverage ratchets only ever rise: `scripts/coverage-ratchet-guard.ts` wraps each `test:coverage`
run and restores any threshold vitest's `autoUpdate` would have lowered. A rewrite in a
vitest.config.ts is always a raise; commit it, never hand-edit the values. CI's
`scripts/check-coverage-thresholds.ts` step fails a PR that lowers a threshold (including a removed
key) against `origin/main` (escape hatch: the `coverage-lower-ok` label) and warns, without
failing, when a raise in the run has not been committed (docs/development.md#coverage-thresholds).

Turborepo caches all tasks; Biome and Knip run as root tasks (do NOT move root `lint` under turbo —
infinite loop). Package boundaries are enforced by `turbo boundaries`; CI runs on every PR.
