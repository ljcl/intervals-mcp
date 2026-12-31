# Tool reference

Everything the server exposes: tools, prompts, skills, permission behaviour,
and example requests. The single home for this catalog — README and AGENTS.md link
here instead of keeping copies.

Tool names and schemas are a published contract: grants are stored per tool
identity, so renames or schema reshapes re-prompt every user. See
[architecture.md](architecture.md#tool-metadata) before changing either.

Dates and default date windows use the server's time zone: `TZ` when it names
a zone other than `UTC`, else the athlete's intervals.icu time zone; `/health`
reports which ([operations.md](operations.md#time-zone)).

> **Status.** All tools below talk to intervals.icu directly and are
> verified against a real account. `get-fitness-trend`, `get-training-load`,
> and `get-running-dynamics` are exercised by `scripts/live-check.ts`;
> `update-activity`'s write path was verified once, separately, with
> explicit user approval, see docs/api-notes.md. `update-wellness` and
> `update-gear` send the requests the intervals.icu web app sends (read from
> its code, docs/api-notes.md). `update-gear`'s add-reminder and reset paths
> had one approved live write check (2026-10-27); `update-wellness` has not
> had one yet. The request behind `log-activity` had one approved live probe
> (2026-12-24, docs/api-notes.md); the tool itself has not been run live. Every MCP App tool below
> (see [Visualization tools](#visualization-tools)) reads intervals.icu
> streams and activity data through the same adapter; the retired Strava
> client has been deleted from the codebase (see AGENTS.md).

## Writing tool descriptions

A tool's `description` is what a model reads to choose the tool, so every
description has the same three parts:

1. What the tool does and when to use it, with an example request where it
   helps ("how was my run?").
2. When not to use it, and which tool to use instead. Tools that overlap
   name each other: `get-running-summary` says it already includes the laps
   and HR zone time, so `get-activity-laps` and `get-activity-zones` are
   skipped.
3. Only behaviour the schema does not show: defaults that depend on other
   data, errors, gaps, caveats.

Never add a "Parameters:" section. Each field's `.describe()` text already
reaches the host in the input schema, and those texts are part of
`tool-surface.lock.json`, so they cannot be reworded casually. Leave out
developer notes, repo paths and dated examples. Keep a description under
1,800 characters (about 1,200 is typical). Claude Code cuts a description at
4,096 characters when it loads the tool up front and at 16,384 when it
defers it (`CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` changes both; before
v2.1.296 the shorter limit was 2,048), and the model never sees the rest
(#39). The 1,800 cap leaves room for hosts that cut
shorter. `server.integration.test.ts` checks the
cap over `tools/list`, rejects a "Parameters:" section, and checks that every
tool a description names exists. `buildToolDefs` trims the text, so the
template literals in the tool files can open and close on a newline.

### Deferred tools and tool search (#531)

Claude loads a connector's tools on demand (tool search): with this server
connected as a claude.ai connector, a Claude Code session gets all its tools
as names only, and loads one when a keyword search finds it. The server
instructions still arrive in full, and they name the entry tools. So a
description should open with the plain questions the tool answers, in the
athlete's words ("what did I do last week?", "my legs are sore today"), as
`get-running-summary`'s "how was my run?" does. Put them in the first
sentence: tool search matches a query against only the part of a
description within the shorter limit. In a check on 2026-11-26,
"how was my run" found `get-running-summary` first, but "what runs did I do
last week" found `list-corridors` before `list-activities`, and "log that my
left calf is tight today" found no tool of this server. Both descriptions
now name those questions.

The server sets no `_meta["anthropic/alwaysLoad"]`, which would keep a tool
loaded up front in Claude Code. `_meta` is inside `tool-surface.lock.json`,
so setting it makes every user approve those tools again, and the
description fix needs no lock change. Set it only if a check after a deploy
still shows an entry tool missed, and say in the PR that the lock changed.

## Server instructions and titles

The server sends a short orientation as its MCP `instructions` in
`server/discover`, so every chat starts with the rules: where ids come from,
which tool to call first, how to route fitness questions, the whole-body
versus run-only rule, units and time zone, and how to use the write tools
safely. The text lives in `apps/server/src/instructions.ts`. Keep it under
1,800 characters with the longest time zone name it can carry (32 characters,
`America/Argentina/ComodRivadavia`); the integration test measures both the
configured zone and that one. When you rename, add or remove a tool, check the routing
there too: `server.integration.test.ts` fails if the text names a tool that
does not exist.

Every tool, prompt and app resource also has a display `title` (for example
"Running summary" for `get-running-summary`) for hosts that show titles
instead of ids. Titles are outside `tool-surface.lock.json`, like
descriptions.

## intervals.icu tools

| Tool | Description |
| ---- | ----------- |
| `list-activities` | Compact, date-bounded activity list with units; the entry point for finding activity ids; swim pace per 100 m, speed for other sports, interval reps, achievement types; `textContains` finds text in names or descriptions in the window; filters by distance, race, gear and indoor, over past years with `allHistory`, newest or longest first |
| `get-activity` | One activity in detail: metrics, load, HR zones, running dynamics, intervals, gear name, achievements, HR recovery; use after list-activities |
| `get-activity-streams` | Time-series streams for one activity, downsampled to a bounded number of points, including running dynamics |
| `list-gear` | The athlete's gear (shoes) with mileage, purchase date, notes, retirement status, reminders and auto-assign rules; with `usageDays`, how each pair was used over that window |
| `get-wellness` | Daily wellness (HRV, resting HR, sleep, weight, VO2max, steps, CTL/ATL/TSB, logged food and fluid, how the athlete feels) for a date or range, with the 7-day average against the athlete's usual range; ranges past 90 days (max 366) return weekly averages that leave out CTL/ATL/TSB, ramp, sleep score, SpO2, respiration and comments (use `get-fitness-trend` for load) |
| `search-wellness-comments` | Days whose wellness comments contain a word or phrase (case-insensitive), each with the full comment and that day's 1 to 4 scores; the 366 days to today by default, up to 20 years, or `allHistory`; `match_count` and `truncated` say when the list was cut; `episodes` groups a niggle's mentions and shows the training before each start |
| `get-activity-laps` | Laps of an activity, derived from its intervals, with sport-aware pace/speed, GAP, HR, power, cadence |
| `get-running-summary` | get-activity's detail fields for a run plus cadence, HR zone, and running-dynamics assessments, a lap breakdown, the planned workout, the weather with humidity and dew point from the FIT file and modelled wind and rain, and decoupling and efficiency factor computed from the streams when intervals.icu has none |
| `get-running-dynamics` | Ground contact time, vertical oscillation/ratio, step length, and cadence for a run, with VO/GCT target assessments and a per-WORK-interval breakdown |
| `get-activity-zones` | Time spent in each HR zone and, for a run, each pace zone for an activity, from the activity's own recorded zone bounds |
| `get-athlete-zones` | The athlete's own LTHR, max HR, HR and pace zones, threshold pace and FTP from sport settings, with a check of LTHR and max HR against recent heart rate bests, and of a running threshold pace against critical speed |
| `compare-activities` | Compare two activities side-by-side: pace, HR, cadence, load, running dynamics and weather, plus activity2-activity1 differences, an efficiency verdict, and a per-km table with a constant-offset or growing-drift verdict; with `sameRoute`, earlier runs on one run's route and a comparison with the newest |
| `get-hill-analysis` | Climb/descent detection with GAP and early-vs-late climb effort drift |
| `get-split-analysis` | Even km splits with a two-halves pacing verdict stated on the clock and grade-adjusted, and the wind over each half |
| `get-aerobic-analysis` | Aerobic decoupling and efficiency factor on a grade-adjusted, pace or power basis from streams, with intervals.icu's own values labelled apart |
| `get-interval-analysis` | Interval detection with urban-stop-aware rest classification and rep fade; the steps of the paired planned workout beside the laps that ran them; with findSimilar, earlier sessions with the same reps |
| `get-best-efforts` | Best times at standard running distances, or pool swim distances with pace per 100 m: over your history from intervals.icu's pace curves (optionally by month, quarter or year, with critical speed), or inside one run with where each started |
| `get-race-prediction` | Predicted race times from intervals.icu pace-curve points (Riegel) alongside intervals.icu's own critical-speed model, with confidence, source point, and km goal-pace splits |
| `check-race-predictions` | Past race results against the prediction from the day before each one, with the climb and temperature of each race and the average difference over 3 races or more; runs that look like an unmarked race are listed to ask about |
| `get-athlete-stats` | Run totals and totals for every sport (count, moving time, distance, whole-body load and calories per activity type) for this week, the last 4 weeks, this month and YTD, plus last year to date (totals only for all sports) and any `oldest`/`newest` range, each run set naming its longest run, aggregated from list-activities data |
| `get-running-recap` | A month, a year or any range up to 366 days of running: totals against the period before, a row per calendar month, the biggest month and week, active days, streaks, the longest and hilliest run, races, and the best times set in the period |
| `compare-training-blocks` | Two training blocks of the same length, lined up by the days before each last day (usually race day): run distance, time, climb, load, long runs, rep sessions, HR zone split, efficiency with its temperature, CTL at the start and end, the differences, and the weeks side by side. A later block that is not over is compared with the same first days of the earlier one |
| `get-running-breaks` | Each break from running (10 or more days without a run by default) with the weekly distance before it, the return week by week, the weeks until that distance was back, the other training in it, and the wellness notes around its start |
| `get-fitness-trend` | Fitness/fatigue/form (CTL/ATL/TSB), whole-body from intervals.icu wellness or run-only computed locally, with rest, planned-load or intervals.icu calendar projection and a solved taper to a target form on a target date; `newest` reads a past window, with no projection or taper |
| `get-training-load` | Weekly running volume and volume-spike warnings, each week's long run with its pace, GAP, heart rate, efficiency and temperature, the earlier long runs against the later ones (with their heart rate drift when `longRunDrift` is set), the weekly HR zone split (easy/moderate/hard), the steady runs that were mostly above zone 2, weekly efficiency and its trend with the temperature behind it, weekly intervals.icu training load and the types it covers, plus current CTL/ATL/TSB; `newest` ends the weeks on a past date |
| `get-planned-workouts` | Planned workouts from the intervals.icu calendar with their steps and targets, each done, to do or not done with the activity that completed it, the runs no planned workout covers, and run totals per week, planned against done; this week and the next 6 days by default |
| `get-run-conditions` | The best time to run on a day from the intervals.icu weather forecast, for the next planned run or `durationMin`: start times ranked by the worst rain, feels-like and gusts over the whole run, daylight, and one recent run of similar length to compare; the whole-day row past the 3-hour steps. With `AIR_QUALITY` on, smoke, ozone and UV beside each time |
| `get-daily-brief` | The facts for "should I run hard today?" in one call with no inputs: today's sessions and the next two planned days, recovery against the usual range, whole-body form and its 7-day change, the last 3 days of activities with load and time in hard zones, logged soreness, fatigue and injury, a volume spike, the best time for today's run, and what is `missing` |
| `suggest-run-route` | Where to run a planned run from the intervals.icu calendar: the athlete's past runs from that start that fit the distance and terrain, plus a route generated by OpenRouteService (three where the start has no run history within 300 m); `start`, `end`, `via` (one place or an ordered list) and `terrain` as the plan says, `prefer: "waterfront"` for a run along the water, `distanceKm` with `date` to override the stored distance, or alone for a one-off run today |
| `stitch-route` | Join parts of past runs, stored routes, saved corridors, routed sections and out-and-backs into one stored route; returns a `route_id`, version 1, and each section's km, source, climb and path share, never geometry (writes this server's route store) |
| `amend-route` | Change one part of a stored route into a new version (move, add or remove a via point, replace or trim a section, or replace one with a saved corridor, add an out-and-back, fit a distance, reverse, undo, restore); refuses a stale `base_version`; returns the distance change and the km range that changed (writes this server's route store) |
| `list-corridors` | Saved running corridors (named lines the athlete runs again and again) nearest first, or by name when no start is known, each with its `route_id`, length, path share and how many runs follow 80% or more of it (every run with `TRACK_INDEX` on, else the recent ones), plus stretches recent runs repeat that are not saved yet (numbered, most-run first, each marking the found stretches and corridors it overlaps by 20% or more), or with `through` (one or two places) the newest 10 runs through them (read-only); `near`, `through` |
| `get-corridor-efforts` | Every run over a saved corridor timed like a private segment (`corridor`, a name or `route_id`), or one run on each corridor it covered (`id`): elapsed and moving time, pace, GAP, average HR, efficiency, temperature, rank and change from the effort before, with each direction's best, latest and trend; close efforts are called level, and `history` says how far back it looked (read-only) |
| `manage-corridors` | Save a corridor from a past run's km range, two places a run passes, or a stored route's km range; re-cut it (`recut`, a new version, same id), rename it, mark it one-way, or delete it (destructive); `action`, `route_id`, `name`, `one_way`, `activity`, `route` |
| `export-route` | A stored route's version or a past run's GPS track as a GPX or GeoJSON file, with a waypoint every km and any pins: a browser download URL that works for 1 hour (needs `PUBLIC_URL`), and a resource link the client reads |
| `log-activity` | Add a completed run that was not recorded (date, start time, distance, moving time, optional name, note, RPE and feel), echoing what intervals.icu stored, gear and training load included (write tool) |
| `update-activity` | Update an activity's name, description, gear, RPE, feel, race mark or tags, echoing before/after values, with gear names (write tool) |
| `update-wellness` | Log how the athlete feels on a day (soreness, fatigue, stress, mood, motivation, injury, sleep quality, comments), echoing before/after values (write tool) |
| `update-gear` | Retire or un-retire a gear item, or add or reset a distance reminder on it, echoing before/after values (write tool) |

`suggest-run-route` plans one planned run, or up to 7 days of them
(`days`), from the calendar. Only outdoor planned runs count (Run and
TrailRun; a VirtualRun is skipped). `distanceKm` with no `date` plans a
one-off run today without reading the calendar; with `date` and none
planned it plans a route anyway. A planned run already done (its event is
paired with an activity) is left out, so the next one is planned, and a
warning names the runs left out. A cheap argument error (a place name with no
`ORS_API_KEY`, point-to-point with no `end`) is reported before the history
load. When only 1 or 2 routes come back, `routes_note` says why (null
otherwise).

- Start: `start`, else `HOME_START`, else the most frequent start of recent
  GPS runs (`startClusters.ts`: starts within 300 m cluster, recent runs
  weigh more, at most 40 runs from the last 180 days). A named place is
  geocoded with the usual start as focus. A start with no history within
  range is treated as travel.
- Past runs: up to 6 near the start and within 10% of the distance are
  considered and 2 kept. With `via`, the distance and terrain rules are
  replaced by passing within 100 m of every via point in order
  (`passesInOrder`), so a past run at any distance can be offered;
  `distance_diff_m` shows the gap, and a run off the asked terrain names its
  band in `summary` and its fit is halved. The score orders the candidates
  (see Score below); every recording of a route already offered is excluded
  later in the same week. For `hill-repeats`, hills are found on every match
  before the 6 are chosen, and routes with a hill come first.
- Generation: one new route at the athlete's usual start, three where the
  start has no run history within 300 m, from `wanted + 1` seeds so the score
  has a choice. Seeds come from the run's date, so a week request and a
  one-run request for the same day get the same loops. A seed takes at
  most 2 ORS calls (one rescale, by at most 0.75 to 1.33 times, and none
  when the first answer is more than twice or under half the distance), and
  a tool call at most 12. A loop usually lands within 5% of the distance; a
  loop or out-and-back more than 25% off is dropped, with a warning when
  none is left. Ferries are avoided, and a route with a ferry is dropped.
  Point-to-point routes are as long as the streets make them, and
  `distance_diff_m` shows the difference.
- Via routes (`fitVia`): a loop is routed start, via points, start; an
  out-and-back start, via points, then the same way back. One call routes
  the via points alone; when that is more than 5% short, each seed adds a
  stretch point (`stretchWaypoints`: a loop's beside the middle of one leg,
  the seed picking leg and side; an out-and-back's turnaround past the last
  via point, the seed turning its heading), placed from the gap and the
  streets' detour factor and moved once as a loop's length is rescaled. A
  stretch point ORS cannot reach (404) costs that try only. Every call is
  charged to the same 12. The 25% rule applies, but a via route is never
  dropped: when none is within 25%, the nearest is kept with a warning
  naming the target, its distance and why (the via points alone are too
  far, generation stopped, or no detour came closer). `via` stays the
  first via point in the structured result; `via_points` has them all in
  order. A via whose words match a saved corridor's name (`matchCorridor`,
  `corridors.ts`) runs the whole corridor; up to 4 direction combinations
  are built, shortest straight-line joins first, and the score picks (a
  one-way corridor only as stored); it needs no geocode and no
  `ORS_API_KEY`, no generated route is made while a via is a corridor, a
  stitched route runs it as a fixed section, and `via_points[].corridor`
  names it. A via refused as too coarse names a corridor whose name holds
  its words. A `via` string holding a JSON list (what a host still holding the
  2.12 string-only schema sends for a list) is read as that list.
  `distance_source` says whether a run's distance came from the event or
  from `distanceKm`. intervals.icu stores only the steps that have a
  distance, so when an event's name gives a distance ("6.5 km", "10K",
  "5 mi"; not a rep's "6x1km") more than 15% from the stored one, the run
  warns with both and keeps the stored one. The first ORS failure other than a cancellation stops
  generation for the rest of the call with one warning, keeping the routes
  already made; past runs always come back. ORS allows 200 routes a day,
  and the 12 calls are shared across the runs of a week request.
- Stitched via routes (`historyLegs.ts`): with via, each leg between
  consecutive anchors (start, via points, then the start, the end, or
  nothing for an out-and-back's way out) takes the shortest section of a
  loaded past run (the 40 runs of 180 days, from any start) that passes
  within 100 m of both ends, either way along it, unless it is longer than
  twice the straight line plus 500 m. A run's own direction of travel is
  preferred: its section the other way is used only when no forward one
  qualifies, so a loop's way back is its other side. A combination in which
  a leg runs an earlier leg's line backwards is dropped: a stitched route
  never comes back the way it went (an out-and-back's fold aside). Sections
  on one line (lengths within 10%, 10 points each within 30 m of the other)
  group, most runs first, 3 per leg. A covered leg always takes a section;
  ORS routes each run of uncovered legs through the via points between, and
  each join over 30 m, at most 4 calls a run from the same 12 (a 404 drops
  that route only). The two combinations nearest the distance are built.
  They take the 25% rule with generated routes, are scored like the others,
  are stored like them (as their sections: a run, a corridor and a routed
  join each, from 0 m; an out-and-back is one section), and go out as
  `kind: "generated"` with `history_share` set: a new kind would break hosts
  holding the old tool list. Without ORS_API_KEY, one needing no join is
  still offered.
- Out-and-backs along past runs (`outAndBacksAlong`, `historyLegs.ts`):
  without `via`, when no past run from the start fits (none in the 10%
  band and asked terrain), each run from the start at least half the
  distance gives its first half-distance and the same way back, a loop
  also its other way round; newest first, duplicates removed, 6 scored. They
  make no ORS call, land on the distance, go out like stitched via routes
  (`kind: "generated"`, `history_share` 1, shape `out-and-back`, no
  `sections`), and share the 2 places past runs have, so a new loop keeps
  one. In the same case `loopsJoined` (`historyLegs.ts`) joins past loops
  from the start: two that together land within 5% of the distance, then
  one loop and an out-and-back along another run for the rest. Pieces that
  overlap by 20% or more (`linesOverlap`) or meet more than 100 m apart are
  not joined; newest loops first, 6 scored. They go out the same way with
  shape `loop`, two loops carrying their two run `sections`, and share the
  same 2 places.
- A via matched no better than a suburb or city (a Pelias layer other than
  venue, address or street), or to a place lacking a word of the text, is
  refused, naming the match (`coarseVia`), in every tool that takes a via. A
  start, end or `toward` may be a suburb; a suggest-run-route start or end
  matched that coarsely and lacking words of the text is used with a
  warning naming the match (`looseEnd`). The geocoder asks for venue,
  address and street first, reads 10 hits and takes the first with every
  word of the text (in its name or the places it sits in; "Rd" finds Road).
- A via looked up by name that lands in, or within 100 m of, an
  OpenStreetMap park of the same name counts as passed anywhere within
  100 m of that park, for past runs and stitched sections alike: its
  looked-up point can sit far from the edge a run follows (`parkReach`,
  `osmIndex.ts`). Live 2026-11-08: "Jubilee Park" took a 14 km route from
  53% to 91% from past runs.
- Measures: crossings (merged within 25 m, once per pass), signals, off-road path share,
  main-road km, green share, park share and waterfront share come from the server's OpenStreetMap index
  (`OSM_EXTRACT_URL`, 25 km around `HOME_START`, refreshed weekly) for every
  candidate, past runs included. Outside it, or without it, they are null,
  generated routes keep the OpenRouteService path share (an out-and-back's
  from its out leg, which its "via" streets name too), and one warning
  says why. An index not refreshed in 14 days adds a warning.
- Terrain: flat, rolling and hilly order the routes that fit first; when
  none offered fits, a run warning names the band asked and the climb per
  km on offer (hill-repeats has its own warning).
- Score: every candidate (past, stitched and generated) gets 0-100 from
  `routeScore.ts`, and the score orders them, best first. Hill repeats put
  routes with a repeat hill first; then routes that fit the asked terrain,
  then routes within 10% of the distance (25% with vias, so a past run
  through them at twice the distance comes after the routes made for it,
  and still fills a place left), come before the score; a tie goes to the closer distance, then to the athlete's own run. At most 3 come back: at most 2 past runs, at
  most `want` generated (1 from the usual start, 3 away from it). Stitched
  routes are capped only by the 3. The spare seed gives the score a choice
  but adds no route.

  | Factor | Max | With `prefer: "waterfront"` | Points |
  | --- | --- | --- | --- |
  | paths | 25 | 15 | share on paths |
  | known_lines | 20 | 15 | half the share on lines 3+ loaded runs follow plus half the share on lines 6+ follow; a saved corridor counts as 6+ |
  | crossings | 15 | 15 | 1 - (crossings + signals) per km / 8 |
  | main_roads | 15 | 10 | 1 - main-road share / 25% |
  | backtracking | 10 | 5 | 1 - retraced km / 2; full for an out-and-back |
  | green | 10 | 5 | green share; with waterfront, park share only |
  | fit | 5 | 5 | 1 - distance miss / 25% of target; halved on a terrain miss |
  | waterfront | 0 | 30 | waterfront share (null without `prefer`) |
  | recency | -10 | -10 | a past run done in the last 7 days |

  A factor the OpenStreetMap index cannot measure is left out and the rest
  scale to 100; recency is never scaled. Known lines: 10 m samples within
  20 m of a point that 3 or more of the loaded runs pass, heading within 30
  degrees either way; frequent lines 6 or more; a saved corridor's line
  counts as both (`lineShares`). Retraced km: `retracedM`
  (`routeGeometry.ts`, `findSpurs`'s rule); a dead-end spur adds a `Note:`
  line. The text adds `, score N (lost: ...)`, naming up to 3 factors that
  lost at least 2 points. Each candidate's structured output adds `score`,
  `score_breakdown` (points per factor, null when unmeasured, and
  `recency`), `known_share` (3+ runs or a corridor), `frequent_share` (6+
  runs or a corridor), `park_share`, `waterfront_share`, `retraced_km` and
  `notes`; each run adds `prefer`. The text gives "N% on waterfront, N% by
  parks" (or "N% by parks or water" from an index built before schema 4)
  and a `Prefer:` line. Every saved corridor is read on every call, for the
  known lines.
- Waterfront (`prefer: "waterfront"`, `waterfrontRoute.ts`): scored as the
  table says for every shape. For a loop with no via, the new routes follow
  the water's edge (coastline, `natural=water`, `waterway=riverbank` from
  the OpenStreetMap index, `shoreIndex`). The edge pieces within half the
  distance (at most 10 km) are joined end to end, simplified at 40 m and
  sampled every 100 m; a sample is runnable when a path along the edge
  (heading within 30 degrees), else a named way, is within 50 m. A window
  is a stretch of one edge line whose estimate (both straight links to the
  start times 1.3, the edge times 1.15) fits the distance, with runnable
  ends; it is valued by its runnable metres, at least 1 km, ties to the
  shorter links, so the loop takes the shortest streets to the water, stays
  on it as long as the distance allows, and takes the shortest streets back.
  A closed edge (a lake) can be run once round. Windows overlapping a
  better one by over half are one place; each seed takes the next place.
  The waypoints are the start, a runnable point every 400 m (wider past 48
  waypoints), the window's last point and the start again; a rescale keeps
  the loop on the same stretch (`windowNear`), and a waypoint ORS cannot
  reach costs that try only. A saved corridor that comes within a quarter of
  the distance of the start is near it: an edge sample within 100 m of it
  takes the corridor's own line as its waypoint, counts half again in the
  window's value, and the route's summary names the corridor when it runs
  80% of it. Seeds no window takes make the usual loops. With no runnable
  edge in reach, or a start outside the index, a run warning says so and
  the usual loops are made. Live check on 2026-12-05 (Sydney BBBike extract,
  routed with an OSRM foot profile in place of ORS): Darlington, 16 km, gave
  a 15.98 km loop by Johnstons Creek, Glebe, Blackwattle Bay, Pyrmont and
  Darling Harbour, 66% on the waterfront, and its 11.3 km on the water had
  1.5 crossings per km.
- Terrain: flat, rolling and hilly are the athlete's own thirds of climb per
  km over their recent runs (8 and 20 m/km under 10 runs). On 2026-11-03
  the live bands were 11.2 and 13.3 m/km. A generated route's climb uses a
  3 m hysteresis. `hill-repeats` finds a 60-200 m stretch at 5-12%
  (`bestRepeatHill`) and marks it.
- Stored: every generated candidate is stored as a suggested route
  (`storeGeneratedCandidates`), so its `route_id` works in `stitch-route`,
  `view-route-map` and `export-route`. Its id comes from its track, so the
  same route is stored once; a suggested route is deleted 3 days after its
  last use. A store that cannot write leaves `route_id` null. A past
  candidate has no `route_id`; its `activity_id` is in the text too.

### Corridors

A corridor is a stored route of kind `corridor` (id prefix `c`), saved by
`manage-corridors` and listed by `list-corridors`. It is never swept, has a
unique name and may be one-way. `suggest-run-route` and
`view-route-suggestions` take its name as a via, `stitch-route` a `corridor`
segment and `amend-route` a `corridor` replacement. `list-corridors` also
finds stretches of 1 km or more that recent runs share, cut where they run
a saved corridor, most runs first, then longest, at most 10; a stretch whose
ends are within 300 m (a closed loop: a past-run candidate already, and a
poor via end to end) is left out. Each is numbered (`n`), names its ends from the OSM index
(`start_place`, `end_place`) and lists the found stretches and corridors it
overlaps by 20% or more (`overlaps_found`, `overlaps_corridors`).
A corridor's `runs` counts the runs that follow 80% or more of it, either way
(`coveringRuns`): a looser rule than the end-to-end one of
`get-corridor-efforts`, whose `partial_runs` counts the runs that meet only the
looser one: they miss an end or leave the line on the way. `view-run-heatmap`
counts by the looser rule too.
Corridor counts and `through` read every run when the track index is on, and
`history` says how far back that goes; found stretches always come from the
recent runs. `list-corridors` with `through` (one or two places) adds the
newest 10 runs that pass them, each with the km range to save. `manage-corridors` `add`
refuses a place no run comes close to, naming how near the closest comes,
and a pair of places given in the wrong order; a saved entry from a run
carries `from_run`. `recut` replaces a corridor's line from a new run range
and keeps its id, name and one-way flag. `delete` reads the corridor first,
so a missing id reports not-found; then a client with form-mode elicitation
is asked to confirm, with the corridor's name, id and length, and a decline
or no answer deletes nothing (`deleted: false` and a warning that says which). The accept is bound to the
corridor's version count, so a re-cut between the two rounds asks again
(#530). The rules live in `corridors.ts`.

`get-corridor-efforts` times the passes that `corridorPasses` finds: the track
comes within 100 m of one end, then of the other, and keeps within 30 m of the
line between (three looks off it in a row, 20 m apart, end the pass). Every lap
and both ways of a there-and-back count, and a corridor that is the same line
both ways counts as its stored direction. Route planning uses the same rule
(`followsCorridor`). `corridorEfforts.ts` interpolates the entry and exit times
between samples and leaves out a stop at either end. Elapsed time is what is
ranked, each direction on its own; a stop inside shows as elapsed above moving
time. Pace is moving time over the run's own recorded distance, as in
`get-split-analysis`, and GAP is `gapBasis`. The temperature is the whole run's,
from its list row. Missing heart rate or elevation gives null.

Two efforts are level when they differ by no more than the time to run 15 m, and
`rank` is 1 plus the efforts that were clearly faster, so level efforts share a
rank and `level_with` counts them. A corridor under 400 m has times and no ranks,
and a pass that starts or stops more than 10 m inside the corridor is listed with
the reason in `unranked` and left out of the best, the latest and the trend
(measured in docs/api-notes.md). `trend` compares the median moving
time of the newer half of the ranked efforts with the older half, from 6 efforts
up, so stops at lights make no trend; an effort with no moving time is left out of it; the elapsed medians are sent too. Each direction lists
its newest 20 efforts; `total` counts them all.

With `id`, only that run's efforts are listed, ranked in the whole history: every
lap that fits the response budget, with `this_run` counting them all. When the
corridors do not all fit either, a warning names those left out. A run
the history does not reach (older than 180 days with the track index off) is read
on its own and ranked against the runs that were read, with a warning.

### Stored routes

`stitch-route`, `amend-route`, `export-route` and `view-route-map` with a
`route_id` work on routes this server stores (`routeStore.ts`, one JSON
file per route under `DATA_DIR`; docs/operations.md). The rules live in
`routeBuilder.ts`, the track math in `routeGeometry.ts`.

- A route is an ordered list of sections (segments). Each keeps its source
  (`activity` with that run's own km, `route`, or `ors` with its purpose:
  a routed section, an out-and-back or a routed gap), its climb and where
  the climb came from (`recorded` altitude, OpenRouteService's
  `elevation_model`, or `none`), its share on paths (null for a recorded
  run), its via points and notes on any estimated value. The route's climb
  is the sum of its sections'. When the server's OpenStreetMap index covers
  the whole track, the route's path share, crossings, signals, main-road km
  and green share come from it, measured as `suggest-run-route` measures a
  candidate, with `path_share_coverage` 1; each section keeps the share it
  was stored with. Otherwise those four are null and the path share is
  OpenRouteService's over the sections where it is known, with
  `path_share_coverage`. Below full coverage the text says the share is
  partial and unknown for sections from past runs.
- A via keeps what was asked for: `label` is the place text (or lat,lng)
  as given, `lat`/`lng` the point it was asked at (a looked-up place's
  geocoded point). Where the route passes it is `snapped_lat`/`snapped_lng`
  (the nearest point of the stored track), `snap_m` how far that is from
  `lat`/`lng`, and `moved_m` how far snap through moved it before routing
  (0 otherwise; the moved point is stored as the via's point, the asked
  one as `requested`). A place lookup adds what matched (`match_name`,
  `match_type`: the Pelias layer, venue, address, street, locality, ...).
  The text shows these for vias, not turnarounds. A match that is not a
  venue or address, and two different place texts resolved within 50 m of
  each other, each give a warning (`viaMatchWarnings`, `routeBuilder.ts`);
  so do consecutive vias within 10 m of each other. A pier or wharf
  resolves to wherever the geocoder puts it, often its centre; pass
  lat,lng for its end.
- A routed section (not an out-and-back, not a past run) that goes back
  the way it came gives a warning with the km range and the vias in it
  (`findSpurs`, `routeGeometry.ts`: a stretch with a later stretch going
  the opposite way within 12 m of it, for at least 25 m, so a return along
  the path beside the way out counts too). With `snap: "through"` on
  `stitch-route` or `amend-route`, a via in such a stretch is moved to
  where the route turns onto it, if that is within 50 m of where it was
  asked for, and the section is routed again; the new track is checked the
  same way, at most twice per section, each pass one routing call. A via
  further than 50 m is kept, with a warning. Vias a pass puts within 10 m
  of each other are merged, with a note. `snap` is part of
  `stitch-route`'s id only when it is `through`.
- `stitch-route` segments and `amend-route` operations refuse a key they
  do not take (`z.strictObject`), so `snap` on a segment is an error, not
  silently dropped. Unknown top-level keys are still dropped and named in
  the reply, as for every tool.
- An out-and-back whose climb is over 8 m per km (the default flat band,
  `DEFAULT_TERRAIN_BANDS`) carries a note, with its climb in metres, that
  another direction may be flatter.
- A section's notes (an estimate, a via snap through moved, kept or merged,
  an out-and-back cut short or climbing) are in that section's `notes` and,
  in the text, on `Note:` lines under it. They are not repeated in
  `warnings`: that has one line naming the sections with notes ("Section 2
  has notes", "3 sections have notes (1, 2, 4)"), next to the warnings for
  the whole route.
- Joining: two adjacent sections whose ends are within 30 m are joined with
  a straight line. A wider gap is routed as a `join` section. A gap
  OpenRouteService cannot route is an error naming both sections, the
  route km and the two ends to about 100 m.
- `stitch-route` segments: `activity` (a past run, `from_km` above
  `to_km` runs it backwards), `route` (a stored route's km range; its
  sections are copied with their own sources), `generated` (start defaults
  to the end of the section before, end to the start of the next; the last
  one goes back to the route's start), `corridor` (a saved corridor by
  name, its own km range; it starts at the end nearer the section before
  unless `reversed` is set, pinned to its latest version) and `out_and_back`
  (toward a place or a compass heading, turned at half its distance).
  `amend-route`'s `replace_section` takes `corridor` the same way, by
  default from the replaced range's start. Past runs and stored
  routes are read first. The id is a hash of the request, with each stored
  route pinned to its latest version, so the same request returns the same
  route (`created: false`) and routes nothing.
- `amend-route` applies its operations in order to one new version. Each
  cuts the route where its change starts and ends and routes only that
  part; the other sections keep their stored segments. `insert_via` routes
  between the nearest anchors (route ends, section ends, via points) but at
  most 1 km either side of the new point. `remove_via` and `move_via` route
  between the anchors either side; on a turnaround they remove or rebuild
  the out-and-back. `trim` removes a range and the join rule reconnects the
  ends. `fit_distance` changes the flexible section (or a km range): an
  out-and-back by its length, a routed section through its via points with
  a stretch point (`stretchWaypoints`, up to 2 seeds of 2 calls). `undo`
  restores the latest version's parent and `restore` any version, each as
  a new version that shares the old one's segments.
- Versions are never rewritten. `base_version` must be the latest, checked
  before any routing, under a per-route lock. A route keeps at most 100
  versions.
- Budget: every routing call is charged to 12 per tool call
  (`ORS_CALL_BUDGET`); place lookups are not. A stitch that needs more is
  an error and stores nothing. An amend that needs more stores nothing and
  returns `applied: false`, a warning and the latest version.
- Results never carry geometry: `export-route` links it as GPX or
  GeoJSON (simplified only as far as the 32,000-character file cap needs,
  saying how far), and `view-route-map` draws it. The link is a
  `resource_link` named like `r7k2m9qx4a-v1.gpx`, with its MIME type
  (`application/gpx+xml` or `application/geo+json`) and size; its
  `route-export://file/<name>?args=` uri holds the call's arguments with
  the version pinned, and `resources/read` rebuilds the file from them
  (`readRouteExport`). A link to a route no longer stored reads as not
  found.
- `export-route` also gives `download_url` (in the text and
  `structuredContent`, with `download_expires_at`): a
  `<PUBLIC_URL>/downloads/<id>/<name>` link that downloads the same file in
  a browser for 1 hour, for a client that cannot read resources. It is
  null when the server has no `PUBLIC_URL`. A restart ends every link
  (docs/operations.md#securing-the-endpoint).
- `view-route-map` with `id`, `from_km` and `to_km` draws part of a past run before it is saved (either km order).
- `view-route-map` with `route_id` draws one line with a colour per
  section, a marker every km and the via points; `compare_to_version` draws
  another version under it with the changed part marked (`trackDiff`:
  sampled every 10 m from both ends, a place matching within 8 m).
  `waypoints` may be stretches (`end_km`). With `waypoints_version` their
  km are carried onto the shown version (`mapDistance`): unchanged before
  the change, shifted after it, and inside it moved to the nearest point of
  the new part, with a warning when none is within 30 m. Sections with a
  note are listed as warnings with their km.

`list-activities` defaults to the last 28 days (today back to 27 days
earlier) in the server's time zone, sorted newest first. Filter
with `type` (`runs` for Run, TrailRun and VirtualRun, or a comma-separated
list such as `Run, Hike`; for the most recent run, pass `id: "latest"` to
the per-activity tool instead) or
`nameContains` (case-insensitive substring), and cap the page with `limit`
(1-200, default 30). `search` (text in the name or description, or `#tag`) reaches all
history through `search-full`, beyond the 366-day window, with `type`,
`oldest` and `newest` as post-filters and `nameContains` ignored.
`textContains` (1 to 100 characters, trimmed) matches the name or the
`description` inside the date window, case-insensitive, with any run of
spaces or line breaks counted as one space; search-full matches
descriptions too, so with `search` it is ignored and the text says to put the
text in `search`. With either, an entry that matched in its description (not
its name) carries
`description_excerpt`, up to 60 characters each side of the first match
with `...` on a cut side (`textExcerpt`), and the text prints it on an
indented `description:` line; the paging hint keeps `textContains`. The
description comes from the same `GET /athlete/0/activities` rows, so it
costs no extra request. Every
entry carries `tags`, `race` and `calories` (kcal, null when intervals.icu
has none; `get-activity` carries it too, and both texts print "576 kcal").
It also carries `achievement_types`: the
intervals.icu achievement types the activity set (`achievements.ts`), empty
when none; the text names them after the load, a threshold type with the
activity type ("Swim LTHR up"), because a threshold belongs to one sport.
`interval_summary` is intervals.icu's interval groups as it gives them
(`"10x 4m57s 175bpm"`), empty when it has none; the text prints after the
calories only the groups whose leading count is 2 or more
(`reps: 10x 4m0s 172bpm`, several joined by `; `), skipping any whose count
does not parse (`repeatedIntervals`), and only for a rep session.
intervals.icu groups 1 km and 1 mile auto-laps in the same way, so a steady
run can carry `"42x 5m26s 167bpm"` in the field; `isRepSession`
(`repSession.ts`, below) keeps those out of the text (#581). Swim and OpenWaterSwim
entries carry `pace_min_per_100m`, and every other sport that is not a run
and has a distance carries `speed_kmh`. Both come from `sportSpeed`
(`utils/running.ts`), from distance over moving time. A page that
would overrun the response size budget (a year of daily activities at limit
200) comes back shorter, with `truncated: true`; whenever the list is
truncated, the text names the `oldest`/`newest` call that fetches the older
matches. A truncated search names the call with `search` and `newest` (and
`oldest` when one was given). A search returns at most 200 matches; when it
hits that cap the text says to narrow the query or to use `textContains` with
`allHistory`. For a `#tag` search it says only to narrow the query, because
`textContains` does not read tags.

`minDistanceKm`, `maxDistanceKm`, `race`, `gearId` and `indoor` (`isIndoor`)
filter a window, `allHistory` and `search` alike. The distance bounds test the
listed `distance_km` (2 decimals), and an activity with no distance never
passes one. `race` reads the mark in intervals.icu, so an unmarked race is not
found. `allHistory: true` (not with `oldest`, nor with a `newest` after today)
reads back from `newest` in 366-day windows, with one progress message each,
and stops after two in a row with no activity, or after 20: the rule of
`search-wellness-comments` (`readHistoryWindows`, `utils/historyWindows.ts`).
`oldest` is then the first day read, and `history_note` says why the read
stopped there, the earliest activity found and the `newest` for the next call:
activity from before a gap of two windows is not seen, so the note never says
that all history was read. `search` reaches all
history already, so `allHistory` changes nothing there. `sort: "longest"`
orders every match by distance, ties newest first; `sort` in the output names
the order. `matched` counts every match, also when the page is cut. The
next-page hint repeats every filter. In the longest-first order a date cannot
page the list, so the hint names none: it says to raise `limit` (unless the
response size cut the page) or to narrow the filters. When nothing matches,
the text lists the filters applied. A Strava stub that lacks the field a filter
needs is not listed; `strava_unchecked` and a line in the text count these. There is no sort by pace:
`get-best-efforts` answers "fastest".

An activity
synced into intervals.icu from Strava (`source: "STRAVA"`) is a stub: the
intervals.icu API has no further detail for it, so the response flags it with
`is_strava_stub` and the text response adds a trailing note. That detection
is unverified against a real Strava-sourced activity; see docs/api-notes.md's
Strava stub spike note.

**Indoor activities (#517).** `get-activity` and `get-running-summary` have
`indoor: true` for an activity with intervals.icu's `trainer` flag (a
treadmill run, a trainer ride), and the text adds one line that says so. An
indoor activity has no elevation source and no grade-adjusted pace
(`total_elevation_gain` and `gap` are null, and it has no altitude or
`ga_velocity` stream), so `get-split-analysis` gives clock-only splits and
`get-hill-analysis` refuses and says that the run is indoors. Its `weather`
is null in every tool: the humidity a watch app writes in the file and
intervals.icu's weather service give the conditions outdoors
(`buildActivityWeather`). `get-interval-analysis` calls a short stop a
"short stop", not a traffic light; the `kind` stays `traffic_light`, which
is a published value. The route tools make no stream read for an indoor
run. `isIndoor` (`utils/running.ts`) is the one test.

**Ignore marks (#510).** The athlete can mark an activity's heart rate,
pace or time, or a part of it, as data to ignore in intervals.icu. A live
check showed that intervals.icu keeps the data in the activity's own
numbers, zones, load, intervals and streams; only the activity's HR curve
and pace curve leave an ignored part out (docs/api-notes.md). So
`get-split-analysis`, `get-hill-analysis`, `get-aerobic-analysis`,
`get-interval-analysis` and `compare-activities` keep the data too, and add
a line to `warnings` that says what the athlete marked (`ignoreWarnings` in
`activityIgnore.ts`). `get-best-efforts` leaves an ignored pace part out,
as the pace curve does.

`get-activity` takes the `id` from `list-activities` and returns core
metrics, training load, HR zone time-in-zone, running dynamics (Run,
TrailRun, VirtualRun, Walk, Hike, with device support), the WORK/RECOVERY
interval breakdown (`includeIntervals`, default true; the text lists 20 and
points at `get-activity-laps` `fromLap` 21 for the rest; a list over the
response budget keeps the first intervals that fit, and `interval_count`
stays the full count), gear id and name, the race mark (`race`), all its
`tags` and the description, all with units. `moving_time_source` is `intervals.icu`:
the paces use the activity's own `moving_time`, which can differ from the
stream tools' moving time and from a lap's (docs/api-notes.md, "Moving
time"); each interval carries `moving_time_source: "lap"`, and the text
prints the moving time as "1:01:40 moving (intervals.icu)" and heads the
intervals with a note that lap moving times are intervals.icu's own (a swim's
are not: see `moving_time_basis` below).
`weather` (`buildActivityWeather`, `activityWeather.ts`) has the
temperature: intervals.icu's weather service when it has one, else the
file's own average (`temperature_source: "file"`, a watch sensor or the
weather an exporter wrote), and intervals.icu's modelled wind (km/h, where it
blows from, headwind and tailwind share) and rain (mm/h in the wettest hour),
null when it has none. get-activity reads no file, so its
`humidity_pct` and `dew_point_c` are null; get-running-summary and
compare-activities read them. The text prints a `Weather:` line after the
HR recovery. The gear name comes from the athlete's
gear list, read through the 10-minute cache (list-gear's source), because
the activity sends only the gear id. When the id is not in the cached list
(gear added since it was cached), it reads the list once more past the
cache. A failed gear read leaves `gear_name` null and never fails the call;
an activity with no gear sends no gear read. `achievements` lists the bests
and threshold rises intervals.icu marked (`type`, its own `message`,
`value`, effort `duration_s`, `distance_m`, `watts` and `pace_mps`, all as
sent); only `LTHR_UP` is verified live. An LTHR_UP's `value` is the LTHR
intervals.icu estimated from the effort, not proof that the sport settings
changed, and the text names the activity type ("Swim LTHR up: N bpm
estimated (1h at N bpm)"), because a swim's LTHR is not the run's. The
description sends PB questions to `get-best-efforts`: no pace best has been
seen in `achievements` live. `hr_recovery` is intervals.icu's heart-rate
recovery over a window it picks (60 s on every activity checked; it can
start before an effort ends): `drop_bpm`, `start_bpm`, `end_bpm`,
`window_s`, `start_time_s`, or null. The text prints the achievements after
the metrics line and the HR recovery after the load line. Pool swims also
report `lengths` and `pool_length_m`. Swims, pool and open water, report
`swolf` (intervals.icu's own `SWOLF`: seconds plus strokes per 25 m,
whatever the pool length) and `distance_per_stroke_m` (distance over
intervals.icu's stroke count, `average_cadence × moving_time / 60`), from
`swimStrokeMetrics` (`utils/running.ts`). Every other sport gets null for
both: intervals.icu sets `SWOLF` on runs too, where it means nothing
(docs/api-notes.md, Swims). HR zone boundaries come from
the activity's own recorded `icu_hr_zones` when present (any activity
type), the same source `get-activity-zones` reads; otherwise they fall back
to the athlete's Run sport settings group (`types` Run, VirtualRun,
TrailRun) when that group covers the activity's type. `hr_zones` is an
empty array when neither source is usable, rather than failing the call.
`resolveHrZones` (`activityZones.ts`) holds this rule, shared with
`get-running-summary`.
`pace_min_per_km` and `gap_min_per_km` (grade-adjusted pace, derived
from the activity's `gap` field, which intervals.icu reports in m/s, the
same unit as `average_speed`) are set for Run/TrailRun/VirtualRun only: a
Walk or Hike gets a cadence but no pace. Swims get `pace_min_per_100m` and
every other non-run sport with a distance gets `speed_kmh` (Walk and Hike
included), at activity and interval level, from `sportSpeed`. The MCP Apps
use the same rule, so a walk or a hike is km/h in the charts too. Ground
contact time, vertical oscillation and step length show only for Run,
TrailRun, VirtualRun, Walk and Hike, on intervals too: on a swim,
intervals.icu's step length is about half a stroke, not a step
(docs/api-notes.md). A swim's intervals are timed from its streams
(`swimIntervals.ts`, #683): `moving_time_s` and `pace_min_per_100m` leave out
the rests and turns, as the activity's own do, and `moving_time_basis` is
`streams`. A RECOVERY interval keeps its full time. intervals.icu's own
interval time includes the rests, so one long pause in a WORK interval made
that set look slow. The tool keeps intervals.icu's time (`lap`), and the text
says that it includes the rests, when the stream read fails, when there is no
speed stream, or when the streams' moving time for the whole swim is more than
2% from the activity's (an open-water swim with a poor track). This costs one
stream read, on swims with intervals only. `moving_time_source` stays `lap`,
because a host can hold the older output schema. The text response truncates
`description` to 200 characters with a "..." marker;
`structuredContent.description` is always the full text. The text prints
`feel` with its scale, for example "feel 2 (1 strongest to 5 weakest)": on
intervals.icu 1 is the strongest feeling, so a bare 1 is easy to read as the
worst. It prints step length but not `stride_m`, which is the same per-step
distance (see `get-running-dynamics` below).

`get-activity-streams` returns selected streams (`types`, default time,
distance, heartrate, cadence, velocity_smooth, altitude; also available:
latlng, watts, fixed_altitude, stance_time, vertical_oscillation,
vertical_ratio, step_length) as index-aligned arrays with units. Large activities are
downsampled to `maxPoints` (10-2000, default 120): each bucket reports the
mean of its non-null samples, except time, distance, and latlng, which take
the bucket's last sample. A heart-rate dropout, which intervals.icu sends as
0 bpm, comes from `loadIntervalsStreams` as `null`, so a bucket never
averages it with real samples, and a bucket of only dropout samples is
`null`. `time` is always fetched to size the buckets, but
only returned when requested. cadence is doubled to steps/min (unit `spm`)
for Run/TrailRun/VirtualRun/Walk/Hike; other sport types keep the raw rate,
reported in `strokes/min` for a swim and `rpm` otherwise (`cadenceLabel`). A requested type the activity's streams don't include
comes back in `missing` rather than failing the call; an activity with no
streams at all fails with a clear message naming the id. The text response
repeats the returned columns as a CSV block (header row of `type_unit`
column names, one row per point; `latlng` as two columns, `lat` and `lng`)
after the summary lines, since some hosts pass only that text to the model
and drop `structuredContent`. The response is held to the size budget (see
docs/architecture.md): a high `maxPoints` with many types returns fewer
points than asked, `returned_points` says how many, and the text says it was
reduced. A 4 h run at `maxPoints` 2000 returns about 600 points with the
default types and 250 with all of them.

`list-gear` returns each gear item's distance (km, including any starting
distance entered in the UI when it was added, not just distance logged
through activities), activity count, purchase date (`purchased`, YYYY-MM-DD
from either API format), `notes`, retirement status, usage reminders, and
`auto_assign`, the rules that make intervals.icu put the gear on a new
activity (the fixture's one rule is `type` `Run`). Each reminder carries its
`id` (for `update-gear`'s `resetReminderId`), `distance_km`,
`distance_used_km`, `percent_used` and `last_reset`. The text puts each
reminder and any notes on their own indented lines. Retired gear is excluded
by default (`includeRetired`, default false). An account with no gear returns `count: 0` and a message pointing to
the intervals.icu Gear page.

`usageDays` (1 to 366, today included) adds `usage` (#630, `gearUsage.ts`) from
one activity listing; without it the tool reads no activities. A gear id that the
cached list does not have makes one fresh read of the list. Per item:
`last_worn` (null reads "not worn in this window"), `distance_km` over every
activity with that gear (walks wear shoes too), `runs`, `share_pct` of the km on
gear of the same `type` (null for an id missing from the list), `longest_run_km`, `rep_sessions` (`isRepSession`, so
auto-laps do not count) and `km_per_week`. The rate runs from the purchase date
when that is inside the window, and is null under 3 activities or 14 days. Each
distance reminder has `km_left` (below 0 when past) and an `estimated_date` at
that rate, null when it is more than 365 days away. Active items are always
listed; a retired item, or an id missing from the gear list, only when it was
worn, whatever `includeRetired` is. `runs_without_gear` has the count and
the newest 10 ids. `notes` says when an auto-assigned pair has every run (3 or
more), its rule can match a run, and another active pair of that type has none, as something to check, and
how to correct a run. Strava stubs are counted apart. `usage` is not in
`GearEntrySchema`, which `update-gear` returns.

`get-wellness` returns daily wellness: HRV (both `hrv_rmssd_ms` and
`hrv_sdnn_ms`), resting HR, sleep, weight, `vo2max` and `steps` (as synced
from the device; the text leaves out any that are null), training load (`ctl`, `atl`,
`ramp_rate`, and `tsb` = ctl minus atl from the unrounded values, each
rounded to 0.1, through the same `ctlAtlTsb` as `get-fitness-trend`), and the subjective/device fields (readiness, soreness,
fatigue, stress, mood, motivation, `injury`, `sleep_quality`, `spo2` (%),
`respiration` (breaths/min), comments). The 1 to 4 scores carry the web
app's label in the text (`soreness 3 (High)`); on every scale 1 is the best
state (docs/api-notes.md); `units` names all of these, including `spo2` and
`respiration`. A daily range prints one line per day with the same scores and
the comments, cut to 80 characters (#311). A range over the response budget
(a long range, sooner with long comments) keeps the newest days that fit; `count`
stays the full count, the averages (HRV, resting HR, sleep, VO2max and
steps, each over the days that have it) cover every day, and the text names the
`get-wellness` call for the rest. Takes either a single `date` or an `oldest`/`newest` range
(max 366 calendar days inclusive); supplying `date` together with a range is
a validation error. With nothing supplied it defaults to today in the
server's time zone. A one-day read of today with no HRV, resting HR or sleep
hours has not synced (`isWellnessSynced`; a sleep score, readiness, a logged
score or a comment does not count, #590): the text says so first, and `last_synced_day` holds the latest of the 7
days before that has any of the three, or null, from the same request. A past
date with no record is "No wellness data", as before. A `date` or `newest` after today is refused before any
request: intervals.icu's rows past today hold its projection from planned
workouts, and the error points at `get-fitness-trend` `projectDays`. The HRV measure depends on the athlete's
device (docs/api-notes.md). The text prints each HRV value that is present
with its label ("HRV rMSSD", "HRV SDNN", never bare "HRV"). A range's
averages keep the two measures apart. `hrv_note` comes from the data and
never names a device. Daily HRV and sleep have 1 decimal; averages use the recorded
values. When SDNN is the only measure, it says that the
values are SDNN, not rMSSD, so rMSSD norms do not apply. Otherwise it names
the measures present, or says that the days have no HRV.

Daily rows come with `baseline` (#591, `wellnessBaseline.ts`): for each of
`hrv_rmssd_ms`, `hrv_sdnn_ms`, `resting_hr` and `sleep_hours`, the average of
the 7 days to `newest`, the average and usual range (1 sample SD either side)
of the 60 days before those 7, the days with a value in each window, and a
`status` of `below`, `within` or `above` for the 7-day average. It compares the
unrounded values, and the text says "just above" or "just below" when the
rounded average equals the edge. An average needs 4 of the 7 days or 30 of the 60; with
fewer it is null, so is the status, and the text says which side is short. The
rule and its back-test are in docs/api-notes.md ("Wellness usual range"); it is
the athlete's own spread, not a validated threshold. One request covers the
rows, the baseline and `last_synced_day`: it starts at least 66 days before
`newest`, with `fields=` set to the keys the rows use. A past date or range with
no record has no `baseline`, and neither do weekly rows.

Food and fluid (#631): `energy_eaten_kcal`, `carbohydrates_g`, `protein_g` and
`fluid_l` are the day's totals from a food app, with `carbohydrates_g_per_kg` only
when the same day has a weight. Each key is absent when nothing synced, never
null or 0, so a range without them keeps as many days as before. A
daily range has `intake_averages`, and each weekly row `intake`: the mean over the
logged days with their count (`{ avg, days }` per field). Both leave today out,
because its total can still grow. `intake_note` says that a low total can be an
incomplete log. `update-wellness` returns the keys in its re-read day and never
writes them: the food app owns them.

A range of 90 days or fewer returns daily rows; 90 days with steps and
VO2max synced measure about 43,600 characters, so the budget keeps the newest
75 or so (with the baseline and the cut note), or 55 to 60 when most days also
have food and fluid totals. A longer one returns weekly means
instead: `granularity: "weekly"`, `days: []`, and `weeks` newest first, each
with `week_start` (Monday, via `startOfWeekMonday`; the first and last week
may be partial), `days` (days with a record), and the 1 dp means of
`hrv_rmssd_ms`, `hrv_sdnn_ms` (kept apart), `resting_hr`, `sleep_hours`,
`weight_kg`, `vo2max`, `steps` (per day with a count), `readiness` and the
1 to 4 scores. A field with no value that
week is null. Weeks leave out CTL/ATL/TSB, `ramp_rate`, `sleep_score`, SpO2,
respiration and comments; `get-fitness-trend` has the load series. `count` stays the number of daily records. A 366-day range
measures about 20,400 characters with no food or fluid. With every field set
it is just over the budget, so it keeps the newest weeks that fit and the text
names the call for the rest (responseSize.test.ts).

`search-wellness-comments` finds the days whose wellness comments contain
`query` (1 to 100 characters, trimmed). The match is a case-insensitive
substring, and a run of spaces or line breaks in the query or the comment
counts as one space, so `"sore knee"` finds `"Sore\n knee"` and `"knee"`
finds `"kneecap"`. Each match has the `date`, the full `comments` (never cut
to 80 characters, as get-wellness's range lines are) and the seven 1 to 4
scores under get-wellness's names (`soreness`, `fatigue`, `stress`, `mood`,
`motivation`, `injury`, `sleep_quality`; null when not logged); the text
prints the logged ones with the web app's label (`injury 2 (Niggle)`, through
get-wellness's `formatScore`). The range defaults to the 366 days ending
today; `oldest`/`newest` can span up to 20 × 366 days. A `newest` after today
is refused. `allHistory: true` (not with `oldest`) reads back from `newest`
and stops after two 366-day windows in a row with no wellness record, or after
20 windows (`readHistoryWindows`, shared with `list-activities`); `search_note` says which (`earliest_record` is the oldest record
read) and names the `newest` for the next call, as `history_note` does. Every read is
`GET /athlete/0/wellness` for one window of at most 366 days, with
`fields=id,ctl,comments` and the score fields, so a year is a small payload;
`ctl` is there because `fields` drops null values and every record has it, so
a day with no comment still counts toward `days_read`. Matches are newest
first. `match_count` is every match in the range; `limit` (default 50, max
200) and then the response budget cut the list, `count` is the number
returned, `truncated` is true when any were cut, and the text names the call
(the same `query` and `oldest` or `allHistory`, with `newest` the day before
the oldest match shown) for the older matches. With no match, the text says
how many days with comments it read.

`episodes: true` (#632, `niggleEpisodes.ts`) groups the mentions of a niggle. It
makes the same wellness read, plus an activity listing from 42 days before the
range. A mention is a matching comment, or a run whose description matches;
activity names do not count, because a session name can hold the word. A run
mention takes the scores of its day. 14 days
in a row with no mention end an episode (`gap_days`). The newest 5 come back,
with `episodes_left_out`. Each has its first and last mention, `days_mentioned`,
`worst_injury`, and `before`: run km, run days, longest run, climb, rep
sessions (`isRepSession`), strength sessions (`WeightTraining`) and
`gear_first_used` for the 14 days before the first mention.
`earlier_average` has the same figures as an average 14 days of the 4 weeks before
those. There is no ratio and no threshold: the volume-spike rule stays in
`computeWeekWarnings`. `may_start_earlier` marks an episode that starts within 14
days of the first day searched. `since_last_mention` gives the days and run km
to `newest`. `matches` is then empty and `limit` is not used: `mentions` holds the
texts, newest first, each cut to about 600 characters around the match. The
response budget cuts the mentions per episode, but keeps the first and the
newest. The text says how many logged days it rests on, that a gap is not
healing, that nothing here is a cause, and, with one episode, that there is no
pattern.

`get-activity-laps` takes the `id` from `list-activities` and returns laps
(each with `moving_time_source: "lap"`: intervals.icu's own moving time for
the lap, which the second header line says can differ from the activity's;
`moving_time_basis: "streams"` marks the exception, a swim)
derived from the activity's intervals (`icu_intervals`, fetched via
`getActivity`, which always sends `?intervals=true`): intervals.icu has no separate lap
list, and `icu_intervals` usually mirrors the device's own laps (typically
one WORK interval per lap, sometimes with a short RECOVERY inserted between
them), for any sport. Runs report `pace_min_per_km` and grade-adjusted
`gap_min_per_km` (`gap_source: "intervals.icu"`, from the lap's own `gap`
field, the number the hill and split analysis follow when the activity has
intervals.icu's GAP stream, #508); swims
report `pace_min_per_100m` and other distance sports `speed_kmh`, both from
`sportSpeed` (distance over moving time), so they match `get-activity`'s
intervals. A swim lap's time and pace come from the streams, without rests and
turns, exactly as in `get-activity` (`moving_time_basis`, #683);
`elapsed_time_s` is always the full time. Cadence is spm
(doubled from strides) for Run/TrailRun/VirtualRun/Walk/Hike, strokes per
minute for swims, rpm otherwise, with the unit named in
`units.cadence_label` (`spm`, `strokes/min` or `rpm`). `units.cadence` stays
`spm` or `rpm` (so `rpm` on a swim) for hosts holding the older output
schema; `get-hill-analysis`, `get-split-analysis` and
`get-interval-analysis` carry the same pair. `cadenceLabel` (`packages/data`,
which the MCP Apps use too) and `cadenceUnit` (`intervalLaps.ts`) are their
one home (#173). The response also carries
`device_lap_count` (`icu_lap_count`) and `intervals_edited`
(`icu_intervals_edited`); the text flags it when intervals were edited or
the interval count differs from the device's lap count. An activity with no
intervals returns a valid payload with `lap_count: 0`. `fromLap` (default 1)
lists laps from that `lap_index` on; `lap_count` stays the full count, and a
value past the last lap is an error. A list over the response budget keeps
the laps that fit and names the `fromLap` for the rest, so a 160-lap ultra
takes two or three calls (#312).

`get-running-summary` takes the `id` from `list-activities` and is a thin
wrapper over `get-activity`'s mapper: every field `get-activity` returns
(gear name, achievements and HR recovery included; the text prints the last
two after the metrics and load lines), plus a `cadence_assessment` (the average and no grade, because cadence rises
with pace: `assessCadence`), an `hr_zone_summary`
(time and percent per zone), a `dynamics_assessment` (vertical oscillation
and ground contact time against the 100 mm / 200-260 ms targets, only when
`running_dynamics` is present), and `laps` (from the same interval mapper as
`get-activity-laps`). No power fields. `hr_zone_summary` prefers the
activity's own recorded `icu_hr_zones` as zone bounds, falling back to the
Run sport settings group only when its `types` names this activity's type;
it is `null` (with `hr_zone_note` explaining why) when no bounds match the
recorded zone time count. Only Run, TrailRun, and VirtualRun are accepted;
any other type is rejected with a message naming the type and pointing to
`get-activity`. The text response caps the lap list at 20 lines and names
`get-activity-laps` for the rest; `structuredContent.laps` always has the
full list.

When intervals.icu has no `decoupling` or no `icu_efficiency_factor`, the
summary computes both from the streams on the grade-adjusted basis, through
`streamAerobicAnalysis` (`getAerobicAnalysis.ts`), the stream path
get-aerobic-analysis uses, with its warm-up and cool-down exclusions. It fills only the
missing ones. `decoupling_source` and `efficiency_factor_source` say
`intervals.icu` or `computed`, `aerobic_basis` is `gap` (or `pace` with no
elevation data), and `aerobic_note` says why a missing value was not
computed (no streams, no heart rate) or carries the analysis' warnings. On a rep
session (`lapsShowRepSession`: clean reps in the run's laps that take at least
10% of the time, and on laps of one length hold on grade-adjusted speed too, so
strides or downhill kilometres do not count) the decoupling
number stays, but it gets no band word and `aerobic_note` says why: the pace
changes by design, so a longer cool-down alone moves the number
(`UNSTEADY_DECOUPLING`, which get-aerobic-analysis gives as a warning,
#582). A run with one sustained hard effort, such as a time trial after a
warm-up and strides, gets the same treatment with its own note
(`lapsShowHardEffort`, #662; `unsteadyRunKind` chooses the note, and strides
beside one long rep do not make a rep session): the laps carry both
WORK and RECOVERY labels, and one lap after the warm-up takes at least 10% of
the lap time and is at least 1.15 times as fast as the easy running, on
grade-adjusted speed too. The easy running is the other laps longer than 3
minutes and faster than a walk. The jogs between strides are not in it, because
against them the main lap of an easy run looks hard. The
load line prints only intervals.icu's values; computed ones get their own
`Aerobic (computed from the streams, grade-adjusted; intervals.icu has
none):` line. Only a genuine no-streams result degrades; a rate limit on the
stream read fails the call, as the stream loader requires. The stream read
is the same superset URL as every stream tool's, so a split or hill analysis
after the summary is a cache hit.

The summary also reads the original FIT file (`GET /activity/{id}/file`,
cached 10 minutes, only for a FIT upload) for the humidity the activity
record leaves out (`loadActivityWeather`, `activityWeather.ts`;
`fitWeather.ts` reads HealthFit's session humidity field and Garmin's
weather reports). When the file has a humidity, its own temperature goes
with it, and `dew_point_c` is computed from the two (Magnus formula). A
failed file read is logged and leaves the humidity out; it never fails the
call. `hr_recovery` stays intervals.icu's only: a watch's "cardio recovery"
is measured after the workout ends, past the streams.

`planned` says what the run was meant to be (#587): the paired planned workout's
name, distance, time, load, step lines and, when a main step has no target, its
description, through the mapper of `get-planned-workouts` (`planOfActivity`).
`loadPairedWorkout` (`tools/_pairedWorkout.ts`), shared with
get-interval-analysis, reads it beside the gear and weather. An unpaired run
sends no read and says that it is not linked to a planned workout; a failed read
gives `unavailable` with the cause, and the summary still comes back.
`load_vs_planned_pct` is intervals.icu's `compliance`, a load ratio, and is null
when the run or the workout has no load.

`get-running-dynamics` takes the `id` from `list-activities` plus an
optional `includeIntervals` (default `true`) and returns one activity's
running dynamics: activity averages (`stance_time_ms`,
`vertical_oscillation_mm`, `vertical_ratio_pct`, `step_length_mm`,
`stride_m`, `cadence_spm`), `assessments` for vertical oscillation and
ground contact time against the shared 100 mm / 200-260 ms targets
(`status`: `within`/`high`/`low`, plus a human `message` and `target`
string), and `intervals`, one row per WORK interval (`lap_index`, `label`,
`distance_km`, `pace_min_per_km`, and the same dynamics with statuses).
Vertical ratio is reported as a value only, no status. A vertical
oscillation of exactly 100 mm is `high`, "at or above the 100 mm target".
`stride_m` is intervals.icu's distance per step, from pace and cadence, not
a two-step stride; it measures the same thing as `step_length_mm`
(docs/api-notes.md). So the text prints step length only, and
`structuredContent` keeps both. Unlike
`get-running-summary`, a non-step-cadence activity type or one whose device
recorded no dynamics is not an error: `has_dynamics: false` with an
explanatory `message` and empty `intervals`. `fromLap` (default 1) starts
the WORK rows at that `lap_index`; a value past the last lap is an error.
The text lists the same rows as `structuredContent.intervals`. A very long
list keeps the first rows that fit the response budget (#312):
`interval_count` stays the full WORK count, and the text names the
`get-running-dynamics` `fromLap` that lists the rest. One
`getActivity` call; no streams.

`get-activity-zones` and the `view-activity-zones`/`get-activity-zones-data`
MCP App share one mapper (`mapIntervalsZones`): heart rate from the
activity's own `icu_hr_zones` (upper bounds, zone 1's lower bound is always
0) and `icu_hr_zone_times`, then pace from its own `pace_zones` (percent of its
`threshold_pace`, 999 the open top). A pace set's bucket `min`/`max` are speeds
in m/s (`units.pace`), `min` the slow limit and `max` the fast limit, null for
the open top zone; the text prints them as pace ranges
(`paceZoneRangeText` in `packages/data`, through `speedDisplay`). Its seconds
come from `gap_zone_times` when the activity's `use_gap_zone_times` is set (and
it recorded them), else `pace_zone_times`; `basis` (`gap` or `pace`) and the
set's heading say which. The activity carries the Run setting's copy
(`use_gap_zone_times`), so there is no extra sport-settings request and the
basis matches the zone bounds it was processed with. A run without a heart rate
sensor still has its pace set. Power zones are dropped for now
(docs/api-notes.md). Unlike get-activity's `hr_zones`, there is no
sport-settings fallback here. Heart
rate is omitted, with a warning in the text, when the activity recorded
bounds and zone times with different zone counts; a pace set with mismatched
counts is omitted without a warning. The app payload carries
the same warning as `hrZoneWarning`, and the app's empty state shows it. An
activity with no zone data returns a valid empty payload, not an error.

`get-planned-workouts` answers "what am I running today?" and "how is this
week going against the plan?" in one call. It reads the `WORKOUT` events of the
calendar and the activities of the same dates, and `planAgainstDone`
(`plannedWorkouts.ts`) joins them. The default window is the Monday of this
week to 6 days after today, and a window is at most 42 days. The pairing is
intervals.icu's own (`paired_activity_id`, or the activity's `paired_event_id`
when the event has none): nothing is matched by date or by distance. So a past
workout with no paired activity is `not_done`, never "missed".
`other_activities` lists every run that completed no listed workout, and an
activity of another sport when a workout of that type is open.
`linked_event_id` is set on one that is linked to an event not listed (outside
the dates, or not a `WORKOUT`), or listed with another activity. `done.date` is
the day the activity was recorded, which can differ from the planned day.
`done` is null, with `activity_id` set, when the paired
activity is outside the dates.

`steps` has one line per step, from `workoutSteps.ts`; a repeat, nested or not,
is one line with its count. More than 20 lines are counted, not listed.
`target_source` is judged on the main steps, not the warm-up, cool-down or
recoveries: `steps` (all have a target), `some_steps`, `text` (none has one, so
it can only be in the step text or the description) or `none`. The tool never
turns text into a number. The description is cut at 400 characters, or 1,200
when a main step has no target.
`load_vs_planned_pct` is intervals.icu's `compliance`, a load ratio, and is
null when the activity has no training load. A workout whose name and stored
distance disagree carries a warning (`nameDistanceMismatchM`, the rule that
`suggest-run-route` uses).

`weeks` covers Run, TrailRun and VirtualRun only, planned and done.
`whole_week` is false for a week the window cuts. `runs_without_load`,
`planned_runs_without_distance` and `planned_runs_without_load` count what the
totals count as 0. A week that has not started has null done fields. When the window reaches today, the calendar
is read `PLAN_GAP_DAYS` (14) days further, and `last_planned_date` names the
last workout found up to `checked_to`. The calendar can hold fewer days than
the app that writes the plan, and the text says so. A failed activities read
does not fail the call: the plan and its statuses return, what was run is null,
and a warning says why. A reply over the size limit is cut from the latest day
back, and names the call for the rest. Races and notes on the calendar are not
read.

`get-run-conditions` answers "when should I run tomorrow to beat the heat?". It
reads the forecast (`GET /athlete/{id}/weather-forecast`), and the planned runs
only when `durationMin` is absent: the length is then the `moving_time` of the
first outdoor planned run from `date` on, over 14 days, with no paired activity.
`planned_run` names it, and a warning says so when it is on a later day. The
window math is in `runConditions.ts` and the reads in `loadRunConditions.ts`.

- The forecast has one row per 3 hours, so a window is a range of starts that
  the same rows cover, not an exact minute. A run is judged on every row from the
  last one at or before its start to the first one at or after its end, and each
  value is the worst of those rows. `feels_like_start_from_c` to
  `feels_like_end_to_c` are read on the line between the two nearest rows, at the
  four clock times of the window.
- Starts that the rows do not cover, at the end or in a gap, are left out, and a
  warning names them.
- `ranking` states the order: dry times first (under 0.5 mm of rain or snow in
  every step), then wet times by the band of their wettest step (under 2.5 mm,
  under 7.5 mm, more), then the feels-like temperature whose worst step is closest
  to 10 °C. Times less than 1 °C further from it than the closest one left count as
  equal, because that is within the forecast's error: then the lowest gust in whole
  km/h, then more daylight, then the closest feels-like, then the earliest. Being
  equal in this way does not chain, so times are picked one by one, not sorted.
  A warning says when no time is dry. The 10 °C is a rule of thumb: on a warm day
  it picks the coolest time, on a cold day the mildest. The text gives the cold
  end of feels-like too when it is under 10 °C. Feels-like leaves out the wind
  (docs/api-notes.md), so wind and gusts are always shown.
- Starts are from 05:00 to 21:00 unless `earliestStart` and `latestStart` say
  otherwise, and never before now today. A run that starts before the first row
  is judged from that row, with a warning.
- A value missing from one row is null for the window, never the worst of the
  others.
- The forecast is for one location, a fixed intervals.icu setting. `location` is
  its label. The longer place string is dropped at the parse and the
  coordinates are rounded there, and no result or log has them. With several locations the first with rows is used,
  and a warning names the others.
- No answer is a `status` and a `message`, not an error: `daily_only` (past the
  3-hour steps; `day` has the whole-day row, with less detail), `beyond_forecast`,
  `no_duration` (no planned run to do, or it has no time), `no_time_left` (today's
  start times have passed), `no_location`, `location_disabled` and `no_forecast`
  (none now, or no 3-hour steps for the run and no whole-day row).
  The weather settings are read only to tell the last three apart.
- `heat_note` is set at a feels-like of 25 °C or a dew point of 18 °C, both rules
  of thumb. It says to run by effort and gives no pace: heat did not show clearly
  enough in the runs that were checked to put a number on it (#596).
- `recent_run` is the newest outdoor run of the last 42 days within 20% of the
  length, with its weather from `loadActivityWeather` (one FIT file read) and
  `weatherDifference` against the mean of the best window's rows. A failed read
  gives null and a warning.

- With `AIR_QUALITY` on (docs/operations.md#air-quality), each window also has the
  highest hourly PM2.5, ozone and UV index over its runs, from Open-Meteo
  (`loadRunAirQuality`, bands and words in `airQuality.ts`). They never change the
  order, because the model is coarse: they are said beside the times. The text
  gives a value beside a time only from the first band on, and one line has the
  highest of each measure that stays under it. `air_quality.notes` says what to
  do about the best time and names the lowest time in a lower band. With none, a
  treadmill is the choice only in a band whose advice is for everyone, and a time
  with no value is never read as not lower. `message` also says when the location's
  time zone differs from the athlete's. `caveat` and
  `attribution` go with every answer that has values, and no text says that the air
  is safe. `air_quality.status` is `off`, `no_windows`, `unavailable` (with a
  `message`) or `ok`; the values are null in the first three. `get-daily-brief`
  does not read them, because that would add a request to it.

| Value | From | Source |
| ----- | ---- | ------ |
| PM2.5, 1 hour | 25 poor, 50 very poor, 150 extremely poor (µg/m³) | [EPA Victoria air quality categories](https://www.epa.vic.gov.au/air-quality-categories) |
| Ozone, 1 hour | 180 information threshold, 240 alert threshold (µg/m³) | [Directive (EU) 2024/2881](https://eur-lex.europa.eu/eli/dir/2024/2881/oj/eng), Annex I, section 4 |
| UV index | 3 moderate, 6 high, 8 very high, 11 extreme | [WHO UV index](https://www.who.int/news-room/questions-and-answers/item/radiation-the-ultraviolet-(uv)-index): protection from 3, avoid midday from 8 |

The bands are for hourly values, as the model's are. The US AQI bands are for a
24-hour (PM2.5) or 8-hour (ozone) average, so they are not used.

It never changes the plan.

`get-daily-brief` answers "should I run hard today?" with facts and no verdict.
It derives no number: each comes from the home of the tool that owns it.
`dailyBrief.ts` picks the facts and writes the `headline`, one sentence that
works read aloud. The text and the structured result have the same facts. In a
normal week the text is about 3,000 characters or less and the structured result
about 4,000, because it repeats the field names for each session and activity.

| Part | From | Rule |
| ---- | ---- | ---- |
| `sessions_today`, `next_sessions` | `planAgainstDone` | Sessions of today and of the next two days that have any, over 14 days. Workouts only: races and notes are not read, and `missing` says so on a day with no workout. Only today's have steps, and a description when a main step has no target |
| `recovery` | `loadWellness` | The newest synced day of today and the 7 before, each measure with the baseline of `get-wellness` for today |
| `today_scores` | the same rows | Today's sleep score and readiness, also when today has not synced. They are another app's scores with no baseline here, so they are shown and not judged. Null when today has neither |
| `form` | the same rows, `ctlDelta` and `tsbDelta` | Whole-body, the default of `get-fitness-trend`, on the newest day that has it. `state` says which of the two is higher, and is no verdict. TSB only: the percentage some athletes see would cost one more request |
| `recent_activities` | `loadWindowActivities`, `intensitySeconds` | Every sport, 3 days with today. Time in HR zone 4 and above for runs only |
| `logged_scores`, `care_note` | the same wellness rows | Soreness, fatigue, injury and comments of those 3 days. `care_note` is set when the newest injury score of those days is 2 (Niggle) or more |
| `volume_spikes` | `selectRunWeeks` | The spikes of this week and last week, in the words of `get-training-load` |
| `best_time` | `loadRunConditions` | The first window for the first outdoor run still to do today. The text gives the cold end of feels-like when it is under 10 °C. The headline adds dark, wet, unknown rain and heat |

- `missing` has a line for each input that was absent or could not be read. A
  failed read makes its own part null and leaves the rest. A rate limit is named
  with its wait. The call is an error only when the plan, the wellness rows and
  the activities all failed.
- `warnings` has what changes how a number reads: an activity of today that is
  not paired and is of the same kind as a session still to do, a planned name that disagrees with its
  distance, and an activity of the last 7 days with no training load, which makes
  form look fresher than it is.
- It costs 3 requests, and a fourth for the forecast when a run is still to do.
  Each range is the default range of the tool that owns it, so a follow-up call
  to `get-wellness`, `get-training-load` or `get-run-conditions` reads the cache.

`get-athlete-zones` returns the athlete's own zones and thresholds from
intervals.icu sport settings: LTHR and max HR (bpm), HR zones, threshold
pace, pace zones and FTP (W). `sport` (default `Run`) picks the settings
group. It is matched against each group's `types`, ignoring case and spaces,
so `TrailRun` and `trail run` both give the Run group. One request reads
every group (`GET /athlete/{id}/sport-settings`). A sport that no group lists
gets intervals.icu's default Other group (`default_group: true`), as
intervals.icu does itself, but only when it is an intervals.icu activity type
(`intervalsActivityType`, from the `SportSettings.types` enum); a word such
as `Running` or `Cycling` is an error that lists the groups' types, because
intervals.icu answers 404 for it. The text says so and lists the other
groups. Zone
ranges come from `zoneRanges` (`activityZones.ts`), the rule every zone tool
uses: zone 1 starts at 0, and each later zone starts above the previous
zone's upper bound. A heart rate is in the first zone whose upper bound is
at or above it. This rule gives intervals.icu's own zone times exactly
(docs/api-notes.md). intervals.icu stores `threshold_pace` as a speed in m/s.
The tool gives it in m/s and as pace per km for every group, and as pace per
100 m for a swim group (`threshold_pace_min_per_100m`, through
`speedDisplay`). Pace zones are percentages of threshold speed, with the
slowest and fastest pace of each zone (per km, and per 100 m for a swim
group). Zone 1 has no slow limit, and the top zone (999%) has no fast limit.
The text gives a swim group's paces per 100 m. Power zones are not covered.

The tool then reads intervals.icu's HR curves for the same sport (`90d` and
`1y`, one request) and checks two settings. LTHR: intervals.icu's own rule,
the higher of the best 60-minute heart rate and 98% of the best 20-minute
heart rate, both of the last 90 days. intervals.icu's `LTHR_UP` achievements
follow this rule on every probed case (docs/api-notes.md). The 30-minute
best is not used: a hard 10 km race can hold a 30-minute heart rate above a
correct LTHR, and the hint would then disagree with intervals.icu. Max HR:
the best 60-second heart rate of the last year. 60 s, because optical sensor
spikes inflate 1 to 5 s peaks; a year, because max HR falls with age and an
all-time peak can be years old. An estimate above the setting gives
`status: "above"` and a hint that the setting may be out of date. The hint
names the activity, so the athlete can check it for a sensor error first. An
estimate at or below the setting is `not_above`. This does not show that the
setting is too high, only that the estimate from the heart rate bests is not
above it, so the tool never calls a setting too high. Only an `above` message
calls the number an LTHR estimate. A 20- or 60-minute best under half of
the higher of max HR and the best 60-second heart rate (sensor dropouts, sent
as 0) is not used: the check is `unknown` and the message names the best. `estimate_bpm` and `basis` (the curve point behind
it) are set whenever they are known. `hr_bests` lists the 20-, 30- and
60-minute bests of the last 90 days and the 60-second best of the last
year. The Other group gets no check, because intervals.icu returns the Run
curve for its types. A failed HR curve read does not fail the call: the
zones return, both checks are `unknown`, and `warnings` says why
(`unavailableReason`).

A group that covers running also gets `threshold_checks.threshold_pace` (null
for any other group; the swim fit is not checked). It compares the setting with
the critical speed that intervals.icu fits to the last 90 days
(`criticalSpeedModel`), from the pace-curve read that `get-race-prediction`
uses, so the two share a cached response. The all-time fit is never used. Critical speed is not threshold
pace. In ten well-trained runners it averaged 16.4 km/h against 15.2 km/h at maximal
lactate steady state (MLSS), about 8% faster
([Eur J Appl Physiol 2021](https://link.springer.com/article/10.1007/s00421-021-04780-8)),
and in eight runners continuous MLSS was about 6% below it
([J Sports Sci Med 2012](https://www.jssm.org/jssm-11-89.xml-Fulltext)). These are averages
of small groups, and the 2021 authors argue that MLSS is itself on the low side,
so the check is a hint. `THRESHOLD_PACE_MARGIN_PCT` is 8: only a larger gap gives `above`, with a hint
to do a threshold test and the runs that hold the 3, 5 and 10 km bests, because
a downhill course or a GPS error can move the fit. An athlete who sets
threshold pace to the critical speed itself is flagged late. A setting is never
called too fast, because a block of easy running lowers the fit.

`compare-activities` and the `view-compare-activities`/`get-compare-activities-data`
MCP App's summary half share one `buildComparison(a, b)`, so text and app
output can never drift. Each side reports the same fields `get-activity`
does for one activity: `pace_min_per_km`/`gap_min_per_km` as `m:ss` strings
(`gap_source: "intervals.icu"`), training load (`icu_training_load`),
decoupling, efficiency factor, and running-dynamics averages when the
device recorded them. A swim side carries `pace_min_per_100m` and another
non-run side `speed_kmh`, from the same `sportSpeed`; the pace difference
and the efficiency block stay run-only. The pace delta comes from each activity's raw
distance and moving time, never from the formatted per-side paces, so two
roundings cannot compound; the distance, HR, cadence and elevation
differences subtract the per-side summary values (off by at most one
rounding step). The pace delta renders as `pace_delta_min_per_km` (signed `m:ss`)
plus `pace_delta_sec_per_km` (the underlying signed seconds) and
`pace_delta_interpretation`. The `efficiency` block is the running efficiency
factor, metres per minute per heartbeat (higher is better), from the same
`speedEfficiencyFactor` (`aerobicAnalysis.ts`) that `get-aerobic-analysis`
reports on the pace basis. It uses grade-adjusted speed (intervals.icu's
`gap`) when both runs have it and moving speed on both sides otherwise, and
`note` names which. A change beyond ±3% reads `improved` or `declined`. It
was pace divided by heart rate before #42, which added a slower pace and a
lower heart rate together instead of cancelling them. The block is
independent of each side's `efficiency_factor` (intervals.icu's own field).
A non-running activity on either side degrades to a warning rather than
failing the call. The app's stream
overlay (`get-activity-streams-raw`) is intervals.icu-backed (see the
activity-chart entry below). Both compare paths go through one loader,
`loadComparison` (`compareActivities.ts`): it reads each activity with
`getActivity`, the one `?intervals=true` URL every tool reads, and each one's streams and FIT file, so a chat that uses
them together reads each once (server.streamSharing.test.ts counts it).
Each side has `moving_time_source: "intervals.icu"`.

Each side has `weather` (as get-running-summary's, with the FIT file's
humidity and dew point), `differences.weather` has the temperature,
humidity and dew point differences, and `weather_note` is set when the dew
point differs by more than 5 °C, or, without a dew point on both sides,
the temperature does (`weatherNote`, `activityWeather.ts`): warmer, more
humid air raises heart rate at the same pace, so part of the HR and
efficiency difference can be the weather. When the headwind shares differ by
20 points or more, in at least 3 m/s of wind on one side, `weather_note` gets a
second sentence with both shares and no cause (`windNote`, #595). It is rare: a
route that returns to its start has about as much headwind as tailwind.

`km_comparison` pairs the full km both runs covered, at the same distance,
from the same 1 km splits as get-split-analysis (`analyseSplits`), and `compareKmSplits` (`kmComparison.ts`) gives each km's
pace, HR and efficiency factor on both runs with the differences. The
efficiency is `speedEfficiencyFactor` on grade-adjusted pace when both runs
have elevation data (`basis: "gap"`), else on moving pace. The verdict fits
a line to the per-km efficiency gap, leaving out the warm-up: km 1, or the km
covering the larger `icu_warmup_time` of the two runs (heart rate is still
rising in a cold first km). Those km stay in `rows`, and `interpretation` says
where the fit starts. A change of 3 points or more from the first fitted km to
the last is `growing drift` (fatigue or heat building up during the run),
anything less is a `constant offset`. Of that one the words depend on the size
(`offsetKind`): a gap over 3% at the first fitted km is there from the start
(conditions or recovery), one over 3% only at the last opened during the run,
too little to say why, and else the runs were about equally efficient.
`interpretation` gives the fitted efficiency and HR
gaps at the first and last fitted km, and names the run that lost efficiency.
With fewer than 3 fitted km of heart rate in both runs there is no verdict. A
side that is not a run or has no streams gives `km_comparison: null` and
`km_comparison_note` says why; a rate limit fails the call. Two 4-hour runs
pair about 46 km, inside the response budget (responseSize.test.ts).

`sameRoute: true` with only `activityId1` (the schema refuses it with
`activityId2`, and refuses neither) finds the earlier runs on that run's
route: `loadRunStarts` read up to the run's own date (every earlier outdoor
GPS run when the track index is on, `TRACK_INDEX`; else those in the 180 days
before it, at most 40, cached) and `sameRoute` (`routeCandidates.ts`, either
direction), so there is no second matching rule. Earlier is everything after
the run in that newest-first list. `same_route.history` says how far back it
looked and `history_note` says so in words while the index is being filled, and that the numbers can change.
`same_route.runs` lists the newest 40 (`total` counts them all), newest first,
from their list rows: pace, GAP,
average HR, efficiency (`speedEfficiencyFactor` on GAP when the run has it,
else moving pace, `efficiency_basis`) and temperature (`buildActivityWeather`
without the FIT file). The newest is `compared_with`, and the normal
comparison runs with it as activity 1 and this run as activity 2. A run that
is not an outdoor run with a track, or has no match, says so in
`same_route.note` and the text, not as an error; with no match, the note also
names the saved corridors the run covered, for `get-corridor-efforts` (#603). The
result then has only `units` and `same_route`. That is why every comparison field is optional in
the published schema (output-schema.lock.json, #401); a host with an older
list cannot send `sameRoute`, so it never sees such a result. intervals.icu's
own `route_id` cannot group runs yet (docs/api-notes.md).

`view-activity-chart`/`get-activity-streams-raw` (activity-chart MCP App)
fetch the activity via `getActivity` and its
streams via `loadIntervalsStreams`, then share one pure mapper
(`buildActivityChartData` in `activityChartData.ts`) with the streams-raw
handler. Streams are jointly downsampled to at most 1,000 points
(`downsampleColumns`); `time`/`distance` are gap-filled so the chart's axes
stay monotonic and gap-free, while every other metric (including running
dynamics: `stance_time`, `vertical_oscillation`, `vertical_ratio`,
`step_length`) keeps `null` samples for the app to draw as gaps. `laps`
carries one band per `icu_intervals` entry (WORK/RECOVERY, not device laps),
with `startIndex`/`endIndex` remapped onto the downsampled `time` array from
the interval's `start_time`/`end_time`, plus `type` and `label` (both
nullable) alongside the existing display `name` ("Recovery" for an unlabeled
RECOVERY interval, else "Lap N"). Cadence stays raw strides/min on the wire;
the app doubles it client-side for step-cadence activity types.

A run's payload also carries `splits` (#622): `get-split-analysis`'s own km rows,
verdict, fastest and slowest km (`analyseSplits`, mapped by
`activityChartSplits.ts`), plus `groups`, the same run binned in 5 km groups. It
comes from the streams the handler already holds, so it costs no request. It is
absent for other sports. `isIntervals: true` is set when `get-interval-analysis`
calls the run an interval session (`analyseIntervals`); the app then offers its
Reps view, whose data is `get-activity-reps-data` (#624): the tool's structured
result as JSON, plus `average_pace_sec_per_km` over all reps. The app calls it
twice, first without and then with `findSimilar`, so the bars do not wait for the
search. `view-activity-chart` takes an optional `view` (`streams`, `splits`,
`reps`) for the view it opens on; with `reps` its text is the interval analysis.

An activity with no streams (a manual entry; `IntervalsStreamsUnavailableError`
from `loadIntervalsStreams`, the one error these handlers degrade on, as
`get-route-map-data` does) is not an error (#65). `get-activity-streams-raw`
returns `emptyActivityChartData`: the usual `activityId`/`activityType`/`name`,
`streams: { time: [] }`, `laps: []` and `noStreams: true`.
`view-activity-chart` reads the streams itself (usually a cache hit for the
app's own call afterwards; a 404 is not cached) and adds "No recorded streams;
the chart has nothing to plot." to its text, or "This activity has no recorded
streams." for a host that cannot render the app, whose footer then names
`get-activity` instead of `get-activity-streams`. A rate limit or any other
failure still propagates.

`get-hill-analysis` and `get-split-analysis` are runs only (Run, TrailRun,
VirtualRun): their pace per km and Minetti GAP are running models, so any
other type gets an error naming `get-activity` before the streams are read,
the same refusal as `get-running-summary` (`notARunText` in
`tools/_errors.ts`, #300). Both read their streams through
the shared intervals.icu stream adapter (`distance`, `altitude`,
`grade_smooth`, `heartrate`, `velocity_smooth`, `cadence`, plus a derived
`moving` flag) and share one grade/GAP implementation
(`gapFactor`/`computeGrades` in `hillAnalysis.ts`): grade is derived from
altitude over a trailing 30 m window whenever altitude has real samples, so
detection, GAP and each segment's reported grade and elevation change read
one source, falling back to intervals.icu's `grade_smooth` stream (which
follows `fixed_altitude`, not `altitude`) only without altitude, and
`grade_source` in the response names which was used. An altitude stream with no real samples
counts as no altitude, not as flat ground. GAP applies the Minetti factor to
grade averaged over a centred 100 m window (`gapGrades`), clamped to ±30%,
never to the raw per-sample grade: the curve is convex, so zero-mean grade
noise applied per sample made GAP too fast (±10% noise, 13% too fast on the
flat). A segment's or split's GAP is its grade-adjusted metres (each
sample's distance times the Minetti factor) over the same moving time its
pace uses, never `velocity_smooth` (about 1% above distance over time), so
a flat km's GAP equals its pace (#298). When the raw grade swings more than
3 points (RMS) around that
average, both tools add a warning that the elevation track is noisy and GAP
is approximate. A null sample in `distance`/`altitude`/grade
is interpolated between its known neighbours (held flat across a leading or
trailing gap) rather than treated as zero; a null HR/cadence sample
is simply excluded from whatever average it would have fed. Pace is a bare
`m:ss` string in `pace_min_per_km`/`gap_pace_min_per_km`, the `/km` suffix
added only in the text output; splits are kilometres only. GAP here is
intervals.icu's own (`gap_source: "intervals.icu"`, `gap_model: "strava"`),
as in get-activity/compare-activities/get-activity-laps/get-running-summary,
when the activity has its GAP stream; else it is modelled from grade
(`gap_source: "model"`, `gap_model: "minetti"`). An activity
with no recorded
streams at all (e.g. Pilates, or a manual entry) fails with a message naming
the activity rather than an empty analysis.

`get-hill-analysis` detects sustained climbs and descents (grade ≥ 2% for
≥ 200 m, tolerant of brief dips) and reports per segment: length, average
grade, elevation change, moving and grade-adjusted pace, HR, cadence, and
power. The headline is early-vs-late climb drift: HR per unit of
grade-adjusted speed compared between climbs in the first and second half of
the activity, or GAP pace alone without HR, positive meaning the same
climbing cost more late in the run. Grade-adjusted pace is intervals.icu's
own when the activity has it (`gap_model: "strava"`, the number
`get-activity` and `get-activity-laps` show), else the Minetti model
(`gap_model: "minetti"`, with `gap_note` when the activity has a model the
analysis could not follow); `get-split-analysis` and `get-aerobic-analysis`
carry the same pair (#508). With no elevation data (no grade stream
and no real altitude samples) it returns an error. Climb detection still
reads the per-sample grade, not the 100 m average.

`get-split-analysis` bins the streams into fixed 1 km splits (device laps
are ignored) and states a two-halves verdict twice: once on the clock, once
grade-adjusted, cut at the exact midpoint of recorded distance rather than
by grouping splits. `terrain_pct` names how many percentage points of the
raw change the terrain accounts for, so a hilly back half is not misread as
fade and a course that flattens out does not hide real fade. With no
elevation data and no intervals.icu GAP stream, `grade_source` is `none`,
`gap_model` is null, every grade-adjusted field
(`gap_pace_*`, `gap_shape`, `gap_delta_pct`, `terrain_pct`) is null, and the
verdict is on the clock only. On a noisy elevation track the interpretation
also says the grade-adjusted part is approximate. `totals.elevation_gain_m`
is the activity's own `total_elevation_gain` (`elevation_gain_source:
"intervals.icu"`, the value `get-activity` reports) when it has one, else
the ascent summed from the altitude samples with a 3 m hysteresis
(`computed`), else null. It once added each split's net change, so a km
that climbed 20 m and descended 20 m added 0 (136 m against
`get-activity`'s 693 m on one marathon, #45).

`wind_by_half` has the modelled wind and headwind share over each of the
verdict's halves (`loadWindByHalf`, `activityWeather.ts`, #595), and a `note`
when the shares differ by 30 points or more and the half with the larger share
had at least 3 m/s of wind: an out-and-back into the wind one way reads as a
fade or a strong finish. It adds
two requests, only for a run whose record has wind and that has a verdict. It
is null otherwise and when a read fails, which never fails the call. The
verdict is not corrected for wind.

**Elevation source.** `get-hill-analysis`, `get-split-analysis` and
`get-aerobic-analysis` (gap basis) pick their altitude with
`resolveElevation` (`elevationSource.ts`). When the activity has "Use
elevation correction" on (`use_elevation_correction`) and a `fixed_altitude`
stream with real samples, they read that stream, as intervals.icu's own
gain, grade and GAP do; otherwise they read the recorded `altitude`. They
also read the recorded one when the two streams' gains are too far apart: one
is more than 1.5 times the other and they differ by at least 20 m
(`autoGainRatio`, `autoGainMinM` in `ELEVATION_SENSITIVITY`, #682). One false
climb can hide in the totals, so they also do it when the changes of the
two streams over 300 m differ by at least 30 m
(`autoStepMinM`, `autoStepWindowM`, #692), unless the recorded one jumps 10 m
between two samples, which is a sensor fault. Map data
invents climbs beside water and on bridges, and GAP follows them. The recorded
altitude must cover at least 90% of the run, less its longest stretch on one
value (a stuck sensor). The GAP
model is then Minetti, because intervals.icu's GAP follows the corrected
elevation. `get-interval-analysis` prints only intervals.icu's GAP, so on such
a run it adds a warning, and compare-activities, whose gain, GAP and
efficiency outside the per-km table are intervals.icu's, says so in
`basis_note`. `get-activity`, `get-activity-laps` and the laps of
`get-running-summary` read no altitude and cannot say it. Each
`get-corridor-efforts` effort names its `gap_model`, with a warning when one
corridor's efforts have two.
`elevation_source` in the response is `corrected` or `barometric` (null
when grade did not come from altitude), and `elevation_note` says why a
call that did not ask for the recorded altitude got it (correction off, no
corrected stream, or the two streams too far apart, with both gains or the
stretch that parts them). The
`elevationSource` input picks the source: left out, the rule above;
`corrected` (always the corrected stream when there is one), `barometric` (the
recorded altitude), or `both`. When it reads the recorded altitude of an
activity that has a corrected stream, `get-split-analysis` sums `totals.elevation_gain_m` from the
recorded altitude (`computed`), because the activity's own total follows
the corrected stream. compare-activities' per-km table and get-running-summary's computed decoupling take the default,
and say what they read (#509). get-running-summary has `elevation_source`,
`elevation_note`, `gap_model` and `gap_note` for the values it computed (all
null when the values are intervals.icu's own). compare-activities has, on
each side, `elevation_source` for `elevation_gain_m` (the activity's own
total: `corrected` when the activity has correction on), and an
`elevation_note` when the two sides differ: a corrected run against a
barometric run is not a like-for-like climb comparison (331 m against 230 m
on one run). Its `km_comparison` has `elevation_source_1`/`_2` and
`gap_model_1`/`_2` from each side's splits, with a `basis_note` when they
differ. An activity with no elevation data (an indoor run, a manual entry)
has `elevation_gain_m: null` and no elevation difference, not 0 m (#513).

The route tools read the same stream. `loadRunStarts` (`startClusters.ts`)
builds each past run's track from the altitude `resolveElevation` chooses,
so the climb that `suggest-run-route` and `stitch-route` sum along a past
run, and the hill for repeats, come from the elevation that
`get-split-analysis` uses (#509). The run's own climb, which sets the terrain
bands, comes from the same stream: the activity's total, or the recorded gain
when the two are too far apart (`RouteTrack.climb_m`, #682). A stitched route can join pieces
from runs with different sources, and ORS fills with a third; `historyLegs.ts`
sums climb per piece, so no sum crosses a join between two sources. A stored
route keeps the altitude it was built with.

**Both sources.** The source can swing a result a lot: on one flat 6 km run,
decoupling was +1.7% on the barometric altitude and −8.2% on the corrected
one. `elevationSource: "both"` keeps the usual response (what a call without
`elevationSource` gives) and adds `elevation_comparison`, with one
result per source (`corrected`, `barometric`; null for a source the
activity does not have) and each source's `elevation_gain_m`, summed from
its own stream by the split totals' 3 m hysteresis rule so the two compare
like with like. The text adds a header line (`Gain: corrected +83 m,
barometric +61 m (summed from each altitude stream)`) and a side-by-side
section:

- `get-aerobic-analysis` (gap basis only): each source's decoupling, first-
  and second-half GAP and efficiency factor. Setting `elevationSource`
  computes from streams, as `basis` does; on another basis `both` adds a
  warning and no comparison.
- `get-split-analysis`: each source's per-km GAP, elevation change and
  grade, and its grade-adjusted verdict.
- `get-hill-analysis`: each source's climbs (start km, end km, length,
  grade, gain).

When the sources disagree by more than a threshold, `sensitivity_warning`
(also in `warnings`) says not to trust the GAP-based result for this run.
The thresholds are one constant, `ELEVATION_SENSITIVITY` in
`elevationSource.ts`: decoupling 5 points, grade-adjusted half-to-half
change 3 points, climb gain 25% of the larger total and at least 10 m.
Without a corrected stream, `both` returns the barometric result with
`corrected: null` and a `note`, never an error. The second source costs no
request: the stream read is the cached superset.

The comparison is between elevation sources, and since #508 it can also be
between GAP models. On an activity with intervals.icu's GAP stream, the
corrected result uses the Strava model (`gap_model: "strava"`), and the
barometric result uses Minetti, because intervals.icu computes its GAP from
the corrected elevation only. So a part of the difference between the two
results can come from the model.

Every row of the split table has the same columns: a column (GAP, elevation
change, HR, power) is printed on every row when any split has it, with
`n/a` on a split that has none, and GAP is printed even when it equals the
pace. The paces use the streams' moving time (`totals.moving_time_source:
"streams"`: stops left out, as the watch's own timer does), and
`totals.intervals_icu_moving_time_s` has the activity's own; the text names
both when they differ ("Moving time 1:01:12 (streams: stops left out);
intervals.icu's own moving time is 1:01:40, 5:08 /km, which
get-running-summary uses").

`get-aerobic-analysis` computes decoupling and efficiency factor from
streams on one `basis`: `gap` reads `velocity_smooth` corrected for grade
(`gradeAdjustedSpeeds` in `hillAnalysis.ts`, the same 100 m averaged grade
and Minetti factor as the hill and split tools), `pace` reads raw
`velocity_smooth`, `power` reads `watts`. On raw pace, terrain reads as
fitness: an out-and-back at a steady 150 bpm, 2.8 m/s up a 1.8% grade and
3.4 m/s back down, decouples by -19% one way round and +16% the other; on
`gap` both are about 0% (#74). With no elevation data, `gap` falls back to
`pace` with a warning, and `basis` in the response says `pace`. When the
caller passes no `basis` and no `includeBreakdown`, and the activity
carries both of intervals.icu's own `decoupling` and
`icu_efficiency_factor`, the tool reports those without a stream fetch
(`decoupling_source`/`efficiency_factor_source: "intervals.icu"`), with
`basis: null` and no efficiency unit: intervals.icu does not say which basis
it used (docs/api-notes.md). The default basis is `gap` on a run. GAP is a
running model, so on any other sport the default is `power` when the
activity recorded a power stream (`stream_types` has `watts`), else `pace`,
and a `gap` request runs on `pace` with a warning (#300). Otherwise (a `basis` or `includeBreakdown`
given, or intervals.icu lacks either value) both numbers are
`computed`, and intervals.icu's values, when
the activity has any, are in a separate `intervals_icu` field and a
separate text line, never labelled with the computed basis. Pace figures
render as a bare
`m:ss` string in `avg_pace_min_per_km`/`normalized_pace_min_per_km`
(grade-adjusted on `gap`), never miles. On the power basis a recording
device name starting
with `Watch` (an Apple Watch) adds a warning that the power stream is
Apple's own estimate, not a power meter reading. The sport settings are the
activity's own sport group (`getSportSettings` with the activity's type),
not always Run's. Warm-up exclusion defaults
to the activity's `icu_warmup_time`, then those sport settings'
`warmup_time`, then 5 minutes. Cool-down exclusion (`excludeCooldownMinutes`,
`breakdown.excluded_cooldown_minutes`) resolves the same way from
`icu_cooldown_time`, `cooldown_time`, then 5 minutes, and trims moving time
from the end, so a slow finish or a walk to stop the watch does not read as
drift (#296); intensity factor's threshold power defaults to
the activity's `icu_ftp`, then those sport settings' `ftp`.

`get-interval-analysis` classifies every stopped segment (from the derived
`moving` stream) before trusting it as interval structure: under 60 s with no
fast effort before it is a traffic light (excluded), up to 3 min after a fast
effort is genuine recovery, over 5 min is a café/regroup stop (excluded),
anything else is unclassified and lowers confidence. Each stop is judged by
the work segment that ends right before it. A stop before any movement (a
standing start while the watch finds GPS) is not a rest: it is left out of
`rests`, and the reasoning names it. When the activity
carries clean structured intervals.icu laps (`icu_intervals`, WORK/RECOVERY)
those are preferred over stream reconstruction; they also catch
jog-recovery sessions, which never stop moving. Sliver laps (under 50 m, or
under 15 s with no intervals.icu label, such as the 0 m lap an Apple Watch
often records at the end) are ignored. A WORK lap from the structured
workout is never a sliver unless it has no speed, so a 10 s stride is a rep. A lap is fast at 1.08 times the median lap speed or more;
consecutive fast laps merge into one rep, and it takes at least 2 reps with
slower laps between them. The laps fall back to streams when the reps'
speeds are not tightly clustered (rain, sweat). On an auto-lap set (most
laps 1 km or 1 mile) a fast lap is often a downhill km, so the laps count
only when intervals.icu's labels match (every fast lap WORK, every lap
between RECOVERY) or there are 3 reps each at least 1.15 times the speed of
the laps between. A steady run cut by walk breaks and crossings is not reps:
without both labels, 10 or more laps whose fast blocks take at least 80% of the
lap time, the longest over 4 times the shortest and at most half the blocks within
5% of another's time, fall back to streams. An unlabelled ladder with short
recoveries and no long warm-up or cool-down in its laps looks the same and is
missed; two sets of equal reps and a pyramid are kept.
Labels that do not match the fast laps lower confidence.
At the outer edge of the first and the last fast block, a lap slower than
80% of the other blocks' median speed (about 25% slower pace) is a warm-up or
cool-down lap, not part of a rep. This happens when the recoveries are walks: the median lap is
slow, so a steady lap reads as fast. With 3 or more blocks such laps are
dropped before the consistency check, and the reasoning says so (#84). A
first or last rep that slow is dropped the same way, so the fade then reads
only the other reps. Each rep from laps also carries
intervals.icu's interval `intensity` (`intensity_pct`, time-weighted across
its laps): a percent of the sport's threshold, heart rate or pace per the
athlete's settings (docs/api-notes.md).
Work reps are reconstructed between
recoveries, merging straight through traffic lights, and reported with
per-rep pace, HR, cadence, and power. Pace is `pace_min_per_km` (bare
`m:ss`) on a run only; a swim gets `pace_min_per_100m` and any other sport
`speed_kmh`, from `sportSpeed`, here and in `similar` (#300).
`pace_sec_per_km` stays on every sport, the basis of the fade and the
similar-session deltas. Fade compares the last rep
against the first. An HR-distribution tiebreaker ("was this a workout at
all") reports the share of moving time at ≥ 88% of the athlete's max HR:
the activity's `athlete_max_hr`, else the top `icu_hr_zones` bound
(`hr_signal.max_hr_source`). It used the run's own peak, and on an easy run
the peak is low, so an easy zone 2 run read as "a hard workout" (#47). When
the activity has neither, the peak is a last resort: the response warns,
and the signal makes no call and does not change the verdict.

When the activity has a `paired_event_id`, `planned` sets each step of that
planned workout beside the lap that ran it (`planVsLaps.ts`, #586). The tool
reads the planned workouts from 7 days before to 7 days after the activity,
since a moved session keeps its planned day, and takes the event by id. An
unpaired activity sends no read (`not_paired`); a failed read gives
`unavailable` with the cause, and the rest of the analysis still comes back.
Steps are matched to the raw laps, not to the reps above, which merge and drop
laps. One lap per step, in order, is `match_basis: "index"`. Otherwise the two
lists are lined up by distance and time (`goal_order`), so a missing lap or a
rep cut short stays in its place and does not shift the steps after it. A step
that ran over several laps gets their sum (`last_lap_index`). A lap that holds
several steps, after a missed button press, is named on each of them and judged
for none, because the recovery is in its pace. A step beside a lap that no step
took is not judged when its own lap missed the goal. A lap
within 5% of the goal (or 20 m, or 5 s) met it. When under half of the steps
with a goal have such a lap, nothing is matched and the reason says so; the same goes for 1 km or 1 mile
auto-laps, which would pass for 1 km reps. Laps of 1 km that are one per step
with every goal met are judged when a lap of another length, or a goal on every
step, shows that they are not auto-laps. A one-step workout is compared with
its own lap or laps, else with the whole run (`whole_run`).
What was run over 1.25 times a step is not judged. When blocks of one length
have different targets, as in a progression run, and one has no lap, none is
judged, because it could be any of them; a run that ended early is not affected. Each step gets
`in_range`, `faster` or `slower` with the seconds per km outside the range, or
`higher` or `lower` in bpm for a heart rate target (`%lthr` through the
activity's `lthr`). A single-value target allows 5 s/km or 3 bpm. A step
with both kinds is in range only when each one that could be judged is.
Steps that do not fit the response budget are counted in `steps_left_out`; the
verdict covers them all. A pace over
less than `MIN_PACE_JUDGED_S` (60 s) is not judged: a watch places a lap within
about 10 m, which over 60 s is as wide as a usual target range. Heart rate
needs `MIN_HR_JUDGED_S` (180 s). A target in any other unit, or none, is "not
judged" with the reason, and the workout's description comes along to quote.
intervals.icu's `compliance` is not used: it follows training load.

With `findSimilar: true`, `get-interval-analysis` also finds earlier
sessions with the same reps, to track progress on a repeated workout. It
takes this session's typical reps: the reps within 20% of the median rep
time. With fewer than 2 (a pyramid) it returns `mixed_reps`, and a
non-interval session returns `not_intervals`; neither makes a request. It
asks intervals.icu's interval search for activities with reps of that time
(widened by 15%) and intensity (the reps' own intervals.icu intensity,
widened by 5 points; any intensity when the reps have none), and a rep count
within 40% (at least 2 either way). The search covers every sport, but it returns only the 100 newest matches
(a full page of later sessions or other sports leaves no candidate, and the
reason says so), also matches recovery intervals, and its count rule does not
follow the current laps (docs/api-notes.md), so its rows are only
candidates. The tool keeps earlier sessions of the same sport (Run,
TrailRun and VirtualRun count as one), reads the 20 newest in one bulk
request with their intervals, and checks each one from its own laps with
the lap rules above. A candidate matches when its typical rep time is
within 15% of this session's and its typical rep count is within the same
tolerance. Up to 5 matches come back, newest first, with rep count, typical
rep distance and time, mean rep pace (total time over total distance),
time-weighted HR and intensity, fade (last typical rep against the first),
and the change in pace and HR against this session. A session whose laps
show no clean reps is skipped and counted, so a workout with no lap per rep is
never found. If the search or the bulk read fails, the analysis still comes
back, with `similar.status: "unavailable"` and the cause. The cost is up to two
more requests.

`similarBy: "target"` follows one target pace across a block instead (#588), in
`same_target`; `similar` is unchanged. `planTargets` (`intervalSimilarity.ts`)
lists the pace ranges of the main steps of 60 s or more, so strides are never a
target, and the one with the most planned work time is this session's. An
earlier session matches when any of its ranges, such as the finish of a long
run, has its middle within 2% (`sameTarget`, `TARGET_MATCH_TOLERANCE`). That
allows for a small change of zones, and keeps out the next zone's range, which
can touch this one. After a larger change of zones, earlier sessions count as
`different_target`. The tool reads the planned workouts of the 12 weeks before
(`TARGET_DAYS_BACK`) and 7 days after, for a session that was brought forward,
then the newest 20 matches in one bulk read: two requests
beyond the ones the analysis makes. `planVsLaps.ts` finds the reps in each
session's laps, and `targetProgress.ts` sums the judged ones: work pace, reps in
range, heart rate, m/min per beat and the temperature on the activity record (no
file is read). `skipped` counts what was left out and why. `progress` compares
this session with the earliest one that has heart rate on every rep and reps of
3 minutes or more, on pace, heart rate and m/min per beat together. It adds a
sentence for each condition that moves those numbers by itself: reps over 25%
longer or shorter, a treadmill on one side only, a grade-adjusted change that is
more than 3 s/km from the pace change, and a temperature more than 5 °C apart. It
states a change,
not a trend or a cause.

`get-best-efforts` reports best times at standard distances (400m, 1km,
1 mile, 3km, 5km, 10km, 15km, 10 mile, half marathon, marathon by default, or
a subset via `distances`). The metres come from the one table in
`racePrediction.ts` (`pickDistances`), which `get-race-prediction` picks its
own race distances from.

Over your history it reads intervals.icu's athlete pace curve. `window` picks
`all`, `1y` (default), `90d`, or a custom `YYYY-MM-DD..YYYY-MM-DD` range,
mapped to the matching curve id. With no `window` and no `id`, the other
windowed tools' `oldest`/`newest`/`days` are read as a range (see
docs/architecture.md, Input validation). `topN` (1-5, default 1) picks how many
distinct activities to report per distance. The call is always one request:
with `topN` above 1 it adds `subMaxEfforts=topN-1`, and intervals.icu returns
the next-best times from other activities, with their names, dates and race
flags in the same response (#82). Before, ranks below 1 cost a per-activity
curve read and one `getActivity` call per winning activity, up to 30. Each
requested distance is matched to the nearest curve point, but only within
tolerance (2% of the target or 50 m, whichever is larger). A distance with no
point that close comes back as an empty list, named in `missing`, with a
warning; a short window's only 5K is never reported as its marathon time.
`distance_m` gives the distance each time covers, and the text names the
curve point when it is not the label's distance.
`gap: true` (not with `id`) adds `gap=true` to the curve read, so the
grade-adjusted curve has its own cache entry; the result says
`grade_adjusted: true` and the text opens "Grade-adjusted best efforts".
With `progression` the periods ride in the same read, so they are
grade-adjusted too, critical speed included.

`progression` (`month`, `quarter` or `year`; not with `id`) also splits the
window into calendar periods, the first and last cut to the window, and reads
each as an `r.<oldest>.<newest>` curve in the same request as the whole window
(#400, docs/api-notes.md). Each period gives every distance's best (time,
pace, date, activity) and intervals.icu's critical speed (`paceModels` CS, as
min/km and m/s) when the curve carries one. A period with no runs has no curve
in the response, so it comes back with `has_runs: false` and the text says "no
runs". At most the 12 most recent periods are read; older ones are counted in
`progression.left_out` and a warning names the first period shown. So `all`
(from 1986-01-01) gives the last 12 months, quarters or years, and the default
`1y` by month gives 12 of its 13 calendar months. `topN` applies to the whole
window only; each period gives its best.

`sport: "swim"` (not with `id` or `gap`) reads the `type=Swim` curve at the
pool distances (50m, 100m, 200m, 400m, 800m, 1500m by default), picked from
the same table; `distances` must be the sport's own. Each swim entry has
`pace_min_per_100m` (from `sportSpeed`) and a null `pace_min_per_km`, the
result adds `sport: "swim"`, and the text opens "Swim best efforts" with
paces per 100 m. Without `sport` the run result is unchanged, so neither
field appears. `get-race-prediction` never picks the pool distances.
With `progression` the periods read the swim curve too; their paces and
critical speed are given per 100 m in the text.

With `id` (an activity id or `"latest"`; not with `window`) it searches that
one run: two requests, the activity and its streams (time, distance and
smoothed speed), plus the activity-list read that resolves `"latest"`.
`bestEffortWindows` (`activityBestEfforts.ts`) finds the fastest stretch at
each distance with the pace curve's own rule, so rank 1 equals intervals.icu's
activity pace curve (docs/api-notes.md). `topN` picks the fastest stretches
that do not overlap. Each entry adds `start_km` and `end_km` (from the run's
first distance sample) and `stopped_seconds`: an auto-pause gap, or a sample
under 0.5 m/s, the same stops as `get-split-analysis`. With no `distances`,
only the distances the run covers are searched, and a distance the run is
just short of (within the window tolerance, such as a GPS-short parkrun) gets
a warning. A distance you ask for that is longer than the run is empty, in
`missing`, with a warning. `covered_km` is rounded down, so a run 3 m short
of 5 km reads 4.99 km. Parts marked in intervals.icu to ignore for pace are
left out, with a warning; a distance with no stretch outside them is in
`missing`. If the stream loader dropped a sample with no time, the part
positions are not certain, so the parts are not left out and the warning
says so. A run marked to ignore its pace gets a warning that intervals.icu
may leave it out of the pace curves (not verified, docs/api-notes.md). Only
Run, TrailRun and VirtualRun are searched, and an activity with no recorded
streams returns an error.

Every time is the elapsed time across the stretch, the rule intervals.icu's
pace curves use, so a stop inside the stretch counts (verified 2026-10-08,
docs/api-notes.md). The response's `note` says so. Before #82 the tool called
it a moving-time curve; that was wrong. Pace is a bare `m:ss` string in
`pace_min_per_km`, never miles.

`check-race-predictions` (#698, `racePredictionHistory.ts`) sets past races
against the prediction from the day before. One pace-curve request per race asks
for two custom ranges that end on that day (docs/api-notes.md), and
`predictionSources` and `predictRace` do the rest, as for
`get-race-prediction`, so both follow one set of rules. The race, and every other
effort of that day or later, is also dropped from the answer by date. The
prediction is made for the standard distance within 3% of what the watch
recorded, else for the nearest distance on the curves, and then brought to the
recorded distance by Riegel's formula. Asked for the recorded 10,070 m itself, it
would lose the rule that no prediction is slower than a recent time at the
distance, which reads the curves' own grid. The result is the elapsed time.

- **Finding a race.** It judges runs with intervals.icu's race mark, and the ids in
  `activityIds` together with them. On a real account no race was marked, so a call without ids also
  lists `candidates`: runs of 5 km or more, hard by heart rate when it is known, that were the fastest
  for their distance of the 6 weeks on each side, and runs of marathon length, which
  Riegel's formula rates too low. There they were the marathon, City2Surf, a 10 km
  race, a half marathon and two fast 7 km runs.
- **Candidates are never judged.** The best run of each block beats most
  predictions by selection, so the average would show predictions that are too
  slow. The model asks the athlete, then calls again with the ids.
- **Average.** Only with 3 races or more. It is not used to correct a prediction.
- **Climb and temperature** are given beside each race, not put into the numbers.

`get-race-prediction` predicts race times from intervals.icu's `all` and `90d`
pace curves rather than scanning activities: each curve's distance-grid points
(the `all` curve giving the fastest ever at a distance, `90d` the fastest of
the last 90 days) are reduced to one point per run, the run's best by
Riegel's formula. A curve holds a run's best time at every distance it
covered, so without this, one long run counted 40 times, swamped the
consensus and faked the cross-checks behind a "high" grade (#41). The inputs
are combined with Riegel's equivalent-performance formula and weighted by
recency, extrapolation distance, and double for a run intervals.icu marks as
a race. The confidence grade counts runs, not points, and measures an
extrapolation against the longest distance a run covered rather than the
point chosen for it.

A training run proves that the athlete can run at least that fast; it does not
measure race fitness. Averaged in as if raced, a few easy long runs predicted
a 5 km minutes slower than one run the week before (#578). So two rules apply
before and after the average (`leaveOutEasyRuns` and `predictRace` in
`racePrediction.ts`):

- **Easy runs are left out.** Each run is compared, by Riegel's formula, with
  the best effort of the last 90 days (after a longer layoff, of the 90 days
  up to the newest run), never with an older PR. A run more than 10% worse is
  easy. A longer run gets more room, because an athlete weak at endurance
  fades faster than Riegel's 1.06: up to an exponent of 1.16, which is 15% for
  a half marathon beside a 5 km and 24% for a marathon. With a training load
  under 65 per moving hour, over an effort that is most of its activity, 5%
  worse is enough. A high load proves nothing: with a low threshold setting,
  easy long runs score as high as hard ones. A race is never left out. The
  limits are tuned on invented efforts, not sourced, so a hard long run by an
  athlete who fades even more is left out unless it is marked as a race.
- **A GPS error is ignored.** An activity with an effort faster than
  world-record level (12:35 for 5 km by Riegel's formula, at any age) is not
  used at all, and a warning names it. As the best effort it would make every
  real one look easy. A smaller GPS error is not caught.
- **A recent time is a floor.** No prediction is slower than a time run at that
  distance in the last 90 days, read from the curve points before the
  one-point-per-run step. When that time sets the prediction it is the
  `primary_source`, and a confidence note says so.

`warnings` names the runs left out (five at most, then a count), and `sources`
lists only the runs used. A distance that only easy runs covered counts as
extrapolated: the grade drops, and the note gives both the longest hard effort
and the longest run. When the best run of the last 90 days has an easy load
(and no other has a higher one), or would look easy beside an older effort, and
none is a race, the tool still predicts and calls the result a slow-side
estimate. It then does not judge a faster goal as out of reach, unless the goal
is over 6% faster than the best older effort predicts, when that one was not
easy too. The critical-speed figure is
intervals.icu's own and none of this changes it.

Each prediction lists its five heaviest contributions
(the consensus, spread and grade use every run), and the text lists the runs
behind them plus a count of the rest: for a year of history with a
half-marathon split table, `structuredContent` went from about 150 KB to
under 20 KB. Alongside each Riegel
estimate it reports intervals.icu's own critical-speed model fit to the same
pace curve (`time = (distance - dPrime) / criticalSpeed`), stated as valid for
roughly 3 to 60 minute efforts; a prediction outside that window, a marathon
for instance, is still returned and flagged rather than hidden. `raceDistance`
(optional; `5km`, `10km`, `15km`, `10 mile`, `half marathon`, `marathon` or
`50km`, "5K" style still accepted) adds a km split table (even and negative-split) for that race, and
`goalTime` paces it to a goal instead of the prediction; a two-part time is
M:SS unless that is faster than 2:30 /km, then H:MM ("1:45" for a half marathon),
and the result warns when it made that reading. With no recorded effort to
predict from, a `raceDistance` and `goalTime` still give the split tables (and
the `course` ones), and `goal_assessment` says that nothing judges the goal
(#690).

`course` (#617; needs `raceDistance`) is a stored route's id (its latest version)
or a past activity's id, and adds `target.course`: km splits at an even effort
over the hills, with the climb and descent of each km, the main climbs (10 m of
gain or more over at least 200 m at an average of 2% or more, the eight highest) with the seconds to allow for each, and
`cost_seconds`, what the hills add against a flat course. The table ends on the
goal or predicted time. A prediction knows no course, so the text gives the cost
as an estimate to add; a goal is read as a time for this course, so the result
gives `flat_equivalent_seconds`, the flat time of the same effort, and
`goal_assessment` judges that time (`goal_vs_predicted_seconds` stays the goal
less the prediction). The even and
negative tables stay as they are, so a flat course gives the even table twice.
The course is scaled to the official distance: the text states the difference,
past 5% a warning does too, and past 25% the call is refused before the pace
curves are read. A section with no altitude is paced flat, with a warning.
The result names the elevation source and the grade model
(docs/architecture.md). Weather is not in it.

Output is km only, no
mile paces or splits. Pace is a flat `pace_sec_per_km`/`pace_min_per_km` pair
(bare `m:ss`), matching every other tool, wherever a prediction, the goal
target, or a split row reports one; `units.distance` is `"m"`, matching the
`distance_m` fields the response actually carries.

`get-athlete-stats` reports four periods: this week
(Monday to today), the last 4 weeks (today and the 27 days before it), this
month and the year to date, all in the server's time zone, and a fifth,
`last_year_to_date`: 1 January last year to today's date last year, with 29
February mapped to 28 February (`sameDateLastYear`). It reads every
activity in one client read of `/athlete/{id}/activities` (366-day windows,
no row cap), from 1 January last year: up to 2 windows, each reported as
progress by `listActivities`. An optional `oldest` (with `newest`, which
defaults to today; `newest` alone is refused) adds a `range` object:
`oldest`, `newest`, `runs` (run totals) and `all_sports` (`total` and
`by_type`), absent without a range. A range has no length cap; one inside
the fixed periods' read reuses its rows, any other is its own
`listActivities` read in 366-day windows. Each set of run totals carries
`longest_run` (`id`, `date`, `distance_km`: the run with the most distance,
null when no run has one), which the text prints too. Each run set and each
all-sports `total` carries `calories` (kcal summed over the activities that
report it) and `calories_missing` (how many did not), and `load_missing` (how
many should have a training load and have none, `isLoadMissing`: `load` counts
them as 0, and the text says that it is too low); a `by_type` row carries
`calories` only, null when none of its activities report it. The text prints
"N kcal" and adds "(M missing)" only when M is above 0. It builds two sets of totals from the same rows. The
run totals (`this_week`, `last_4_weeks`, `this_month`, `ytd`,
`last_year_to_date`) count Run,
TrailRun and VirtualRun only: run count, distance, moving time, elevation
gain, run-only load and average pace (total distance over total moving
time). `all_sports` has the same five periods over every activity type, but
`last_year_to_date` carries `total` only, with no `by_type`, to keep the
response inside the budget. The text prints a "YTD change on last year to
date" line under each set: the change in count, distance (run totals only,
with a percentage), moving time and load. Each other period has `by_type`, keyed by the intervals.icu type name, with
`count`, `moving_time_s`, `distance_km` and `load`. It also has a `total`
with `count`, `moving_time_s` and `load`. Each `total` field is the sum of
the `by_type` rows, so the type loads add up to the whole-body load. On
the account checked, that load equalled the sum of intervals.icu's wellness
`atlLoad` over the same dates (docs/api-notes.md, "Per-sport totals").
Strava stubs and uploads that wellness has not caught up with can make them
differ. `total` has no distance,
because a sum of run, ride and swim kilometres has no training meaning.
`distance_km` is null for a type with no distance above 0, such as
WeightTraining or Pilates. An activity with no load adds 0 to `load`. Types
are ordered by load (highest first), then by moving time, then by name. The
text lists them in the same order, under its own "All sports (whole-body
load)" header. TrailRun and VirtualRun keep their own rows, so the run rows'
count, moving time and load add up to the run totals (distance can differ
by rounding). One sport can have several types, such as Swim and
OpenWaterSwim: add their rows for a sport total. Activities synced from Strava
(`source: "STRAVA"`) are left out of both sets: the API gives no data for
them (docs/api-notes.md, Strava stub spike). The spec's type enum lists 60 activity
types (`Activity.type` itself is a plain string), so the response has an
upper bound: every type in every `by_type` period is
about 39,500 characters with calories, under the response size budget. A full `by_type`
for last year to date as well measured 39,799 of 40,000, which is why that
period has `total` only. A range adds a fifth full `by_type` (over the budget
in that worst case), so when the response would pass the budget the text
lists types for the range only and says so; `structuredContent` keeps every
period's rows (about 29,900).

`get-running-recap` recaps one period: `period` (`month` or `year`, the current
one so far; year by default) or `oldest`/`newest` (at most 366 days; `newest`
defaults to today). Its rules live in `runningRecap.ts`:

- Totals and month rows come from `aggregateRunTotals` (`runTotals.ts`), the
  same function `get-athlete-stats` uses, so they are equal for the same dates.
  Month rows add up to the total; distance and climb are rounded per row, so
  their sums can differ by rounding.
- `previous` is the period before. Whole calendar months are compared with as
  many calendar months before them (a quarter with the quarter before, a year
  with the year before), any other range with the same number of days before
  it. A period that includes today is not finished (`finished: false`, "in
  progress" in the text) and is compared with the same number of days from the
  start of the period before, or all of it when that is shorter. This counts
  days, so after February in or after a leap year it can differ by one day from
  `last_year_to_date`, which matches the calendar date.
- Weeks are Monday to Sunday, from `aggregateWeeks`. Every number reads only
  days inside the period: a week across its edge counts its days inside, with
  `complete: false`, and a streak is cut at the edge. A streak of weeks needs
  one run in each week. The latest of equal streaks is given.
- A month with no runs is a row of zeros. Months after today are left out.
- Races are the runs marked as a race in intervals.icu. With runs and none
  marked, the text says so, and that an unmarked race is not counted.
- `load_missing` counts runs with no training load. The text says that the load
  is too low.
- `bests` reads the all-time curve, the period and the period before in one
  pace-curve request, matched to distances as `get-best-efforts` does.
  `all_time_best` compares with the curve of today. When that read fails,
  `bests` is null and `warnings` says why; the rest is still returned. A period
  with no runs makes no curve request.

It reads the activities in one client read (up to 2 windows for a year). The
answer is text only, with no card.

`get-fitness-trend` computes the classic CTL/ATL/TSB performance-management
chart two ways. Whole-body (default) reads CTL/ATL straight off
intervals.icu's own daily wellness record (`source: "intervals.icu"`),
never recomputed locally, so a custom CTL/ATL time constant configured on the
account is honoured automatically; a day with no recorded CTL/ATL is a gap,
not a zero-load day, and is left out of the series with a warning rather than
corrupting the numbers around it. The window ends today in the server's time
zone, or on `newest` (YYYY-MM-DD, today or earlier), and
`days` counts back from that day. `resolveWindowEnd` (`utils/localDate.ts`)
refuses a `newest` after today before any fetch: intervals.icu's wellness
rows after today hold its own projection from planned workouts, not records
(docs/api-notes.md). A `newest` equal to today is the same call as no
`newest`. A window that ends before today is a past block:
`period.ends_today` is false, there is no projection and no taper,
`projectDays`, `plannedLoads` and `targetDate` are ignored (`targetDate` is
not checked, and `plannedLoads` gets no warnings), and the first warning
says so. The text heads the last values "End of window" instead of
"Current", and names the 7-day change "7 days to DATE". `as_of` names the
most recent date CTL/ATL is actually known for in the window, which
projection and a solved taper are seeded from, and which can trail today
when wellness has not synced yet. In a past window a trailing day with no
wellness is reported only as a gap. `runOnly: true`
computes CTL/ATL locally from the daily sum of `icu_training_load` across
Run/TrailRun/VirtualRun activities only (`source: "computed"`), since
intervals.icu has no per-sport CTL/ATL: it fetches a `days + 150` day runway
that ends on the window's last day (today, or `newest`) and zero-seeds the
recurrence so the 42-day average has settled by the requested window, then
trims the displayed series back to it. Both paths
report `activity_types_included` (whole-body: the distinct types with
nonzero load in the window; run-only: the three run types), and whole-body
notes that some types (e.g. strength) may count toward fatigue (ATL) only,
per this athlete's intervals.icu settings. `projectDays` (default 0; 14 with
`calendarPlan`, as `view-fitness-trend` defaults; or when `plannedLoads` is
given and this is omitted, the days out to its latest date, capped at 60) projects TSB forward assuming rest, or `plannedLoads`
(`[{ date: YYYY-MM-DD, load }]`, dates after today; two entries on one date
add up; unlisted dates in the projection count as rest; an entry on or before
today, or beyond the projection, is ignored and counted in a warning) projects
with a specific plan instead. `calendarPlan: true` (whole-body, window
ending today) projects from the workouts planned on the athlete's intervals.icu
calendar: one wellness read extended to today plus `projectDays`, and its
future rows' `ctl`/`atl` are the projection as given, through `ctlAtlTsb`
and never `projectLoads` (the rows carry separate `ctlLoad` and `atlLoad`).
`projection_source` is then `"intervals.icu calendar"` (null otherwise), the
text labels the projection as intervals.icu's, and a day with no planned load
decays like rest. A second read, of the planned workouts from tomorrow to 14
days past the projection, finds the last planned day (a projected day with a
load counts too, whatever put it there). When the projection runs past it, a warning
names that day and says that later days count as rest; an empty calendar is
named as such. The plan ends at the first gap of more than 14 days, also when a
race or a workout comes later in the projection; the warning names that day, and
any later stretch with nothing planned. A
shorter gap is rest inside the plan. When the projection has nothing planned,
a first workout more than 2 days away does not make it a plan. `tsb_positive_date` is then null unless the plan itself
reaches TSB 0, and the warning and text give the later date as one that takes
rest. Another warning names planned days with no load, which count as rest.
If the calendar read fails, the projection stays and the last day with a load
stands in, worded as less certain, and a warning always says so. 

With `calendarPlan` and `plannedLoads` together (#618), the projection follows
the calendar up to its last planned day and `plannedLoads` after it, for the
usual case that only the next weeks are synced. The calendar part is the same
rows as without `plannedLoads`; the later part runs the recurrence from the
unrounded values of the last row. `planned_loads_after` is that day (null when
there is no hand-over), `projection_parts` gives the source of each day as date ranges (`calendar`,
`plannedLoads`, or `rest` after the last entry), and `tsb_positive_source` says
which part form turns positive in. An entry on a day that the calendar covers
is ignored, and a warning names it; a load that the calendar holds after a gap
of more than 14 days stays. With no synced workouts the result is the plain
`plannedLoads` projection. A warning says that the later part reads each load as
running load: an ATL-only load, such as strength, would raise fitness too much.
Without `projectDays` it runs to the latest `plannedLoads` date, at most 60 days.

`calendarPlan`
is ignored with a warning under `runOnly` or a past `newest` (and then sets
no 14-day default), makes no projection with an explicit `projectDays: 0`, and
leaves a `targetDate` taper rest-based. When wellness has not synced, the gap
warning says the calendar projection is intervals.icu's own rather than
assuming rest for the unsynced days. The app pair takes `calendarPlan` and
`plannedLoads` too (`projectionSource`, `calendarPlanEnd`, `restPositiveDate`,
`plannedLoadsAfter` and `tsbPositiveSource` in its payload). The `race-readiness` prompt asks for it alongside the taper.
`tsb_positive_date` (only with a projection) is today when TSB is already ≥ 0
today, and the text says "already positive today"; otherwise it is the first projected date TSB reaches 0 (on a calendar projection, only up to
the last planned day), or null. `targetDate`/`targetTsb`
solve a load taper landing on a target form. The plan holds the recent daily
load (the average of the last 28 days, read past the start of a shorter
`days` window) until the last 28 days, then solves a weekly step-down over those 28
days. `targetDate` must be a real
calendar date, after today, and at most 180 days ahead (`MAX_TAPER_DAYS`);
any other date is an error before any fetch, in this tool and in the app
pair. `bands` date the deep-fatigue, fresh and steep-ramp stretches. The
7-day CTL change (`trend.ctl_7d_delta` and the steep-ramp bands) also reads
the 7 days before the window, so it does not depend on where the window
starts; those days are never banded or listed in `daily`. A fresh
band starts at TSB +15 and holds until TSB drops below +12; fresh bands 2
days apart or less merge, and a fresh band needs 3 days unless it runs to the
last day. A band that runs to the last day has a present-tense reason ("now")
and is also in `flags`; a band that ended earlier has a past-tense reason.
A band that runs to the last day of a past window has a dated reason, not a
present-tense one: deep fatigue "… to DATE, the end of the window", fresh
"… on DATE, the end of the window", and a steep ramp "in the 7 days to
DATE". When wellness stops before the window's end, the reason calls that
day "the last day with data in the window". The band is still in `flags`.

**Form as a percentage of fitness (#512).** intervals.icu has an athlete
setting, "form as percent" (`icu_form_as_percent`), that shows form as
(CTL − ATL) × 100 / CTL in place of the absolute TSB. Every day in `daily`,
`projection`, the taper and `current` has `form_percent` (null when CTL is
0), and `form_display` is `percent` when the setting is on, else `absolute`.
`tsb` does not change. With the setting on, the text prints the percentage
beside TSB, and the deep-fatigue and fresh bands and flags use percent
limits: deep fatigue at or below -30% of fitness (the limit of
intervals.icu's "high risk" zone) for 5 days, fresh from +15% down to +12%.
A TSB of -14 at a CTL of 40 is -35% and is deep fatigue on that rule; -30 at
a CTL of 120 is -25% and is not. With the setting off, the bands are the
TSB bands above. `loadFormDisplay` (`formDisplay.ts`) reads the setting and
keeps it for an hour, so a change in intervals.icu shows within that time
and the tool makes one more request per hour, not one per call. The
fitness-trend chart still plots absolute TSB; its bands come from the
server, so they follow the same rule as the text.
`get-fitness-trend` and the
`view-fitness-trend`/`get-fitness-trend-data` MCP App pair (below) share one
loader (`loadFitnessTrend` in `loadFitnessTrend.ts`) for both the whole-body
and run-only paths, so the app's `runOnly: true` payload is built the same
way as the text tool's and the two can never disagree. The app's payload adds
`source`, `runOnly`, `activityTypesIncluded`, `warnings`, `endDate`
(the window's last day, so the app can show "already positive today"),
`endsToday` (false for a past window), and `ctl7dDelta`
(the same `ctlDelta` value as `trend.ctl_7d_delta`, by date, so the app's
narration and the text tool agree on a series with gaps) alongside the
series/projection/taper it already carried.

**Activities with no training load (#580).** intervals.icu can leave an
activity's `icu_training_load` empty. Every sum counts that as 0, so a hard
day reads like a rest day. `missingLoadWarnings` (`trainingLoad.ts`) puts it in
the `warnings` of `get-fitness-trend` and `get-training-load`, whole-body and
run-only. An activity should have a load when it is a run, or when
intervals.icu computed a pace, heart rate or power load for it
(`isLoadMissing`). The warning names the newest five (date, name, id, type and
those part loads), counts the rest, and says that the load totals, and ATL and
CTL from that date on, are too low. Other sports with no part load, such as a
walk or a strength session with no heart rate, are only counted, by type, in
one line. A load of 0 is a load, and Strava stubs are left out. Run-only also
reads the runs in the 150 days before the window, because its CTL is built
from them. Whole-body names only the window's activities. The warnings give no
cause and no repair, both unknown, and no other load is put in its place.
`activities_missing_load` in `get-fitness-trend` still counts every activity in
the window with no load, stubs included. The fitness-trend and training-load
cards print a shorter notice under the chart (`missingLoadCardNotes`), which
names the two newest and counts the rest; the training-load card also names
them in their week's panel. Both give the model the full warnings (`warnings`
and `missingLoad` in their payloads).
`get-activity` and `get-running-summary` print "training load missing" first on
the load line, by the same rule without the power load, which they do not read.

`compare-training-blocks` (#696) sets two blocks of the same length side by
side. `resolveBlocks` in `trainingBlocks.ts` finds the dates:

- `days` is rounded up to whole weeks. Weeks count back from each block's last
  day (`earlierEnd`, `laterEnd`), not from Monday, so the same week before each
  race stands side by side when the races are on different weekdays.
- `laterEnd` can be after today. Both blocks are then cut after the same number
  of days (`days_compared`, `finished: false`), today included. A cut week has
  `days` under 7 in both blocks.
- Blocks that share a day, swapped ends, and a later block that has not
  started are refused before any request.

It has no rule of its own for a number: totals are `aggregateRunTotals`'s, so
they agree with `get-athlete-stats` for the same dates; weeks, zones and
efficiency come from `aggregateWeeks` (given the block's own week start), long
runs from `longRunRows`, temperatures from
`compareTemperatures`. `ctl_start` is the day before the block, so it is what
the block started from. A CTL difference needs readings from the same day of each block, 2 days apart
at most. A warning gives the tops of zones 2 and 3 when they were not the same
in all runs, because they split easy, moderate and hard; another limit, such as
max HR, does not change the shares. The average long run leaves out marked races
and each block's last week: that week ends on race day, and an unmarked race
would count as a long run. Rep sessions stay in it, unlike in `long_run_trend`:
on a real block, the 28 to 30 km race-practice runs all read as rep sessions,
and leaving them out gave an average from 1 week of 5. Strava stubs have no data, so
they are left out of every number (as in `get-athlete-stats`) and counted in a
warning. Each block lists its newest 10 races at
most; `race_count` has them all. The tool gives differences and no verdict.

Checked read-only against a real account on 2026-12-29, with two finished
blocks and with one that ends in the future. A marathon there was not marked
as a race, so the `race` filter of `list-activities` missed it: the tool
description and the skill point at `minDistanceKm` instead.

`steady_runs` in `get-training-load` (#697, `steadyRunIntensity.ts`) names the
runs behind a week with too little easy time: each run with more than 50% of
its heart rate time above zone 2, largest share first, at most 15 (down to 5
when the response must shrink, before a week loses its details). Races and
rep sessions are left out, and so is a run whose zone times cover under half of
its moving time, a run with another zone count than the newest one, and one
whose heart rate the athlete marked to ignore; each is counted. The temperatures
come from one source, that of the long runs when they have one. The limit was checked on a real account
(2026-12-29, 75 runs): a limit of 20% listed all but the very easiest runs,
because even slow runs there had 25 to 40% above zone 2. Over 50% means that
the run was not mostly easy, which needs no other argument. Intent is not in
the data, so the text says so and draws no verdict. The daily brief does not
use this list.

`get-running-breaks` (#699, `runningBreaks.ts`) lists the breaks from running with a
day in the last 676 days by default (two list requests with the 56 days read before
them), and up to 3,650. A break that began before the period counts when it reaches
into it: with `days: 30` and a last run 45 days ago, the athlete is in a break.

- A break is `minDays` (10) or more days between two runs, or from the last run
  to yesterday: today is not over. Days before the first known run are no break,
  and a warning names that run when the period starts without one.
- The level before is the weekly average of the 28 days up to the last run. When
  another gap of 10 or more days ends in them (a fixed length, so that a larger
  `minDays` cannot hide it), when no run was found from before them, or when their
  runs have no distance, it is not a fair level: `before_note` says why,
  `return_status` is `no_level`, and no weeks are counted. On a real account the
  first break had 1.3 km a week before it, and the first week back would have
  "reached" that.
- `distance_unknown` counts the runs without a distance and the Strava stubs in the
  weeks before and after. `without_load` counts the other training with no load.
- A week and the level are compared at the 0.1 km that is shown.
- Weeks back count from the first run after the break. The level is back in the
  first week with that distance: one week, distance only. The weeks stop at today
  or at the last run before the next break.
- Other training counts every activity in the break that is not a run. A Strava
  stub in it is counted apart, because it can be a run.
- `wellness_notes` quotes comments and injury scores of 2 (Niggle) or more, from 14
  days before to 7 days after the last run, at most 4, scored days first. They are
  not read for a cause.

`get-training-load` reports weekly running volume (distance, time,
elevation, run count) and volume-spike warnings (`computeWeekWarnings` in
`trainingLoad.ts`, shared with the app feed below),
always from Run/TrailRun/VirtualRun activities regardless of `runOnly`. It
also reports weekly `load` (the sum of `icu_training_load` over the included
types) and `load_by_type`, plus the athlete's current CTL/ATL/TSB.
Whole-body (default) sums load across every activity type in the window and
reads CTL/ATL/TSB straight off intervals.icu's own wellness record (`source:
"intervals.icu"`, today or the most recent day with a recorded value; see
`get-fitness-trend` above for why that can trail today).
`runOnly: true` sums load over Run/TrailRun/VirtualRun only and computes
CTL/ATL/TSB locally the same way `get-fitness-trend`'s run-only path does,
through the shared `buildRunOnlyFitnessTrend` helper in `fitnessTrend.ts` and
its `days + 150` day zero-seeded runway, so the two tools can never disagree
(`source: "computed"`). `activity_types_included` names which types `load`
covers either way. The weekly timeline (`aggregateWeeks` in `trainingLoad.ts`,
also shared with the app feed below) runs from the first week with a run or
load to the current week: a strength-only week, or a whole-body window with no
runs at all, still gets a row, with run fields zeroed rather than the week
being dropped, and so does every week after the last activity, so a layoff
that is still going on shows as zero weeks. Weeks before the first activity
are left out, because they may be missing data (a new account, say). So weekly
and total load can never differ between this tool and the app feed for the
same activities. Weeks start Monday on each activity's own
local calendar date (`start_date_local`, as intervals.icu reports it, never
re-interpreted through the server's time zone) via `startOfWeekMonday` in
`utils/localDate.ts`, the same helper `get-athlete-stats` uses. Time is
reported both ways: `time_s` (seconds, matching `units.time`) and
`time_hours` (matching `units.time_hours`), per week and in `totals`.

Each week also carries `hr_zone_s` (run seconds per HR zone, zone 1 first)
and `intensity` (`easy_pct`, `moderate_pct`, `hard_pct`: zones 1-2, 3, 4+),
and `totals` carries the same for the window, all from the activity rows the
tool already reads, so the split costs no extra request. The rule is
`intensitySplit` in `packages/data`, which the activity-zones app imports
too. Zone seconds add up by index, so only runs recorded under the newest
run's zone count are summed; a run with no zone times or another count is
left out, and `totals.hr_zone_runs_left_out` and the text say how many. A
week with no run HR data reports `null`, not 0%. `long_run_km`,
`long_run_id` and `long_run_pct` name the week's longest run by distance and
its share of the week's run distance (null for a week with no run); the text
week line prints it with its date. The `weekly-review` prompt reads the long
runs from here instead of paging `list-activities`.

Each week also carries `efficiency` (m/min per beat, 3 decimals) and
`efficiency_runs`: the efficiency factor of its steady runs, from each run's
whole-run `gap` and `average_heartrate` through `speedEfficiencyFactor`
(`aerobicAnalysis.ts`), weighted by moving time (`pooledEfficiency` in
`trainingLoad.ts`). A steady run has 20 minutes or more of moving time and
is not a rep session, whose average HR mixes work and recovery. A rep
session (`isRepSession` in `repSession.ts`, also behind the `reps:` text of
`list-activities`) has more than one work interval in intervals.icu's
`interval_summary`, unless those are 1 km or 1 mile auto-laps: whole laps
that account for the run's distance (40 m per lap may be left over) and at
least 90% of its moving time, with no repeated shorter group and at most one
lap that is a warm-up or a float. Such a lap is over 1.25 times slower than the
fastest repeated group, unless the elapsed times show that it holds a stop, or
over 1.12 times slower with a heart rate at least 12% lower, on both sides of
that group. A steady run cut by walk breaks is not a rep session either: 8 or
more laps that cover at least 95% of the moving time, 2 or more of them under
60 s, at most a quarter in a repeated group and no group over 2. Recoveries are
not in the summary, so a session leaves more distance or time over, or shows
its warm-up as slow laps. In doubt a run is steady: 1 km reps with standing
rests and no warm-up, or with only slightly slower kilometres between them,
look the same as auto-laps in a list row. A session of 8 or more laps, warm-up
and cool-down included, looks like a broken-up run when nearly all differ in
time, 2 or more are under 60 s, and the rests are standing (not in the moving
time) or listed as laps. A run over
very uneven ground, with km times that differ by more than that, can still
read as reps. A week with none reports
`null`, not 0. `efficiency_trend` (`efficiencyTrend`) pools the earlier half
of the complete weeks with a steady run against the later half (an odd count
leaves the middle week out), null with fewer than 2 such weeks, and the text
prints it under the volume trend with its basis. Each half has
`temperature_c`, `temperature_source` and `temperature_runs`, the average of
its steady runs weighted by moving time, from the list rows
(`compareTemperatures`, `activityWeather.ts`). Both halves use one source,
because a change of source would look like a change in the weather. With no
source in both, `temperature_change_c` is null and `temperature_not_compared`
says why. `weather_note` is set above 5 °C: a warmer later half can hide a
gain, a cooler one can flatter it. An indoor run has no temperature, and
humidity is left out because it needs a FIT file per run. The efficiency
figures are never corrected. It is not
`get-aerobic-analysis`'s stream-based figure, which drops stops and the
warm-up; the training-load chart does not draw it yet.

Each week's `long_run` says how its longest run went (`longRunRows` in
`longRunProgress.ts`), from the same rows, so it costs no request: date, pace
and GAP as `get-running-summary` gives them, average heart rate, efficiency by
the weekly rule above, temperature, and the marks `race` (the intervals.icu
flag) and `rep_session` (`isRepSession`). Every temperature is from one source,
`long_run_temperature_source`, and a run without it has null.

`longRunDrift: true` adds `drift_pct`, the decoupling of
`streamAerobicAnalysis` on the gap basis, so it equals `get-aerobic-analysis`
with `basis: "gap"`. intervals.icu's own decoupling is never used, because it
does not name its basis. It reads the streams of 12 long runs at most
(`loadLongRunDrift` in `tools/_longRunDrift.ts`): the runs to compare first,
spread evenly over the block when there are more, then the newest others. It
also reads the sport settings once per run type, for the default warm-up and
cool-down. A run gets null and a `drift_note` when it has no streams, no heart
rate or no elevation data, has under 10 minutes left without the warm-up and
cool-down, is a rep session, or is over the limit. Any other failed read fails
the call.

`long_run_trend` (`longRunTrend`) sets the earlier half of the long runs
against the later half: average distance, pooled efficiency, average drift and
the temperature, with the same `weather_note` as the efficiency trend. Races,
rep sessions and the partial week's run are listed and marked but not compared,
an odd count leaves the middle run out (the text names its date), and fewer
than 2 runs give null. The
temperatures come only from the runs behind the change they may explain, which
`temperature_basis` names: the runs with a drift when drift is compared, else
those with an efficiency.

The window is whole weeks (`trainingLoadWindow` in `trainingLoad.ts`, shared
with the app feed): `days` rounded up to Monday-to-Sunday weeks in the
athlete's time zone, to the week that holds the window's last day (today, or
`newest`, below). By default the last week is the current week so far, so
`days: 28` reads 4 complete weeks and this week on every weekday, Sunday
included. `period` reports that window, and `period.days` is its length,
which can be up to 13 days more than the requested `days`. Only the last
week can be partial: the week in progress, which the text marks "in
progress, N of 7 days", or a week cut off at a past `newest` (below). The
partial week gets a line in `warnings` (#43). Averages, the trend and the
warnings read the weeks `selectRunWeeks` picks, the one call this tool and
the app feed both make, so their warnings cannot differ: every week from the
first week with a run to the last week, with zero-run weeks kept, those
after the last run included (a layoff is a real gap, even one that is still
going on), and weeks before the first run left out. Neither end depends on
load-only activities, so `runOnly` does not change which weeks the run
numbers read. Averages and the trend use its complete weeks only; with no
complete week yet, the averages are the partial week. The trend compares the distance of the last 2 complete weeks with the 2
before, and the text names the four weeks; when all four have no running
volume, it says so instead of reporting too little data.

`newest` (YYYY-MM-DD, today or earlier; a later date is an error before any
fetch) ends the window on a past date, and `days` counts back from it. The
last week read is the week holding `newest`. When `newest` is a past Sunday,
that week is complete and is one of the `days` weeks, so `days: 84` with a
Sunday reads exactly those 12 weeks. Any other past `newest` leaves its week
partial (Monday to `newest`): it is treated like the current week (left out
of the averages and the trend, flagged only on the volume it has), and the
text calls it "partial", not "in progress". Today's week is in progress even
on a Sunday, because today is not over. CTL/ATL/TSB are as of the window's
last day with data, the text heads them "End of window", and the first
warning says the window is a past block. `period.ends_today` is false for a past window.
A `newest` equal to today is the same call as no `newest`.

A warning fires when a week's distance is over 1.5 times the average of the
4 complete weeks before it: the acute:chronic ratio (#60). The reason gives
both distances, the ratio and how many weeks the average has. The average
needs at least 3 weeks, and an average of 0 km (4 weeks with no runs) gives
no ratio and no warning. The tool also reads the runs of the 4 weeks before
the window (`baselineStartDate` to `startDate` in `trainingLoadWindow`), so
the first weeks of the window have an average too. Those weeks are only the
baseline: they get no row, no total and no warning, and weeks before the
first run in them are left out, like the weeks before the first run in the
window. This is the only rule. A rise of over 30% on the week before used to
fire too, and it warned about a normal week after a recovery or taper week
(40 km after a 10 km week was "increased 300%"). Against the 4-week average
that week is 1.23. A separate "unusually high" rule (over 150% of the average
up to the week, and over 30 km) is gone as well: it flagged the same weeks a
second time. The 1.5 threshold is the top of the usual 1.3 to 1.5 caution
zone. The evidence for any ratio threshold is weak, so the reason says
"volume spike", not injury risk. The average never looks ahead, so a layoff
cannot make the weeks before it look high. The week in progress is never
part of an average, and it is flagged only on the volume it already has
("so far" in the reason). The run-only runway still counts `days + 150` days
back from the window's last day (today, or `newest`), so `current` matches
`get-fitness-trend`'s run-only value for the same `newest`; it already
covers the 4 baseline weeks.

`log-activity` adds one completed run (#604): `date`, `startTime` (HH:mm,
local), `distanceKm` and `movingTimeSec`, plus optional `type` (`Run`, the
default, `TrailRun` or `VirtualRun`), `name`, `description`, `rpe` and `feel`.
It writes no calendar event. These send nothing: a run that ends after now, a
pace outside 1:30 to 30:00 /km (most likely a unit slip), and a run that shares
time with an activity in a fresh list from two days before to the day it ends.
So does a start that a clock change skips. The overlap uses each activity's
elapsed time, and the error names the activity. The run's own length is its
moving time, which intervals.icu stores as the elapsed time too, so a long stop
is not seen. An activity with no stored time that started up to 6 hours before
cannot be checked, nor can one that overlaps only one reading of a start the
clock repeats: the form names it, and without a form the run is refused. A
client with form-mode elicitation always asks the athlete first; the form shows
the entry and says that intervals.icu can give the run the default shoe and add
its distance to that shoe, can compute a load from the pace, and that a later
sync of the same run can be a duplicate. A decline or no answer sends nothing and answers
with `logged: false` and `activity: null`. Then it sends one unretried `POST`,
re-reads the activity and reports what was stored: the gear by name,
`training_load` (null, with a warning, when there is none), and a warning for
each value that differs from the entry. A timeout, 5xx or network fault says
the run may already exist and points at `list-activities`, twice, a minute
apart, because that read is cached for a minute; a failed re-read gives the new
id. Both say not to send it again. The server cannot delete an activity.

`update-activity` changes an activity's name, description, gear, RPE
(`icu_rpe`), feel, race mark or tags. It always does a fresh read first (bypassing the
cache), writes only the fields that differ from the current value in a
single PUT, never retried even on a 5xx, then does a fresh re-read and
reports `changes: [{ field, before, after }]` for exactly the fields that
were sent. `descriptionMode` is `replace` (overwrites) or `append` (keeps
the existing text and adds the new text below it, separated by a blank
line). With no mode it replaces, but only when no existing text is lost:
the activity has no description (or only whitespace), or the new text
already contains it (compared trimmed) with no letter or digit glued to
either end, so an existing "ok" is not kept by "broke". Otherwise the call fails before
the gear check and sends no PUT. The error gives the existing
description's length and first 120 characters, and asks for `append` or
`replace`. When an explicit `replace` drops existing text, the text reply
also quotes the removed text (length and first 120 characters), because
some hosts drop `structuredContent`, where `changes[].before` has it in
full. When the client advertised form-mode elicitation, an explicit
`replace` that would drop text first asks the host to confirm it: the call
returns an `input_required` result whose form quotes the current and new
description (up to 1,500 characters each) and any other field the write
changes, and the PUT goes out only when the retried call carries an accept
for that same change. A decline or no answer sends nothing and answers with
"was not updated", `changes: []` and a warning that says which (docs/architecture.md, "Confirming a
replace through the host"). `gearId` is validated against `list-gear`: an unknown id fails
and lists the available gear ids and names; a retired gear id is accepted
with a warning. `gear_name` names the gear the re-read activity shows on
every write, from that fresh gear list when `gearId` was sent, else from
get-activity's cached read (a failed read leaves it null and never fails
the write). A gear change in `changes` adds `before_name` and `after_name`,
and the text says `gear to "Name" [id] (was "Old name" [id])`. Gear can be switched but not cleared; intervals.icu ignores
a null gear id (docs/api-notes.md). Name, description, and RPE writes were
live-verified 2026-09-25 (docs/api-notes.md); `feel` is 1 to 5 on
intervals.icu's scale, 1 the strongest feeling and 5 the weakest (verified
2026-09-26 in the intervals.icu web UI, docs/api-notes.md). `race` (#616) sets or removes
intervals.icu's race mark, which `get-race-prediction` counts twice and
`get-best-efforts` labels. A write of `tags` replaces the whole list, so
`addTags` and `removeTags` build it from the fresh read (`composeTags`) and keep
every other tag; a leading `#` is dropped, and case counts. A tag to remove that
is not there is named in a warning. `changes` gives both as text. When the
re-read shows another distance, moving time or training load, a warning says
that intervals.icu analysed the activity again. A
request with nothing left to change after diffing against the
current activity reports "no change" and sends no PUT. Any field whose
re-read value does not match what was sent (e.g. gear not applied) adds a
warning rather than failing the call.

`update-wellness` logs the subjective wellness scores and comments for one
day: `soreness`, `fatigue`, `stress` (1 low to 4 extreme), `mood` (1 great to
4 grumpy), `motivation` (1 extreme to 4 low), `injury` (1 none, 2 niggle, 3
poor, 4 injured), `sleepQuality` (1 great to 4 poor), and `comments`. `null`
clears a score (sent as `-1`, as the web app does). `date` defaults to today
in the server's time zone; a date after today is refused before any request.
It follows `update-activity`'s pattern: a fresh read of
`GET /athlete/{id}/wellness/{date}` (a day with no record reads as all
null), a single unretried `PUT` of only the fields that differ, a fresh
re-read, `changes: [{ field, before, after }]` under get-wellness's field
names, and a warning for any value the re-read does not show.
`commentsMode` works as `descriptionMode` does: with no mode, comments that
would drop the day's comments are refused with no PUT, an explicit
`replace` quotes the removed text, and a client with form-mode elicitation
confirms a `replace` that drops comments first, as `update-activity` does. It never sends `locked` or a device field
(HRV, resting HR, sleep time, weight, readiness). A day the athlete locked in
intervals.icu stops API changes, so a value it did not take gets a warning
that names the lock. `structuredContent.day` is the re-read day in
get-wellness's shape. A timeout, 5xx, or failure after the PUT says the
update may already be applied and points at `get-wellness`.

`update-gear` makes one change per call, chosen by exactly one of `retired`
(`true` retires the item today in the server's time zone, `false` puts it
back in use), `addReminderKm` (with optional `reminderName`, default the
distance such as `700 km`), or `resetReminderId`. It reads the gear list
fresh (`skipCache`), so an unknown `gearId` fails with the available ids and
an unknown reminder id with the item's reminders; a reminder with the same
name and distance as an existing one is refused, so a repeated call adds no
duplicate; retiring retired gear (or the reverse) reports "no change". A retirement,
from a client with form-mode elicitation, first asks the host to confirm it,
naming the item, its distance and activity count and the date; a decline
or no answer sends nothing and answers with `changes: []` and a warning (#530). Putting
gear back in use and the reminder changes never ask. Then
it sends one unretried write (`PUT /gear/{gearId}` with `retired`,
`POST /gear/{gearId}/reminder`, or `PUT .../reminder/{id}?reset=true`), re-reads
the list, and echoes `changes` with `action` and the re-read `gear` in
list-gear's shape. The reply shows how much usage intervals.icu already
counts toward a new reminder. intervals.icu stores a reminder's `last_reset`
as the start of the local day, so a second reset on one day does not change
it: a reset counts as confirmed when `last_reset` changes or
`distance_used` drops, and when `last_reset` already shows today with no
usage counted, the reply says the re-read cannot show the reset rather than
warning. The gear list is invalidated after every
write, so get-activity's gear names stay current. Ambiguous outcomes say so
and point at `list-gear`.

A 2025-era client (no request envelope) does not get the write tools: its
`tools/list` leaves `log-activity`, `update-activity`, `update-wellness` and
`update-gear` out, and a call returns an `isError` result that asks for a client that
speaks 2026-07-28. Every tool not annotated read-only gets the same
treatment (docs/architecture.md#runtime-and-transport).

## Activity ids

Every activity-id input except `update-activity`'s accepts either a numeric id
(from `list-activities`, e.g. `"i189807578"`) or the special value `"latest"`,
including both ids of compare-activities and the app tools. The `"latest"` value
means the newest Run, TrailRun, or VirtualRun in the last 366 days. It is
resolved once per call by `resolveLatestIds` (`latestActivity.ts`) in
`dispatchToolCall` after validation, walking 31-day windows newest first and
stopping at the first run, from cached `listActivities` reads. If no run is found,
the tool returns an `isError` result naming the fix. `update-activity` cannot use
`"latest"` because a write must name its specific target; it validates against
digits only. The result's `_meta["intervals-mcp/resolvedArgs"]` carries the
ids a `"latest"` resolved to (`id`, or `activityId1`/`activityId2`); the apps
pin their arguments to it (docs/mcp-apps.md).

## Visualization tools

Each `view-*` MCP App has an app-only `get-*-data` companion that fetches what
the UI renders. `view-compare-activities`/`get-compare-activities-data`,
`view-activity-zones`/`get-activity-zones-data`,
`view-fitness-trend`/`get-fitness-trend-data`,
`view-training-load`/`get-training-load-data`, `view-activity-chart`/
`get-activity-streams-raw`, `view-cadence-trends`/`get-cadence-trend-data`,
`view-route-map`/`get-route-map-data` and
`view-route-suggestions`/`get-route-suggestions-data`,
`view-run-heatmap`/`get-run-heatmap-data` and
`view-wellness`/`get-wellness-trend-data` are all ported to intervals.icu.

App tool inputs follow the one scheme (docs/architecture.md, Input validation):
`id` for a single activity (`view-activity-chart`, `view-route-map`,
`view-activity-zones` and their feeds), `activityId1`/`activityId2` for
`view-compare-activities` and `get-compare-activities-data`, and `days` (7-728,
default 42) for `view-cadence-trends` and `get-cadence-trend-data`.
`view-training-load`, `view-fitness-trend` and their feeds take `days` and an
optional `newest`, the same field as the text tool. The old
`activity_id`, `activity_id_1`/`activity_id_2` and `weeks` are still accepted
through the alias layer, and so are `endDate`, `end_date`, `asOf` and `as_of`
for `newest`. `view-wellness` and its feed take get-wellness's `oldest` and
`newest`, with `oldest` defaulting to 29 days before `newest` (a 30-day chart).
`view-run-heatmap` and its feed take `oldest`, `newest` (at most 3,660 days,
default the last 365) and `activityType` (`Run` or `TrailRun`; every run type
without it).

| Tool | Description |
| ---- | ----------- |
| `view-activity-chart` | Interactive chart with selectable panels, one each for HR, power, pace, altitude, cadence, grade, and running dynamics, on a shared time or distance axis; interval bands; km splits for a run and reps for an interval session (MCP App) |
| `get-activity-streams-raw` | Downsampled per-sample streams plus interval bands, and a run's km splits, for the activity chart UI (app-only) |
| `get-activity-reps-data` | get-interval-analysis's result as JSON for the chart's Reps view (app-only) |
| `view-cadence-trends` | Interactive cadence trends: cadence over time, by pace with a row for each pace zone, and chosen runs compared (MCP App) |
| `get-cadence-trend-data` | Summary cadence/pace data for the cadence trends UI (app-only) |
| `view-route-map` | Interactive map of an activity's GPS track or a stored route's version (`route_id`), fit to bounds with start/finish markers; optional distance-anchored waypoints and stretches, `compare_to_version`, and edits on the map that call `amend-route` (MCP App) |
| `get-route-map-data` | `[lat, lng]` coordinates from the activity's latlng stream plus index-aligned metric streams and WORK-interval end markers for the route map UI; for a `route_id`, the version's sections, via points, km markers and a compared version (app-only) |
| `view-route-suggestions` | Map of one planned run's suggested routes: a picker over past and generated routes (at most 3, labels carry the score), an elevation strip and any hill for repeats marked; takes `suggest-run-route`'s arguments except `days` (MCP App) |
| `get-route-suggestions-data` | One planned run's candidate routes as route-map payloads (coordinates, distance and altitude streams, hill and via markers, and the text's numbers per candidate) for the suggestion mode of the route-map UI; an argument error comes back as a message payload, not an error (app-only) |
| `view-run-heatmap` | Map of everywhere the athlete ran in a range: each line coloured by how many runs used it, saved corridors outlined, opening on the most-run area; a tap on a line gives its number of runs and the latest one. The result gives runs, runs without GPS, kilometres of different lines and up to 5 most-run places, never the lines. A client without MCP Apps gets a picture. See [Run heatmap](#run-heatmap) (MCP App) |
| `get-run-heatmap-data` | The heatmap's lines as packed integer deltas with a number of runs and a latest run each, the saved corridors, the opening area and the places, at most 250,000 characters of lines (app-only) |
| `view-training-load` | Weekly running-volume bars with a rolling trend line and volume-spike warning weeks, weekly load as stacked bars in a second panel (runs, then other sports), and a panel for the chosen week (its runs, easy/moderate/hard split and warning reasons). The stats are this week, the weekly average, the longest run and the easy time; fitness, fatigue and form are in the text and in `view-fitness-trend`, not on this card. `runOnly` picks the scope load and CTL/ATL/TSB cover, and a Whole body/Runs only toggle in the card switches it, caching each side; `newest` ends the chart on a past date, and a past partial week is labelled partial. Its text adds a `Scope:` line (whole-body with the activity types, or run-only, and where CTL/ATL came from) and a `Current (as of DATE): CTL x / ATL y / TSB +z` line when fitness is known (`End of window` and a `Past window:` line for a past window); its `Load:` total is the payload's `totals.load` (MCP App) |
| `get-training-load-data` | Per-week volume, trend value, warning flags, weekly load, and current CTL/ATL/TSB for the training-load UI; `runOnly` (default false) switches load and CTL/ATL/TSB between whole-body and run-only, while volume and spike warnings stay run-based (app-only) |
| `view-compare-activities` | Two activities compared: for two runs with per-km rows, one bar per km toward the faster run with the time and HR difference (By km, shown first); an overlay of their streams on a shared distance/time axis; and a table of the totals with the change (MCP App) |
| `get-compare-activities-data` | Aggregate comparison (summaries, activity2−activity1 differences, efficiency) for the compare-activities UI (app-only) |
| `view-activity-zones` | Time-in-zone bar chart for one activity's HR zones and, for a run, pace zones (GAP when the activity uses it), with an easy/moderate/hard split (power zones dropped for now; see docs/api-notes.md) (MCP App) |
| `get-activity-zones-data` | Per-zone time distributions (bucket bounds, seconds, percentages) for the activity-zones UI (app-only) |
| `view-fitness-trend` | CTL/ATL/TSB over time with shaded fatigue/freshness/ramp bands and a dashed taper plan, calendar plan projection (`calendarPlan`), `plannedLoads` or rest projection past today; a Whole body/Runs only toggle switches scope, caching each side; `newest` charts a past block with no projection (MCP App) |
| `get-fitness-trend-data` | Per-day CTL/ATL/TSB, the projection, the solved taper, and the dated warning bands for the fitness-trend UI; `runOnly` switches between whole-body (intervals.icu wellness) and run-only (computed) (app-only) |
| `view-wellness` | HRV, resting HR and sleep, one panel each on a shared date axis, with a gap on a day with no record and the athlete's usual range shaded; weekly averages past 90 days, as get-wellness. Publishes get-wellness's `outputSchema`, and its `structuredContent` is get-wellness's for the same range (MCP App) |
| `get-wellness-trend-data` | get-wellness's days (or weeks) for the range, laid on every calendar day or Monday-start week with nulls where nothing was recorded; HRV is one measure (rMSSD, or SDNN when more days carry it); the usual range of each measure on daily rows (app-only) |

Every `view-*` result carries the chart's data, so the model has the numbers
in the same call whether or not the athlete sees the chart. Only its first
line depends on the client (`viewHeader`, `clientCapabilities.ts`):

- A client whose request capabilities advertise `io.modelcontextprotocol/ui`
  with `text/html;profile=mcp-app` (`clientSupportsMcpApps`) reads
  `Interactive <kind> shown.`
- Any other client, and a call with no client information, reads `This
  client did not report MCP Apps support, so the interactive <kind> may not
  show.` It never says "cannot display": the Claude app renders the card for
  a cloud agent session whose client does not advertise the extension
  (docs/architecture.md, Telemetry), so that text was wrong there.

The 2026-07-28 revision has no `initialize`: the capabilities come in every
request's envelope, and the server reads them there. A 2025-era request has
none on `tools/call`, because the server serves that era statelessly.

Then the data:

- A view with a text twin runs the twin in the same call, with the view's own
  arguments, and gives `The same data from <twin> follows.`, a blank line and
  the twin's text. The view's defaults reach the twin, so
  `view-fitness-trend`'s text projects 14 days (with `plannedLoads` and no
  `projectDays`, to the latest of their dates, at most 60 days) and
  `view-training-load`'s covers 84 days, as the charts do. The twin's `structuredContent` is not
  passed on, since those views have no `outputSchema`; `view-wellness` is the
  exception (`structured` on its `ViewText`): it publishes get-wellness's
  `outputSchema` and passes its `structuredContent` on. Its twin reads the
  view's resolved range, so the default 30 days reach get-wellness too, and
  a failed twin is the view's error (`failsWithTwin`), as the data is the
  same read.
- `view-route-map` keeps its own lines ahead of its twin's text (`Its data
  follows, then the text of get-hill-analysis.`): the distance, the
  elevation gain and each waypoint with its km, label and kind, which only
  the view has, then get-hill-analysis' climbs. With a `route_id` it has no
  twin: its lines are the version, the sections with their km, the via
  points, the change from `compare_to_version`, the pins (moved or
  uncertain ones as warnings) and the sections with an estimated value
  (`storedRouteMapLines`).
- To a client that did not report MCP Apps, `view-route-map` also attaches
  a PNG of the map (`renderRoutePicture`, `mapTiles.ts`, and
  `renderRoutePng`, `staticMap.ts`: 640 x 480, no text; sections in named
  colours with a white casing, km dots, via points, pins, start and
  finish, a compared version in grey and the changed part in yellow), on
  basemap tiles (OpenStreetMap's by default, `STATIC_MAP_TILE_URL`) faded
  30 % toward white, at the closest whole zoom that fits (at most 18). Its
  text names the colours, the tiles' attribution ("on a map, ©
  OpenStreetMap contributors"), and points to `export-route` for the
  geometry. When a tile fails, or the basemap is off, the picture is on a
  plain grid and the text says "no basemap" and why; a tile never fails
  the call. Images and files ride in the result's `attachments`,
  which the `tools/call` handler appends to `content`; the text logic above
  reads text blocks only.
- `view-run-heatmap` attaches a picture in the same way
  (`renderHeatmapPicture`, `renderHeatmapPng`): the most-run area, one
  colour scale, saved corridors with a teal outline.
- `view-cadence-trends` has no twin; its own lines are the data
  (`cadenceTrendLines`, `cadenceTrendData.ts`): each run's date, name,
  id, distance, pace and cadence (the 60 newest, with a count of the rest), the
  cadence of each pace zone (runs, mean, range; the zones are the Run sport
  settings' pace zones, else fixed 4:00/4:30/5:30 /km zones, and the
  heading says which), and the cadence-against-
  pace slope with what it means ("cadence rises 10.6 spm for each 1:00 /km
  faster"). The zones and the slope come from `computeZoneStats` and
  `cadencePaceRegression` in `@intervals-mcp/data`, the functions the app's
  By pace view draws, so the text and the chart agree. The pace is
  distance over moving time, as every activity pace.
- A view with no twin, or whose twin returns `isError`, gives `Its data
  follows.` and its own summary, and ends with `For detail, call <footer>.`
  when that summary is not the whole of the data. The twin's failure does
  not make the view's result an error.

`viewResult` in `server.ts` makes this choice for every view. A test checks
that every tool a footer or twin names is advertised. The rest of the text
never mentions on-screen UI to a client that did not advertise MCP Apps:
`view-route-map` says "No GPS track is recorded for this activity." rather
than calling the map empty, and lists waypoints without the map legend.

| Tool | Chart kind | Text twin | Footer when the twin fails |
| ---- | ---------- | --------- | -------------------------- |
| `view-activity-chart` | `activity chart` | `get-split-analysis`, or `get-interval-analysis` with `view: "reps"` (Run, TrailRun, VirtualRun with streams) | `get-activity-streams` (`get-activity` when the activity has no streams) |
| `view-cadence-trends` | `cadence trends chart` | none: its lines are the data | none |
| `view-training-load` | `training load chart` | `get-training-load` | `get-training-load with the same arguments` |
| `view-fitness-trend` | `fitness trend chart` | `get-fitness-trend` | `get-fitness-trend with the same arguments` |
| `view-activity-zones` | `zone distribution chart` | `get-activity-zones` | `get-activity-zones` |
| `view-route-map` | `route map` | `get-hill-analysis`, after its own lines | `get-activity` |
| `view-route-suggestions` | `route suggestions map` | `suggest-run-route` | `suggest-run-route` |
| `view-run-heatmap` | `run heatmap` | none: its lines are the data | none |
| `view-compare-activities` | `activity comparison` | `compare-activities` | `compare-activities` |
| `view-wellness` | `wellness trend chart` | `get-wellness` | none: the twin's error is the view's |

### Run heatmap

`view-run-heatmap` (#605, `runHeatmap.ts`) counts runs on shared lines:

- A run counts once on a line, however often it laps it or in which
  direction. The number under a tap, the colour and the legend are the same
  number.
- Treadmill, manual and virtual runs and runs with no recorded track are left
  out and counted (`no_gps`).
- With `TRACK_INDEX` on, every run in the range is drawn. Off, or while the
  index is still filling, the newest 40 runs without a stored track are read
  from intervals.icu. The rest are counted in `not_drawn`, `from` is the date
  of the oldest run drawn, and a warning says that the map is not the whole
  range and how to get it, or to ask again later. A range of 40 runs or fewer is complete without
  the index.
- Places are at least 1 km apart, on lines that at least 2 runs used, and
  named from the OpenStreetMap index when there is one.
- A list of streets never run is out of scope.

Every `*-data` app-only tool reads intervals.icu streams through
`loadIntervalsStreams` (see docs/architecture.md#streams) and downsamples to
about 1,000 points for the chart and route-map payloads. The values are then
rounded with `STREAM_DECIMALS` (`streamPrecision.ts`): at most 2 decimals,
cadence one (strides/min), route-map coordinates 5. The gap-free axes
(time, distance, and route-map lat/lng) are filled before downsampling so
every downstream lookup stays valid; every other metric keeps `null` samples
as `null` (a heart-rate dropout, which intervals.icu sends as 0, is `null`
too), and the chart draws a gap rather than a fabricated zero or spike.
This matters most for the running-dynamics panels (stance time, vertical
oscillation/ratio, step length), which have interior gaps mid-run, not just
leading/trailing ones (see docs/api-notes.md). `get-cadence-trend-data`
leaves runs with no recorded cadence out of its run list rather than
plotting them at zero.

## Prompts

Reusable multi-step workflows a host can offer as slash commands or starters.

| Prompt | Arguments | What it does |
| ------ | --------- | ------------ |
| `weekly-review` | `weeks` (optional, 1-52, default 4) | Reviews recent training (load trend, key workouts across the whole window, shoe use, planned against done over at most the last 4 weeks, cadence patterns), ending with focus points that fit the next 7 days' sessions |
| `workout-briefing` | `date` (optional, today to 13 days ahead, default today) | Before a run: the planned session with its targets, recovery, form, the last session with the same reps, one caution and one cue. Reads only |
| `after-run-check-in` | `said` (optional, how it felt in the athlete's words) | Finds the newest run, turns the words into RPE, feel and wellness scores, reads them back in one sentence and makes both writes on one yes. Never writes to a run that is not from today unless the athlete names it |
| `annotate-last-run` | `id` (optional, defaults to the newest Run, TrailRun or VirtualRun; `activity_id` still accepted) | Analyses a run and appends a short coaching note to its activity description. Confirms before writing |
| `race-readiness` | `raceDate` (required, after today, at most 180 days ahead), `distance` (optional), `targetTsb` (optional, default 10) | Race-day form, the taper that lands on it and the form the calendar plan reaches, predicted time, last 7 days of recovery, recent load; ends with a ready / nearly / not-yet verdict |
| `run-debrief` | `id` (optional, defaults to the newest run) | The run summary with its plan, then the one analysis that fits the session (intervals with `findSimilar`, splits, hills or aerobic), plus that day's wellness (and the day before, with food and fluid, for a long run or a late fade) |
| `recap` | `period` (optional: `month`, `year`, `YYYY-MM` or `YYYY`; default `year`) | The recap of that month or year, then the summary of at most 2 standout runs |
| `injury-check` | none | Volume-spike warnings, the 4-week HRV and resting-HR trend, form flags, 56 days of shoe use (the athlete's gear reminders first) and, for a sore spot, its earlier episodes; ends with a risk read and what to change, not a diagnosis |

In Claude Desktop and Claude Code these appear in the prompt picker once the
server is connected. `annotate-last-run` and `after-run-check-in` use write tools
(`update-activity`, and `update-wellness` for the check-in), so a client needs to
grant them before the prompt can write.

A bad argument (`weeks: 100`, a past `raceDate`, an unknown distance) is
rejected with Invalid Params (-32602) naming the fix, rather than rendering a
workflow the tools would then refuse. The server advertises `completions`:
`completion/complete` suggests race distances and `targetTsb` values for
`race-readiness`, review lengths for `weekly-review` and `month` or `year` for
`recap`. Activity ids get no
suggestions, because a completion is a bare value with no label and each
keystroke would cost an intervals.icu request.

## Skills

Instructions the model loads only when a task needs them, served over MCP
with the `io.modelcontextprotocol/skills` extension (SEP-2640, #527). Each
skill is a folder under `apps/server/skills/`: a `SKILL.md` whose
frontmatter `description` says when to load it, plus Markdown references it
links to relatively.

| Skill | Load it when | Files |
| ----- | ------------ | ----- |
| `reading-intervals-data` | The basics behind any answer: activity ids, input names, units, which view tool opens a chart and how to change an open one, gaps in charts, pacing and cache delays | `SKILL.md`, `references/units.md`, `references/caching.md` |
| `run-analysis` | One activity or two compared: which tool first, which analysis fits the session, moving time, zone bounds, other sports, weather, similar sessions, efforts on a saved corridor | `SKILL.md` |
| `fitness-and-racing` | Fitness, fatigue and form, training load, totals, a recap of a month or a year, best efforts, race predictions, tapers, zones and thresholds, recovery, whether to run hard today, the best time to run from the forecast; the briefing before a workout, the weekly review, race readiness and injury check; whole-body versus run-only | `SKILL.md` |
| `route-planning` | Where to run, and building, changing, saving, mapping or exporting a route | `SKILL.md` |
| `activity-writes` | Before `log-activity`, `update-activity`, `update-wellness` or `update-gear`: adding a missed run, the after-run check-in, confirming a change, keeping existing text, retrying after an ambiguous write | `SKILL.md`, `references/wellness-scores.md` |
| `scheduled-messages` | A message without asking each time: three task texts (morning brief, after-run debrief, Sunday review) that work with no skill loaded, and how to set the task up so that it only reads | `SKILL.md` |

The skills are the one home of the long-form guide (#528).
docs/Intervals_MCP_Server.md, for clients without skills, is generated from
them: `capabilityReference.test.ts` renders it and fails when the committed
file differs. After a skill changes, run
`UPDATE_CAPABILITY_REFERENCE=1 bunx vitest run src/capabilityReference.test.ts`
in `apps/server` and commit the file. A new skill also needs a place in that
test's `SKILL_ORDER`.

The prompts keep their own step lists, because each one builds its steps from
its arguments (dates, distance, number of weeks). The skills hold the general
rules for the same workflows and name each prompt; `skills.test.ts` fails
when a prompt is named in no skill.

- Only a 2026-07-28 client sees them: `server/discover` declares the
  extension, `skills/list` and `skills/get` answer, and `resources/read`
  serves the `skill://<name>/<file>` URIs. A 2025-era client gets none of
  this.
- Claude Code loads them from v2.1.331, and from v2.1.347 for a claude.ai
  connector: in the terminal, VS Code, local Desktop sessions, and cloud
  sessions started at claude.ai/code or in the Desktop or mobile app (seen in
  one on 2026-12-29). It does not load them in scheduled tasks, claude.ai
  project threads, cloud sessions started with `claude --cloud` or from Slack,
  `claude -p`, GitHub Actions or the Agent SDK
  (<https://code.claude.com/docs/en/mcp>, read 2026-12-30). It names a skill
  `/<server>:<skill>`; for a claude.ai connector the terminal shows
  `/claude_ai_<server>:<skill>`. On claude.ai, Claude loads a skill when the
  conversation needs it.
- The host approves a skill by its files, so a deploy that changes a skill's
  files asks the user to approve it again. Nothing in the frontmatter grants
  tools (`allowed-tools` is not used): a skill uses the tools the client
  already allows.
- Limits, checked at startup (`skills.ts`): at most 100 skills, 100 KB per
  file and 400 KB per skill (our own limits, so that a skill stays short;
  Claude Code allows 16 MiB per skill), Markdown files only, and
  a folder name equal to the frontmatter `name`. A skill that breaks one
  stops the server before it listens.
- A skill that names a tool must name one that exists
  (`server.integration.test.ts`).

## Tool permissions

Every tool declares MCP annotations so a host can tell reads from writes. The
read tools set `readOnlyHint: true` and `destructiveHint: false`, which is
the combination clients use to offer a durable "always allow". Four tools
are writes and are expected to keep asking:

| Tool | Why it asks |
| ---- | ----------- |
| `log-activity` | Adds an activity; a repeat can add a duplicate |
| `update-activity` | Overwrites an existing activity's fields |
| `update-wellness` | Overwrites a day's wellness scores and comments |
| `update-gear` | Retires gear or changes its reminders |

No tool sets `anthropic/requiresUserInteraction`, so nothing opts out of
"always allow" on purpose.

If a client re-prompts for read tools after you granted them, check whether the
server was upgraded to a version that renamed a tool or changed its input
schema — permission grants are stored per tool identity, so that drops the
grant. Releases that do this say so in the changelog. Beyond that, permission
persistence lives in the client, not in this server; connector-level and
per-tool settings are both worth checking, since granting at the connector
level does not always write through to every tool.

## Example requests

These examples assume you already have an activity id to pass to a tool.

**Activity writing**

- "Update the title of activity 12345678 to 'Morning Threshold'"
- "Add a note to my last ride: 'Felt strong on the climbs'"
- "Log today: legs sore, tired, left calf tight"
- "Remind me at 700 km on the new pair"
- "Retire my old daily trainers"

**Analysis and visualization**

- "Show me the HR zone breakdown for activity 12345678"
- "Compare my two long runs from last week"
- "Show me the cadence trends for my last 10 runs"
- "View the route map for my last ride"
- "Was that my fastest time on the river path?"

**Today**

- "Should I run hard today?"
- "What have I got today, and am I fresh enough for it?"

**Weather**

- "When should I run tomorrow to beat the heat?"
- "Will it rain on Sunday's long run?"

**Zones and thresholds**

- "What are my heart rate zones? Is 150 bpm zone 2 for me?"
- "Is my LTHR out of date?"

**Stats**

- "What are my running stats for this year?"
- "How was my year of running, and what was my biggest month?"
- "How does this month compare with last month?"
- "How many strength sessions have I done this month?"
- "How far have I swum this year?"

**Training analysis**

- "Break down the intervals in activity 12345678 — did I fade across the reps?"
- "How much did the climbs cost me on Sunday's long run?"
- "Did I positive-split Sunday's long run, or was that just the hills?"
- "What was my fastest 5K inside Sunday's half marathon, and where did it start?"
- "Am I fresh enough to race this weekend? Check my CTL, ATL, and TSB"
- "My race is on 13 September — what should the next three weeks look like so I arrive at TSB +10?"
- "Did I decouple on that marathon-pace effort?"
- "Am I getting faster at my 1 km repeats?"
