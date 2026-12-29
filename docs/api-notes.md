# intervals.icu API notes

Contract: `docs/intervals-openapi.json`, from `https://intervals.icu/api/v1/docs` (refresh with the curl in docs/development.md). Record anything the spec does not say here, with the date and how it was verified.

## Auth
- HTTP Basic. Username is the literal `API_KEY`, password is the personal key (`securitySchemes.APIKey`). A bearer scheme exists for OAuth apps; not used.
- Athlete path id `0` means the key's own athlete (`INTERVALS_ATHLETE_ID` default).
- Send a descriptive `User-Agent` (`intervals-mcp/<version> (+https://github.com/ljcl/intervals-mcp)`); some clients meet a Cloudflare challenge without one.

## Base URL and ids
- Base: `https://intervals.icu/api/v1`.
- Activity ids are strings such as `i12345678`. Pass through unchanged.
- `/activity/{id}` is global, not athlete-scoped. Resolve gear against the activity's own `athlete_id`.
- The singular `/event/` route 404s; events use `/athlete/{id}/events/{eventId}` (not used). `GET /athlete/{id}/events?oldest&newest&category=WORKOUT` is read by get-planned-workouts, by route suggestions, and by `calendarPlan` in get-fitness-trend, for the last planned day (verified 2026-11-03: `id`, `start_date_local`, `type`, `name`, `description`, `distance` m, `moving_time` s; `distance` can disagree with the name). A completed planned workout carries `paired_activity_id` (the activity id, `"i206456178"`), null until then, and the activity carries the matching `paired_event_id`; an unplanned activity has null (verified 2026-11-09 on seven completed and four open planned runs). Route suggestions leave out an event with `paired_activity_id` set. Never written: RunFun owns the plan.
- Planned workout steps (read-only check, 2026-12-22). A `WORKOUT` event also carries `icu_training_load` (planned load) and `workout_doc`, which has no schema in the spec. `workout_doc.steps[]` has `duration` (s), `distance` (m), `intensity` (`warmup`, `active`, `interval`, `recovery`, `cooldown`), an optional `text`, `warmup`/`cooldown` flags and `until_lap_press`; a repeat is `{ reps, steps }`. Targets seen: `pace: { start, end, units: "secs/km" }` and `hr: { start, end, units: "%lthr" }`. Most planned runs had no target on any step and stated it in `description`. `resolve=true` adds `_pace` and `_distance` to a step (not used). `workoutSteps.ts` also words units that were not seen (`%pace`, `%hr`, `bpm`, `*_zone`, power), and shows an unknown one as it came. No `RACE_*` event was on the calendar, so their shape is unverified.
- `compliance` on a paired activity is actual load as a percentage of planned load (38 of 40 pairs, 2026-12-22). It does not measure pace. What it holds when the activity has no load is unverified, so get-planned-workouts leaves it out then.

## Endpoints (verified against spec)
Paths below are relative to the base URL above (spec lists them as `/api/v1/...`; verified 2026-09-24 against `docs/intervals-openapi.json`, `jq -r '.paths|keys[]'`).

| Need | Method and path |
| --- | --- |
| Activities list | `GET /athlete/{id}/activities` |
| Activity | `GET /activity/{id}`, `PUT /activity/{id}`, `DELETE /activity/{id}` |
| Streams | `GET /activity/{id}/streams{ext}` (`ext` empty for JSON, `.csv` for CSV) |
| Intervals | `GET /activity/{id}/intervals`, `PUT /activity/{id}/intervals` |
| Best efforts | `GET /activity/{id}/best-efforts` |
| HR curve | `GET /athlete/{id}/hr-curves{ext}` (across activities), `GET /activity/{id}/hr-curve{ext}` (one activity) |
| Pace curve | `GET /athlete/{id}/pace-curves{ext}` (across activities), `GET /activity/{id}/pace-curve{ext}` (one activity) |
| File | `GET /activity/{id}/file` (original upload; spec summary says "Strava activities not supported") |
| Fit file | `GET /activity/{id}/fit-file` (intervals.icu-generated) |
| Athlete | `GET /athlete/{id}`, `PUT /athlete/{id}` |
| Sport settings | `GET /athlete/{athleteId}/sport-settings`, `POST`/`PUT` (create/update); per-id `GET`/`PUT`/`DELETE /athlete/{athleteId}/sport-settings/{id}` |
| Wellness | `GET /athlete/{id}/wellness{ext}` (date range; `.csv` for CSV), `POST`/`PUT /athlete/{id}/wellness` |
| Wellness/{date} | `GET /athlete/{id}/wellness/{date}`, `PUT /athlete/{id}/wellness/{date}` |
| Gear | `GET /athlete/{id}/gear{ext}` (list; `.csv` for CSV), `POST /athlete/{id}/gear` (create); per-item `PUT`/`DELETE /athlete/{id}/gear/{gearId}` |
| Gear reminders | `POST /athlete/{id}/gear/{gearId}/reminder`; `PUT` (`reset`, `snoozeDays` query) and `DELETE /athlete/{id}/gear/{gearId}/reminder/{reminderId}` |
| Interval search | `GET /athlete/{id}/activities/interval-search` |
| Planned workouts | `GET /athlete/{id}/events` |
| Manual activity | `POST /athlete/{id}/activities/manual` (create one; see [Manual activity](#manual-activity-2026-12-24-604-live-write-probe-user-approved)) |
| Activities by id | `GET /athlete/{athleteId}/activities/{ids}` (comma-separated) |

## Writes
- `PUT /activity/{id}` takes only the fields to change. To clear a numeric field send `-1`.

## Pagination
- List endpoints have no pagination. Page by date with `oldest` / `newest` (ISO local dates).

## Rate limits
- Draft (June 2026, go-live unconfirmed): 5,000 requests/day and 2,500 per rolling 15 minutes per key, about 10/s per IP.
- No `X-RateLimit-*` or `Retry-After` headers observed on 2026-09-24; the client throttles itself (see `intervalsApi` in fetchClient.ts).

## Verified (2026-09-24)

Captured with `scripts/capture-intervals-fixtures.ts` against a real account; sanitized fixtures
at `apps/server/src/__fixtures__/intervals/`.

- `GET /athlete/0/activities?oldest=&newest=` returns an array; no pagination; all sources `OAUTH_CLIENT`, `oauth_client_name: "HealthFit"`, `file_type: "fit"`, `device_name: "Watch7,5"`, `strava_id: null`.
- `GET /activity/{id}` has `average_cadence` in strides/min (83.2 means 166 spm), running-dynamics averages `average_stance_time` (ms), `average_vertical_oscillation` (mm), `average_vertical_ratio` (%), `average_step_length` (mm), `average_stride` (m); `average_leg_spring_stiffness`, `average_impact_loading_rate`, `average_stance_time_balance` are null for Apple Watch. `icu_intervals` is empty unless `?intervals=true`. `gear` is `null` when no gear is assigned, otherwise `{ id, name: null, distance: null, primary: null }` (name/distance are not populated on the activity; resolve them via `GET /athlete/{id}/gear`). `stream_types` lists available streams.
- `GET /activity/{id}/intervals` returns `{ id, analyzed, icu_intervals[], icu_groups[] }`; intervals carry `type` (`WORK`/`RECOVERY`), `distance`, `moving_time`, `average_heartrate`, `average_cadence`, `average_stance_time`, `average_vertical_oscillation`, `average_step_length`.
- `GET /activity/{id}/streams.json?types=a,b` returns `[{ type, data, data2, valueTypeIsArray, ... }]`. `latlng` puts latitude in `data` and longitude in `data2`. Apple Watch streams: `time, watts, cadence, heartrate, distance, altitude, latlng, velocity_smooth, stance_time, vertical_oscillation, vertical_ratio, step_length, torque, fixed_altitude`.
- `GET /athlete/0/wellness?oldest=&newest=` returns an array keyed by `id` (date). Apple Watch HRV arrives in `hrvSDNN`; `hrv` (rMSSD) is null. `restingHR`, `sleepSecs`, `weight`, `ctl`, `atl`, `rampRate` present.
- Wellness VO2max, steps, sleeping HR and body fat (2026-11-10, #408): a read of 2026-10-01..2026-11-09 (40 rows) had `vo2max` on 21 days (e.g. 54.34, 52.97; Apple Watch's estimate, not every day), `steps` on all 40 (e.g. 27324, 12580), and `avgSleepingHR` and `bodyFat` on none. `get-wellness` reports `vo2max` and `steps` only; the other two do not sync from this account's source.
- Wellness food and fluid (2026-12-27, #631, live read-only, 366 rows): `kcalConsumed` (integer, kcal), `carbohydrates` and `protein` (float, g) and `hydrationVolume` (float). The spec gives no unit for `hydrationVolume`. Every value was between 0.01 and 10, so it is litres: millilitres would be in the hundreds. A day with nothing logged has null in each field, never 0, and the fields can be set apart from each other (`protein` was null on some days that had `carbohydrates`). `hydration`, the 1 to 4 score, was null on every row. The row for today already had totals while the row for yesterday had none, so a missing day can also be late to sync. Not verified: when the total of a past day stops changing. `updated` does not show it, because every recent row had the same time.
- Wellness HRV fields (2026-09-26, #48): `hrv` carries rMSSD and `hrvSDNN` carries SDNN, both in ms. The spec types both as plain floats and describes neither. Which field is set depends on the source device. Apple Watch sets only `hrvSDNN` (above). #48 reports that Garmin, Oura and Whoop set `hrv` and leave `hrvSDNN` null. This account has no such device, so that part is not verified here. `get-wellness` reads both fields and assumes neither.
- Stride and step length (2026-09-26, #76): `average_stride` (m) is distance per step, not per two-step stride. It equals distance divided by moving time, divided by the step rate (`average_cadence` times 2, divided by 60). This holds to four decimals on the three fixture runs and on every fixture interval. For example, run `i189807578` covers 8,030.29 m in 2,372 s at 83.155 strides/min: 3.3855 m/s over 2.7718 steps/s gives 1.2214 m, and `average_stride` is 1.2213699. So intervals.icu computes it from speed and cadence. `average_step_length` (mm) is the device's own step length. On whole runs the two agree within about 1% (1,226 mm and 1.221 m, 1,108 mm and 1.097 m, 1,209 mm and 1.204 m on the three fixture runs). On an interval they can differ: a slow WORK interval in `activity-multilap-intervals.json` (803 m in 320 s) has `average_stride` 0.900 m and `average_step_length` 1,191 mm. The text of `get-activity` and `get-running-dynamics` prints step length only. `stride_m` stays in structuredContent.
- `GET /athlete/0/sport-settings/Run`: `lthr`, `max_hr` and `hr_zones` (ascending bpm upper bounds, the last equal to `max_hr`); `threshold_pace` and `pace_zones` null at this capture (both set since; see "Sport settings and HR curves" below).
- Athlete HR on the activity (2026-09-27, #47, from the committed fixtures): `GET /activity/{id}` carries `athlete_max_hr` and `lthr` (the athlete's settings, OpenAPI `Activity`) next to `icu_hr_zones`. On `activity.json`, `activity-hilly.json`, `activity-multilap.json` and every row of `activities.json`: `athlete_max_hr` 190 and `lthr` 172. `icu_hr_zones` is `[142, 154, 163, 171, 190]` on the runs and a 7-zone set ending at 190 on some other types, so the last zone bound equals `athlete_max_hr` either way. `max_heartrate` is the run's own peak (182 to 186 on those runs). `get-interval-analysis` reads `athlete_max_hr`, then the last zone bound.
- Sliver intervals (2026-09-27, #47): `activity-multilap-intervals.json` ends with a WORK interval of 26 m in 12 s and a RECOVERY interval of 4 s with `distance` and `average_speed` null, and has a 21 m / 6 s RECOVERY interval mid-run. Apple Watch activities often end this way. `get-interval-analysis` ignores intervals under 50 m or 15 s.
- `GET /athlete/0/gear` returns Gear objects `{ id (numeric string, e.g. "71459"), name, type ("Shoes"), distance (metres, includes the starting distance entered in the UI), activities (count), retired (null when active), reminders ([]) }`.
- `PUT /activity/{id}` with `{"gear":{"id":"<gearId>"}}` returns 200 and assigns the gear: the activity then reads `gear: { id, name: null, distance: null, primary: null }` (name is not populated on the activity; resolve it via the gear list), and the gear's `distance` increases by the activity distance and `activities` by 1 (54000 to 62030.29 m on the test).
- `{"gear": null}` and `{"gear": {"id": null}}` both return 200 but are ignored: gear cannot be cleared this way. `update-activity` should support switching gear, not clearing it.
- Missing activity returns HTTP 404 with a small JSON body.
- Responses carry no `X-RateLimit-*` or `Retry-After` headers (only Cloudflare headers).
- An activity's (and each interval's) `gap` field is grade-adjusted speed in m/s, the same unit as
  `average_speed`: not documented by the spec, but verified by checking `gap` sits in the
  same range as `average_speed` and that each interval's `gap` tracks its `average_speed` up or
  down with the interval's grade direction, the signature of a grade-adjusted speed rather than a
  pace-per-metre value. See `gapPace` in `apps/server/src/utils/running.ts` for the conversion
  to a pace string with `metersPerSecToPace`.
- Strava stub spike: the account has no Strava-sourced activities to test against; every activity
  in `GET /athlete/0/activities` is `source: "OAUTH_CLIENT"` (HealthFit) with `strava_id: null`, not
  a single `source: "STRAVA"` row. `list-activities`' and `get-activity`'s `is_strava_stub` flag
  (`a.source === "STRAVA"`) is therefore an assumption about what a Strava-synced stub's `source`
  value looks like, not something observed against a live one. Re-verify against a real
  Strava-sourced activity (or ask in the intervals.icu support channel) before relying on
  `is_strava_stub` for anything beyond the advisory note it drives today.

## Phase 2 probes (2026-09-24 research, verified before the analysis tools were built)

| Endpoint | Status | Shape and units |
| --- | --- | --- |
| `GET /athlete/0/pace-curves.json?type=Run&curves=all,90d,...` | 200 | Works with athlete id `0`; `{list[{id,label,distance[],values[] s,activity_id[],paceModels[{type:"CS",criticalSpeed m/s,dPrime m,r2}]}], activities{}}`. Curve ids used: `1y` (get-best-efforts default), `all`, `90d` (get-race-prediction) |
| `GET /athlete/0/activity-pace-curves.json?...` | 403 | Athlete id `0` is denied (2026-09-25). On 2026-10-08 the bare numeric id was denied too, and the `i`-prefixed id from `GET /athlete/0` worked. Not used since #82: `pace-curves.json` with `subMaxEfforts` gives the same ranks |
| `GET /athlete/{numericId}/athlete-summary.json?start&end` | 200 | Weekly rows (Monday-aligned, newest first), totals plus `byCategory[]`; probed but not used: get-athlete-stats instead fetches `list-activities`' underlying `/activities` and aggregates run totals (`aggregateRunTotals`, `runTotals.ts`) and per-sport totals (`aggregateSportTotals`) locally, so its bucket boundaries (Monday-aligned week, local calendar month/year) match the rest of the server rather than this endpoint's own |
| `GET /activity/{id}/interval-stats?start_index&end_index` | 200 | Interval-shaped stats for any stream index range, including `gap` (m/s) |
| `GET /activity/{id}/time-at-hr` | 200 | `{max_bpm, min_bpm, secs[], cumulative_secs[]}` |
| `GET /activity/{id}/streams.json` | 200 | `moving` is never returned (silently omitted, not an error); `grade_smooth` (%) and `fixed_altitude` (m) are present; `gap` is not a valid stream type (422 "Invalid stream type") |

- `pace-curves.json?type=Run&curves=1y&gap=true` (2026-11-10, read-only): 200, the same shape as
  the plain read (same list keys, 148 grid points including 1609.34, 3000, 15000 and 16093.399 m).
  The values are grade-adjusted: faster than the plain curve at every distance checked, often from
  a different activity. Nothing in the response marks it as GAP, so the caller labels it.
- `pace-curves.json?type=Swim&curves=1y` (and `curves=all`, 2026-11-10, read-only): 200, the
  same shape as the run curve (`list[0]` with `distance`, `values` in seconds, `activity_id`,
  `type: "PACE"`; `subMaxEfforts` works too). The 67-point grid mixes metres and yards: 45.7, 50,
  68.6, 75, 91.4, 100, ... 400, 402.3, 411.5, ... 800, 804.7, ... 1463, 1500, 1554.5, ... 2800 m,
  so 50, 100, 200, 400, 800 and 1500 m are exact points. The curve stops at the account's longest
  swim in the window, so 1500 m appears only when one was that long. A rest at the wall inside the
  stretch counts: the 2,800 m point read 2,895 s from a 2,850 m pool swim with 2,676 s moving and
  3,473 s elapsed. The `all` curve showed a dubious 5 s at 45.7 m and 50 m (an upstream data
  glitch); nothing filters it.
- `pace-curves.json?type=Run&curves=r.2010-01-01.2026-08-29,r.2026-06-01.2026-08-29`
  (2026-12-29, read-only, #698): 200 in under 0.5 s. Custom ranges that end in the past hold
  only the efforts of their own dates, and `activities{}` had no run after the end date, so
  the prediction from the day before a race takes one request and no stream read. The curve
  ids come back as sent. The curves are today's: a run uploaded or edited later changes them.
- `pace-curves.json` gives each grid distance to the run that is fastest there, so one long run
  owns a long stretch of the grid. In the 2026-09-25 probe (`pace-curves.json` fixture), the 91
  points of 1,500 m and up on each of `all` and `90d` came from 6 runs, and one 42.8 km run held
  35 of them on `all` and 43 on `90d`. The points are sub-segments, not independent efforts,
  which is why `get-race-prediction` keeps one per run. The `activities{}` map carries `name`,
  `distance`, `moving_time`, `start_date_local`, `training_load`, `icu_weight` and a `race`
  boolean per activity. Every activity on this account has `race: false`, so a `true` value has
  not been observed in this map yet (it has on the activity itself, see "Race mark and tags").
- `decoupling` and `icu_efficiency_factor` are null on every activity since 2024-01-01 for this
  account, so the analysis tools' unit convention for both (`decoupling_pct` as a percent;
  `efficiency_factor` as pace/power per heartbeat) is an assumption carried over from the
  intervals.icu UI and the OpenAPI field names, not something observed on a populated value.
  Re-verify against an activity that actually carries these fields before trusting the unit beyond
  the advisory framing the tools already give it. Which basis intervals.icu uses for them (power,
  raw pace, or grade-adjusted pace) was never observed either, so `get-aerobic-analysis` reports
  them with `basis: null` and no efficiency unit, and keeps them apart from any value it computes
  (#74).
- `GET /activity/{id}/power-vs-hr` on 4 Apple Watch runs (2026-10-31, read-only), none with a power
  stream and all with `decoupling` null, returns `warmup`, `cooldown`, `start`, `mid` and `end` all
  0, so it cannot confirm which window intervals.icu excludes. Every probed run carries
  `icu_warmup_time: 300` and `icu_cooldown_time: 300`. `get-aerobic-analysis` leaves out both
  (#296).
- Power zones are dropped from `mapIntervalsZones` (`activityZones.ts`) and the
  `get-activity-zones`/activity-zones-app outputs for now, rather than shipped unverified.
  `icu_zone_times`'s `{id, secs}` shape (per `IntervalsZoneTimeSchema`) has not been exercised
  against a real response with power zone times recorded on this account, and `icu_power_zones`
  looks like it may be percent-of-FTP bounds rather than watts, with an extra Sweet Spot (SS)
  time entry that would misalign a positional pairing against `icu_zone_times`. Before
  re-adding: confirm on a populated activity whether `icu_power_zones` values are watts or
  percent of FTP, whether `icu_zone_times` has one entry per `icu_power_zones` bound or one
  extra (SS), and whether pairing by `id` (rather than by array index, as `activityZones.ts`
  did before this was dropped) is needed to line entries up correctly.
- `grade_smooth` follows `fixed_altitude`, not the barometric `altitude` (2026-10-31, read-only,
  4 Apple Watch (Watch7,5) runs of 12-15 km, the hilliest in the last year). Against grade from
  `fixed_altitude` over a centred window it correlates at r 0.48-0.53 (20 m), 0.57-0.62 (50 m)
  and 0.66-0.71 (100 m); against grade from `altitude`, r -0.04 to 0.15 at every window. Its sd
  is about 8 points, against 2.1-2.4 for 100 m altitude-derived grade. `altitude` and
  `fixed_altitude` correlate at r 0.88 with a mean absolute difference of about 5.5 m.
  `total_elevation_gain` (379-460 m) tracks `fixed_altitude` (458-584 m summed raw), not
  `altitude` (119-220 m). Per-km mean grade from all three agrees within about 1 point; they
  disagree locally (in `streams-hilly.json`, a km reported flat got a GAP 13% slower than its
  pace). Hill and split analysis
  (and `get-aerobic-analysis`'s GAP basis) derive grade from one altitude stream, the stream
  their reported grade and elevation change read, and use `grade_smooth` only without
  altitude (#297). That stream is `fixed_altitude` when the activity has correction on, else
  `altitude` (`resolveElevation` in `elevationSource.ts`), except when the two are too far
  apart (next entry).
- The recorded `altitude` is nearer the ground than `fixed_altitude` when the two disagree
  (2026-12-28, #682, live read-only: the 60 newest outdoor runs with correction on, Apple Watch,
  4 to 43 km).
  - The summed gain (`streamGainM`) of the corrected stream was more than 1.25 times the
    recorded one on 52 runs, and up to 11.6 times. The median was 1.8 times. The recorded gain was the larger on 3.
  - The one run with a published climb is a hilly road marathon: 313 m by the organiser. The
    recorded altitude gives 268 m, the corrected 728 m, and `total_elevation_gain` is 693 m.
  - On ground that several runs share (cells of about 22 m, each run's constant weather offset
    removed), one run's recorded altitude is 0.5 to 2.6 m (RMS) from the median of the other
    runs', except 4.4 m on the marathon. The corrected one is 3 to 7.5 m from it. Not
    verified: an error that every recorded track shares.
  - On a road bridge the recorded altitude stays at 45 to 70 m, and the corrected one reads -4
    to 0 m, the water. On a level path beside water the corrected one goes from 0 to 31 m and
    back.
  - GAP from the corrected stream was faster than the pace by 5 to 36 s/km on average on every
    run; from the recorded one, the average was within 5 s/km on all but one.
  - The recorded altitude never stayed on one value for more than 5.3% of a run, level runs
    included, so a longer stretch is a stuck sensor.
  - The limit (more than 1.5 times and at least 20 m apart) moves 45 of the 60 runs to the
    recorded altitude; 1.25 times would move 49, and 2 times 24. All three runs of the issue
    pass it. It has no exception for hilly runs, because the recorded altitude was nearer there
    too.
  - One false climb can hide in the totals (#692). A coastal run has 342 m corrected and 230 m
    recorded (1.49 times), but the corrected stream starts about 45 m too low and climbs 41 m in
    its first 250 m, where the recorded one is level and the athlete confirms no climb. The
    largest difference between the two streams' change over 300 m was 44 and 45 m on two of the
    15 runs that the totals leave on the corrected stream, and at most 24 m on the other 13. So
    the limit is 30 m. The second run crosses a bridge: the corrected stream reads the water
    (0 m), the recorded one 35 m, and another run's recorded one 39 m there. The recorded
    altitude moved at most 3.4 m from one sample to the next on the 60 runs, so 10 m is a fault.
- `fixed_altitude` is the "Use elevation correction" stream, and the activity field
  `use_elevation_correction` (boolean, in `docs/intervals-openapi.json`) says whether
  correction is on (2026-11-19, read-only, 40 activities from 2026-10-01): all 24 with
  `use_elevation_correction: true` list `fixed_altitude` in `stream_types`, and all 16 with
  `false` do not. `streams.json?types=fixed_altitude` returns it as a `Float` stream, the
  same length as `altitude`, no nulls on the run checked. On that run the raw summed ascent
  was 282 m from `altitude` and 377 m from `fixed_altitude`, against a
  `total_elevation_gain` of 331 m. The OpenAPI document does not name the stream type; the
  sport-settings field `elevation_correction` (`NO`/`AUTO`/`YES`) is the athlete default.
- A stream that is entirely null (`allNull: true`) reaches the analysis modules as an array of
  nulls. Hill and split analysis treat an all-null `altitude` as no altitude, not as flat
  ground (#45).
- `average_gradient` (interval field) is a fraction, not a percent: confirmed by checking
  elevation gain against `average_gradient * distance` (see `intervalLaps.ts`).

## Phase 3 probes (2026-09-25 research, load and fitness fields)

Fetched wellness and activities 2026-01-01..2026-09-24 (267 wellness rows, 244 activities),
sport-settings, fitness-model-events, athlete-summary, and one activity, all against athlete 0.

- Every wellness row has `ctl`, `atl`, `rampRate`, `ctlLoad`, `atlLoad` (floats). `ctlLoad`/`atlLoad`
  are that day's load feeding each curve and differ on about 1 in 5 days (e.g. `ctlLoad` 0,
  `atlLoad` 21 on a day with a WeightTraining-only session).
- `sportInfo` is present on every wellness row but is not a per-sport CTL/ATL: shape
  `[{type, eftp, wPrime, pMax}]` (only `type: "Ride"` observed, all values null on this account).
  intervals.icu has no run-only CTL/ATL anywhere in wellness.
- `GET /athlete/0/wellness?fields=id,ctl,atl,ctlLoad,atlLoad` returns only the requested keys: use
  `fields=` to keep a wellness read small.
- Activity load fields by type (2026-08-01..2026-09-24): Run's `icu_training_load` equals
  `pace_load`, not `hr_load`; every other observed type (WeightTraining, Pilates, Swim, Ride,
  Workout) has `icu_training_load` equal `hr_load` (HRSS). Sport settings' `load_order` confirms
  this: Run is `POWER_PACE_HR`, everything else is `POWER_HR_PACE`. `power_load` and
  `strain_score` are present as keys but null on every activity on this account (no power meter).
  `icu_rpe` is populated on most activities; `session_rpe` appears to be `icu_rpe` scaled by
  duration (matches three fixture activities; not otherwise confirmed).
- Reproducing the fitness model: seeding from wellness `ctl`/`atl` the day before a window and
  feeding wellness `ctlLoad`/`atlLoad` into `x += (load - x) * (1 - exp(-1/N))` with `N = 42` (CTL)
  and `N = 7` (ATL) reproduces intervals.icu's own `ctl`/`atl` exactly (max error 0.000 over
  2026-06-01..2026-09-24). Feeding the daily sum of activity `icu_training_load` instead
  reproduces `atl` exactly (`atlLoad` is exactly that sum) but not `ctl` (max error ~3.2): solving
  per day shows WeightTraining and Workout activities are excluded from `ctlLoad` on this account
  (they still count into `atlLoad`) while Run, Pilates, Swim, Ride, Walk, and OpenWaterSwim are
  included. No sport-settings field explains the exclusion; it is reported here as an observed
  fact for this account, not a documented rule.
- `GET /athlete/{id}/fitness-model-events` (custom `FITNESS_DAYS`/`SET_FITNESS`/`SET_EFTP` events
  that would change the constants above) returns `[]` on this account.

## Per-sport totals (2026-10-08, #83, live read-only)

Two reads against athlete 0 for the year to date: `GET /athlete/0/activities?oldest=&newest=`
(253 rows) and `GET /athlete/0/wellness?oldest=&newest=&fields=id,atlLoad,ctlLoad` (281 rows).

- `type` was set on every row. It is the intervals.icu type name. The spec lists 60 values
  (`Ride` to `Other`) and has no separate sport category. 8 types appeared: Run, Swim,
  OpenWaterSwim, Ride, Walk, WeightTraining, Pilates and Workout. `sub_type` was null on every row.
- `distance` (m) and `icu_distance` are `null`, never 0, on every WeightTraining, Pilates and
  Workout row. Every row of the other types had a distance above 0.
- `moving_time` (s, a whole number) was set and above 0 on every row. On WeightTraining, Pilates
  and Workout rows it equals `elapsed_time` on all but 4 of 105 rows. On the distance types it is
  always lower than `elapsed_time`.
- `icu_training_load` was set, above 0 and a whole number on every row of every type. The spec
  types it `int32`. get-athlete-stats adds 0 for a null load, as its run totals already do.
  It can be null while `hr_load` and `pace_load` are set, and wellness then has a load of 0 for
  that activity (one case, read-only, #580). Not verified: why, and whether an edit restores it.
- `total_elevation_gain` is null on every WeightTraining, Pilates, Workout, Swim and
  OpenWaterSwim row.
- The sum of `icu_training_load` over the activities of a date range equals the sum of wellness
  `atlLoad` over the same dates. It was exact on each of get-athlete-stats' four periods and on
  each of the 281 days. So this sum is the whole-body load, and the per-type loads add up to it.
  The `ctlLoad` sum is lower, because this account's WeightTraining and Workout load is left out
  of `ctlLoad` (see "Phase 3 probes").
- get-athlete-stats builds its per-sport totals (`aggregateSportTotals`) from the same
  `/activities` rows as its run totals. It does not read `athlete-summary.json`'s `byCategory[]`
  (see the Phase 2 table), so both sets use the same periods as the rest of the server.

## Phase 4 probes (2026-09-25 research, streams and map, live read-only, run i189807578)

`GET /activity/{id}/streams.json?types=latlng,velocity_smooth,cadence,heartrate,altitude,distance,time,stance_time,vertical_oscillation,vertical_ratio,step_length,grade_smooth`
(all 12 requested types), 200, about 201 KB:

- Response order is not request order (observed: time, cadence, heartrate,
  distance, altitude, latlng, velocity_smooth, grade_smooth, then the
  dynamics streams). Every item carries `allNull, anomalies, custom, data,
  data2, name, type, valueType, valueTypeIsArray`; `valueTypeIsArray` is
  `false` for all 12, including `latlng`.
- All 12 arrays are aligned at length 2,374 on this run (`latlng`'s `data`
  and `data2` are both 2,374 too).
- `time`: 0..2373, 0 nulls, no gaps over 1s on this run (continuous 1 Hz;
  other runs have auto-pause gaps, see "Recording gaps" below).
- Leading/trailing-only nulls: `cadence` 0, `heartrate` 0; `distance` 2,
  `altitude` 2, `grade_smooth` 2, `latlng` 2 (both `data` and `data2`), all
  at indices 0-1; `velocity_smooth` 7 (3 leading, 4 trailing).
- Dynamics nulls (leading / trailing / interior): `stance_time` 59
  (18/12/29), `vertical_oscillation` 59 (13/17/29), `vertical_ratio` 77
  (13/17/47), `step_length` 64 (11/14/39). The interior gaps mean a dynamics
  overlay must handle mid-run nulls, not just edges, matching the gap policy
  `activityChartData.ts` and `routeMapData.ts` already apply (null metric
  samples render as a gap; gap-free axes are filled before downsampling).
- `grade_smooth` is returned even though this activity's own `stream_types`
  field does not list it: it is computed on request. `stream_types` also
  lists `watts`, `torque`, `fixed_altitude` (not requested here).
- Byte sizes (JSON): `latlng` 49 KB, `grade_smooth` 25 KB, `distance` 19 KB,
  each dynamics stream 12-17 KB; a 40-minute run is about 200 KB raw, which
  is why app payloads downsample to about 1,000 points.

`GET /activity/{id}/map`, 200, about 53 KB. Response shape (OpenAPI
`MapData`): `{bounds, latlngs, route, weather}`. On this run: `bounds` has 2
pairs; `latlngs` has 2,374 entries, the same resolution as the `latlng`
stream, with 2 null entries and all others `[lat, lng]` pairs; `route` and
`weather` are both null. It gives nothing the `latlng` stream does not (same
resolution, same nulls, no encoded polyline), so `routeMapData.ts` uses the
stream and does not call `/map`. (With `weather=true` that GET writes: see
[Wind, rain and weather coverage](#wind-rain-and-weather-coverage-2026-12-24-live-595).) There is no polyline endpoint anywhere in
`docs/intervals-openapi.json` (checked by path search for
map/polyline/gps/latlng): the only geometry endpoints are `/activity/{id}/map`
above plus athlete `/routes`, `/routes/{route_id}`, `/similarity`. A
stream-less (manual) activity has no GPS at all; there is no polyline
fallback to reach for.

`GET /activity/{id}?intervals=true`, 200: `icu_intervals` has 2 entries on
this run (1 WORK, index 0-2075; 1 RECOVERY, index 2075-2374), both carrying
`start_index`/`end_index`/`start_time`/`end_time`, `label` null on both,
`icu_lap_count` 1. There is no polyline/map key on the activity payload
itself.

## Heart-rate dropouts (2026-09-26, live read-only check)

intervals.icu returns 0, not `null`, for a heart-rate sample where the
sensor lost contact.

- Live check on 2026-09-26: a 42 km run had a heart-rate dropout in the
  first 5 km. Before the fix (#46), `get-activity-streams` with
  `maxPoints: 2000` returned 141 buckets at 0 bpm and 12 buckets between 25
  and 119 bpm. The mixed buckets averaged dropout zeros with real samples.
- The hilly capture (`streams-hilly.json`) shows the same pattern: 453 of its
  600 `heartrate` samples are 0, in five stretches, while `cadence`, `watts`
  and `velocity_smooth` carry on as normal. `streams-hr-dropout.json` is its
  first 104 samples: real heart rate, a dropout at samples 26-71, then real
  heart rate again.
- `loadIntervalsStreams` (`intervalsStreams.ts`) maps every `heartrate`
  sample of 0 or below to `null`, once, for every caller. `watts` and
  `cadence` keep their zeros: 0 W while coasting and 0 cadence while stopped
  are real values.

## Recording gaps and the derived `moving` stream (2026-09-27, #73, fixtures only)

intervals.icu never returns a `moving` stream, so `loadIntervalsStreams`
derives it (docs/architecture.md, "Streams").

- Verified: the `time` stream keeps auto-pause gaps (38 to 76 s on this
  account, 2026-09-24). In `streams-multilap.json` the 74 s gap (t=164 to
  t=238) has `distance` flat at 525.92 m and `velocity_smooth` `null` on
  both sides. The same fixture has two short gaps: 3 s at t=430 (3.06 m
  covered) and 4 s at t=529 (0 m).
- `recording_stops` on that activity is `[164, 431, 530, 2215, 3023, 3283]`.
  The first three match those gaps to within 1 s. So the values are elapsed
  seconds, not sample indices (the gap at t=430 is at index 357). The spec
  only types the field as an integer array. The field gives where a stop
  starts, but not how long it is; the `time` stream shows every gap, so
  `moving` does not read `recording_stops`.
- Not verified: whether intervals.icu also keeps smart-recording gaps in the
  `time` stream (Garmin "smart recording" writes a sample every 1 to 8 s or
  so). This account has only Apple Watch runs at 1 Hz, and no live probe
  was made. The `moving` rule assumes that it does: a gap over 5 s is a stop
  only when the distance across it gives a speed below 0.5 m/s. To confirm,
  probe one smart-recording run: `GET /activity/{id}/streams.json?types=time,distance`,
  read-only. Record the gap sizes and the distance across them here.
- Also not verified: what `distance` does across a pause when the runner
  walks on. If the device holds distance while paused, the gap reads as a
  stop. If intervals.icu fills the gap with the GPS distance, a walk at over
  0.5 m/s reads as moving, and its time and distance both count.

## update-activity live write check (2026-09-25, user-approved, one run)

Controller-run, one write to one activity, approved by the user before running: `update-activity`
changed the activity's name, appended to its description, and set RPE (`icu_rpe`) in a single
call. The re-read confirmed all three changed values. Gear was left untouched (not part of this
write) and, as documented above, cannot be cleared via `PUT /activity/{id}` regardless. Everything
was restored to its original value afterward. Also confirmed: setting `description: ""` with
`descriptionMode: "replace"` clears the description.

`feel` was not exercised by this write check. Its scale was verified separately (2026-09-26):
setting Feel to "Strong" in the intervals.icu web UI reads back as `feel: 1`, so 1 is the
strongest feeling and 5 the weakest, as `update-activity`'s tool description says.

The words for both scales, read from the web app's public script (2026-12-29, #609):

| Value | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- |
| `feel` | Strong | Good | Normal | Poor | Weak |
| `icu_rpe` 1 to 5 | Nothing at all | Very easy | Easy | Comfortable | Slightly challenging |
| `icu_rpe` 6 to 10 | Difficult (6) | Hard (7) | Very hard (8) | Extremely hard (9) | Max effort (10) |

The app explains four of them by talking: 4 is a full conversation, 5 still easy
talk, 6 short sentences only, and 8 single words only.

## Race mark and tags (2026-12-28, #616, user-approved, one run)

Three `PUT /activity/{id}` calls on one run that had `race: false`, `sub_type: null` and
`tags: null`, each read back after 3 s:

| Sent | Read back |
| --- | --- |
| `{"race": true, "tags": ["test-a"]}` | `race: true`, `sub_type: "RACE"`, `tags: ["test-a"]` |
| `{"tags": ["test-b"]}` | `race: true`, `sub_type: "RACE"`, `tags: ["test-b"]` |
| `{"race": false, "tags": []}` | `race: false`, `sub_type: null`, `tags: null` |

- `race` is enough: intervals.icu sets `sub_type` to match, and clears it again.
- `tags` replaces the whole list. An empty list clears it and reads back as `null`.
- No other field of the activity changed, so these writes did not start a new analysis. The run
  read the same at the end as at the start.
- Not verified: what `race: true` does to another `sub_type` (such as a commute), and whether
  tags that differ only in case are two tags.

## Activity search probe (2026-10-05, live read-only)

- Athlete id `0` works on `GET /athlete/0/activities/search-full?q=&limit=` and `/activities/search`.
- `search-full` returns full Activity rows (185 keys) so the list mapper applies.
- Name match is case-insensitive and not bounded by date ("RUN" matched 78 activities back to 2024-09-26).
- The match covers the description too, although the spec says "name search" (2026-12-24, live read-only): a phrase that is only in a description returned that activity. Not checked: whether a very long description is matched in full.
- Without `limit` it returns 30.
- `search-full` returns the most recent matches first: a `limit=5` probe returned the 5 newest runs (2026-10-01 back to 2026-09-10), and `limit=200` returned all 78 newest first.
- `/activities/search` returns light rows (`id,name,start_date_local,type,race,distance,moving_time,tags,description`).
- `race` (boolean) and `tags` (null or string array) appear on both `search-full` rows and `GET /athlete/0/activities` rows.
- `GET /athlete/0/activity-tags` returned `[]` and `q=#race` returned `[]` on an account with no tags, so tag search is unverified live (no tags on the probe account); the client test checks `#` is sent encoded.

## Athlete time zone (2026-10-09, #56, live read-only)

- `GET /athlete/{id}` carries `timezone`. The spec types it as a plain string (the `WithSportSettings` schema) and does not say it is an IANA name. The server validates it with `Intl` before use (`setAthleteTimeZone`).
- Verified live on 2026-10-09 with `scripts/live-check.ts`: the athlete record had `timezone` set, and Bun's `Intl` accepted it. The check prints only that, never the zone itself.
- The same record also carries `icu_api_key`. `getAthleteTimeZone` parses only `timezone`, and `/athlete/{id}` has no cache TTL, so the record is never cached or logged.

## One stream superset per activity (2026-10-09, #71, live read-only)

- Since #71, every stream read requests the same 13 types: the 12 types of the Phase 4 probe above, plus `watts`. `loadIntervalsStreams` (`INTERVALS_STREAM_TYPES`) sends them sorted, so each activity has one streams URL that every tool and app shares.
- Verified live on 2026-10-09 with `scripts/live-check.ts`, on a GPS run, a pool swim and a strength session:
  - A type's data does not depend on the other types in the request. On the GPS run, every tool reported the same numbers on main (per-tool type lists) and on the branch (the superset).
  - An activity without GPS or a sensor answers 200 with the missing types left out. The pool swim returned 6 stream keys and the strength session 2; the route map got 0 points, and no stream read failed.
  - Every tool gave the same ok or error result on main and on the branch for both no-GPS activities. The errors are the run-only tools declining a swim or a strength session, as before #71.
- This account has no run without GPS since March 2026. The one indoor run (2024) is checked in "Indoor and treadmill runs" below.

## Best efforts and pace curves (2026-10-08, live read-only, #82)

Three runs (6.1, 21.2 and 31.0 km), all with auto-pause stops, and athlete
curves for a 90-day window (37 runs) and a 2-month range.

- `GET /activity/{id}/pace-curve.json` returns one `PaceCurve`: `distance[]`
  (m, the same fixed grid as the athlete curves, up to the largest grid
  point the run covers), `values[]` (whole seconds), `start_index[]` and
  `end_index[]` (sample indices into the activity's streams), and
  `type: "PACE"`. `activity_id`, `submax_values` and the dates are null.
- The rule behind every pace-curve value: for each start sample i, take the
  first sample j where `distance[j] - distance[i]` reaches the target. The
  time is `(time[j] - time[i]) * target / (distance[j] - distance[i])`,
  rounded to the nearest second, and the curve keeps the smallest. This rule
  gave every value on all three runs (313 of 313 points) and the same start
  and end index on 312 of them. `Math.floor` in place of rounding matched
  only about half. `bestEffortWindows` (`activityBestEfforts.ts`) is this
  rule; `activity-pace-curve.json` and `streams-time-distance.json` (one run)
  pin it in `activityBestEfforts.test.ts`.
- So a pace-curve time is elapsed time across the stretch. The `time` stream
  keeps auto-pause gaps, so a stop inside the stretch counts. On a 21.2 km
  run with 1,101 s of stops, the curve's half marathon spans the whole run
  and includes every stop. Short distances usually avoid stops, because a
  stop makes the stretch slower. Before #82, get-best-efforts called the
  curve "moving-time style"; that was wrong.
- The athlete curves are built from the activity curves: `pace-curves.json`
  for a one-day custom range with one run gave the same `distance[]` and
  `values[]` as that run's own curve. The athlete curves have no
  `start_index`/`end_index`.
- The `90d` and `1y` pace curves cover 90 and 365 days including today,
  like the HR curves: on 2026-10-27 (Australia/Sydney) `start_date_local` was
  2026-07-30 and 2025-10-28, and `end_date_local` 2026-10-28 (midnight after
  today) for both. Their `days` (91, 366) counts one more day than that.
  `get-best-efforts` labels its window from today - 89 / today - 364 (#275).
- `pace_curve_start` in the Run sport settings does not cut the curves the
  API returns (2026-12-27, live read-only, #546). With it at 1000 m, the `1y`,
  `all` and `90d` athlete curves and four single-run curves all started at
  45.72 m, with points at exactly 400 m and 800 m. So `get-best-efforts` finds
  400 m, and does not list it in `missing`: its times were the curves' own
  (`1y` 93 s, `all` 91 s). The web app's list is set by
  `best_effort_distances`, which here also holds 800 m and 1500 m;
  `get-best-efforts` offers those two for swims only. The curves had 192 s at
  800 m for both windows. The web app's own list was not opened, so that its
  times agree is not verified.
- `subMaxEfforts=N` on `GET /athlete/0/pace-curves.json` adds
  `submax_values` and `submax_activity_id` to each curve: N rows, row r
  holding the (r+2)th best time and its activity at each grid index. A row
  is truncated, not null-padded, where fewer activities reach the distance.
  With N=2 and N=4, no activity appeared twice at a grid index, times never
  decreased with rank, and every activity was in the `activities` map. Ranks
  1 to 3 matched a local ranking of `activity-pace-curves.json` over the same
  dates at all six standard distances. `get-best-efforts` reads its `topN`
  ranks this way, in one request.
- `includeRanks=true` adds nothing to `type=Run` pace curves.
- `GET /activity/{id}/best-efforts?stream=&distance=|duration=&count=`
  accepts `stream=velocity_smooth`, `time` and `distance`; `pace` and `gap`
  return 422 "Invalid stream type". It returns
  `{efforts[{start_index, end_index, average, duration, distance}]}`: the
  `count` best windows that do not overlap, by highest `average`. With
  `distance=`, `duration` is null and `distance` (m) is
  `distance[end_index] - distance[start_index - 1]`. With `duration=`,
  `distance` is null and a window spans `duration` samples. `average` is the
  mean of the stream over samples `start_index` to `end_index - 1`, a null
  counting as 0. With `time` or `distance` the best window is only the one
  with the largest values. The `velocity_smooth` mean leaves out stopped time
  and read about 1% faster than distance over time, so its best 5 km was not
  the pace curve's best 5 km. Not used.
- `GET /athlete/0/activities/{ids}` (comma-separated) works with athlete id
  `0` and returns full Activity rows in request order. A missing id is left
  out with no error. A bare-digit id (no `i` prefix) returned no row.
  `fields=` is ignored here. Not used by get-best-efforts.
- No activity on this account has `ignore_parts` set (0 of 610 over two
  years; the spec's `Ignore` is `{start_index, end_index, power, pace, hr}`),
  so how a part ignored for pace changes a curve was not verified here. A
  later check did verify it: see "Ignore marks on an activity" below.
  get-best-efforts leaves out the `pace: true` parts, both ends included, and
  only when the stream loader dropped no sample (a sample with no time
  shifts the indices). No activity has `ignore_pace` set either, so whether
  intervals.icu leaves such a run out of the athlete pace curves is not
  verified; get-best-efforts says only that it may.

## Several custom ranges in one pace-curve read (2026-11-10, live read-only, #400)

`GET /athlete/0/pace-curves.json?type=Run&curves=<ids>` with several
comma-separated `r.OLDEST.NEWEST` ids:

- 6 ranges (quarters plus one 2020 range with no runs): 200 in 0.83 s, 5
  curves. The empty range is absent from `list`, with no empty entry.
- 12 monthly ranges: 200 in 0.30 s, 7 curves. The 5 missing months had no
  runs (checked against `/activities`).
- 16 monthly ranges: 200, 11 curves, exactly the months with runs. No cap was
  seen at 16.
- Every returned curve had one `paceModels` entry
  `{type: "CS", criticalSpeed (m/s), dPrime, r2}`.

So curves are matched by id, and an id missing from `list` means no runs in
that range. get-best-efforts' `progression` reads up to 12 periods plus the
whole window this way, in one request, and get-running-recap reads all time,
its period and the period before.

## Activity `route_id` and athlete routes (2026-11-09, #401, live read-only)

- `route_id` is set on 7 of 78 runs in the last 180 days, all since
  2026-10-27, and no two runs share an id.
- `GET /athlete/0/routes`: 200, lists each route with `activity_count: 1`,
  including three "Easy 6 km" runs that look like one loop.
- `GET /athlete/0/routes/{id}`: 200 with `name`, `tags`, `description` and
  `latlngs` (null here).

So intervals.icu's routes cannot group runs on one route yet;
compare-activities' `sameRoute` matches tracks with `sameRoute`
(`routeCandidates.ts`) instead.

## Sport settings and HR curves (2026-10-08, #79, live read-only)

Sport settings:

- `GET /athlete/0/sport-settings` returns an array with one entry per settings
  group (4 on this account: a ride group, `Run`/`VirtualRun`/`TrailRun`,
  `Swim`/`OpenWaterSwim`, and `Other`), about 10 KB. Each entry has the same
  fields as `GET /athlete/0/sport-settings/Run`; the Run entry is identical to
  that response.
- `GET /athlete/0/sport-settings/{type}` resolves a type to its group:
  `TrailRun` returns the Run group. A valid type with no group of its own
  (`Rowing`) returns the group with `other: true` (`types: ["Other"]`). The
  type is case-sensitive: `run` and an unknown type return 404
  `{"status":404,"error":"Not found"}`.
- `hr_zones` are ascending bpm upper bounds, and the last one equals `max_hr`
  on every group here. `hr_zone_names` has one name per zone.
- Upper bounds are inclusive. Counting each 1 Hz `heartrate` sample of a run
  in the first zone whose upper bound is at or above it gives the run's
  `icu_hr_zone_times` exactly. A strict "below the bound" count is off by up
  to 59 s per zone. Zone times count every sample, moving or not.
- `threshold_pace` is a speed in m/s, not a pace, also on the Swim group
  with `pace_units: "SECS_100M"`: for example, 0.8 m/s is 100 / 0.8 = 125 s,
  so 2:05 per 100 m.
  `pace_units` is a display setting only (`MINS_KM`, `SECS_100M`, ...).
- `pace_zones` are percentages of threshold speed, ascending, with 999 as the
  open top. The Run group has the intervals.icu default `[77.5, 87.7, 94.3,
  100, 103.4, 111.5, 999]`, named Zone 1 to Zone 5c. Checked on two runs: a
  run at 89.5% of threshold speed has most of its `pace_zone_times` in zone 3
  (87.7-94.3%), and a run at 96.4% has most in zone 4. Read as percentages of
  pace (time per km), both runs would be in the top zones. The Swim group has
  no pace zones on this account.
- `power_zones` on the ride group look like percentages of FTP
  (`[55, 75, 90, 105, 120, 150, 999]`), but no activity on this account has
  power-meter data to check them. `get-athlete-zones` reports `ftp` only.

HR curves:

- `GET /athlete/0/hr-curves.json?type=Run&curves=90d,1y` returns 200 with
  athlete id `0`. The spec marks `f1`, `f2` and `f3` as required; every call
  left them out and got 200.
- Shape: `{ list[{ id, label, start_date_local, end_date_local, days,
  moving_time, training_load, weight, secs[], values[], activity_id[] }],
  activities{} }`. `secs` is a duration in seconds, `values` the best average
  heart rate in bpm over that duration, and `activity_id` the activity that
  set it; the three are index-aligned. The `activities` map has the same
  fields as the pace-curves map and no `type`.
- The `secs` grid is fixed: every second to 60 s, then steps of 5 s to 120 s,
  10 s to 300 s, 30 s to 600 s, 60 s to 3,600 s, and 300 s after that. It
  stops at the longest activity in the window. So 60, 1,200, 1,800 and
  3,600 s are exact grid points when the window has an activity that long.
- `start_date_local` is the first day of the window; `end_date_local` is local
  midnight after today. `90d` covers 90 days including today.
- `type` picks the settings group: `type=TrailRun` returns the same curve as
  `type=Run`, and `type=Swim` a different one. `type=Rowing` (an Other-group
  type) and a call with no `type` also return the Run curve, so a curve for
  an Other-group type cannot be trusted. An unknown type returns 422.
- A window with no activities returns `{"list":[],"activities":{}}`: the
  curve id is missing from `list`.
- Run curves never rise with duration. Swim and ride curves rise by a few bpm
  in places, and a ride curve falls below 60 bpm at its longest durations,
  which looks like heart-rate dropouts (sent as 0) averaged in. A dropout can
  lower a best, not raise it.
- intervals.icu's own LTHR rule (from its `LTHR_UP` achievements, the
  `icu_achievements` entries on an activity): `point.secs` is 1,200 or 3,600.
  For a 20-minute point the new LTHR (`value`) is 98% of the point's heart
  rate, rounded, and `message` reads "98% of 20m at N bpm" (12 of 12 such
  achievements). For a 1-hour point `value` equals the point's heart rate,
  and `message` reads "1h at N bpm" (1 of 1). `get-athlete-zones` uses this
  rule on the 90-day curve (`lthrEstimate` in `athleteZones.ts`). Not
  verified: whether an `LTHR_UP` also changes the settings by itself.
## Pace zone time on an activity (2026-11-01, #308, live read-only)

Checked on 15 runs from 1 to 31 October 2026, a recent run (`i203735252`,
saved as `activity-pace-zones.json`, thresholds and heart rate zones
rewritten the way the other fixtures are) and the Run sport settings:

- A run carries its own `pace_zones` (the settings' percentages of threshold
  speed, 999 the open top), `threshold_pace` (m/s), `pace_zone_times`,
  `gap_zone_times` (seven entries each) and `use_gap_zone_times`. All 15 runs
  had `pace_zones` and `use_gap_zone_times: true`; a Walk, a swim and a
  strength session had all three null.
- The activity's `threshold_pace`, `pace_zones` and `use_gap_zone_times`
  equal the Run settings' for the recent run, so the activity is the same
  setting as it stood when processed. An older run (`i189807578`, which the
  2026-09-24 `activity.json` fixture predates a threshold pace for) now
  carries `pace_zones` too, with a different `threshold_pace` from today's
  settings. So the zone bounds belong to the activity, not to today's
  settings, as for heart rate.
- Both time arrays add up to about the moving time (1,717 s and 1,716 s for
  1,713 s; heart rate zone times, 1,722 s, count every sample). They are not
  the same distribution: `pace_zone_times` was `[123, 665, 723, 203, 3, 0,
  0]` and `gap_zone_times` `[177, 704, 347, 281, 82, 71, 54]`, grade
  adjustment moving time into the faster zones on a hilly run.
  `use_gap_zone_times` says which one intervals.icu's own zone view shows.
- `get-activity-zones` reads `use_gap_zone_times` from the activity, not from
  a second sport-settings request. A zone's bounds in m/s are
  `threshold_pace * percent / 100`; pace is its inverse (1000 / m/s seconds
  per km), so zone 1 is the slowest pace and the 999% zone has no fast limit.

## Interval search and bulk activity reads (2026-10-08, #84, live read-only)

29 read-only GETs against one account. Its runs are Apple Watch runs with device laps.

`GET /athlete/{id}/activities/interval-search?minSecs&maxSecs&minIntensity&maxIntensity&minReps&maxReps&type&limit`:

- Athlete id `0` works.
- `minSecs`, `maxSecs`, `minIntensity` and `maxIntensity` are required. A missing one returns 422 with a JSON body `{status, error}` that names the parameter.
- `limit` must be 100 or less. `limit=400` returns 422 "limit must be <= 100".
- It returns full Activity rows (185 keys, the same as `search-full`), newest first, with no `icu_intervals`.
- It searches all history, not a date window: results went back 16 months.
- It searches every sport. A wide band returned Run, Ride, Swim, OpenWaterSwim, Pilates, WeightTraining and Workout rows. Filter the sport on the client.
- The activity whose reps define the band is in the results.
- It matches RECOVERY intervals too. A band that fits only the 90 s jog recoveries of a 5 x 1 km session returned that session.
- `type` is a workout target (`AUTO`, `POWER`, `HR`, `PACE`), not the interval label and not the sport. Another value returns 422. On this account `type=HR` returned the same rows as no `type`. `AUTO`, `PACE` and `POWER` returned `[]`, also with intensity 0-300. `get-interval-analysis` sends no `type`.
- The match rule cannot be reproduced from an activity's current `icu_intervals`. With `minReps=5&maxReps=5`, 1 of the 4 returned runs had only 1 interval in the band, and 2 runs with 5 such intervals were not returned. Treat the result as candidates, and check each candidate from its own intervals.

Interval `intensity`:

- An interval's `intensity` is a whole percent of the sport's threshold: heart rate or pace, per the athlete's settings.
- On this account's runs it is `floor(average_heartrate * 100 / lthr)`, with the activity's own `lthr`, for all 341 intervals with heart rate across 30 runs. So it is heart rate as a percent of LTHR, although the Run sport settings also have a threshold pace.
- On this account's swims it is pace: `floor(average_speed * 100 / threshold_pace)` on all 6 WORK intervals of a pool swim and all 23 of an open-water swim (from the saved #86 probes, no new request). The pool swim's RECOVERY intervals have a null `intensity`.
- The activity's `icu_intensity` is a different number. For runs it is within 1 point of `gap` as a percent of the activity's `threshold_pace` (100 of 108 runs in 2026). Do not compare it with an interval's `intensity`.
- The Run sport settings have `interval_display: "POWER_HR_PACE"` and `load_order: "POWER_PACE_HR"`, and there is no power data. So interval intensity probably uses the first metric with data in the display order, and activity intensity the first in the load order. This is an inference from one account.
- `get-interval-analysis` builds its search band from the intervals' own `intensity` values, so the band does not depend on which metric they use.
- The three #84 fixtures (`activity-repeats`, `activities-similar`, `interval-search`) are trimmed by hand from live reads: fields kept, intensity recomputed against the synthetic LTHR, names `<Type> N`.
- An interval's `zone` places it in the athlete's real zones. No tool reads it. The fixture capture nulls it, and it rewrites a run interval's `intensity` against the synthetic LTHR (any other sport's to null), because both give away the real thresholds.

`GET /athlete/{athleteId}/activities/{ids}`:

- Athlete id `0` works. `ids` is a comma-separated list of `i`-prefixed ids. A bare numeric id is dropped.
- A repeated id and an unknown id are dropped with no error: 21 ids with one repeat and one unknown id returned 19 rows.
- Rows do not come back in request order. On 4 reads they came back oldest first by `start_date_local`. Key the result by `id`.
- `?intervals=true` adds `icu_intervals` and `icu_groups` to every row, the same as `GET /activity/{id}?intervals=true`. Without it, the rows have no `icu_intervals` key at all (absent, not null), the same as list and search rows.
- `fields=` is ignored: full rows come back.
- Size: 19 runs with intervals were 430 KB to 709 KB, read in about 1 s.
## Achievements, HR recovery, swims and gear (2026-10-08, #86, live read-only)

Seven GETs, plus the 2026 activity list from an earlier probe. One request
scanned all history before 2026 with `fields=`
(`GET /athlete/0/activities?oldest=2023-01-01&newest=2025-12-31&fields=id,type,start_date_local,icu_achievements,icu_hrr,gear,lengths,pool_length,distance,moving_time`).
`fields` returns only the named keys and leaves out null values, so 640
activities came back in 86 KB.

**Achievements (`icu_achievements`)**
- Activity rows (`GET /athlete/0/activities`) and `GET /activity/{id}` both
  carry it. It is `null` when the activity set nothing. An empty array was
  not seen.
- Only `LTHR_UP` was seen: 14 activities between October 2024 and May
  2026 (3 runs, 11 pool swims), in a scan of all history from December
  2023 to October 2026. Shape: `{ id: "lthr", type: "LTHR_UP",
  message, value, secs: null, distance: null, pace: null, watts: null,
  point: { start_index, end_index, secs, value } }`.
- `value` is the LTHR in bpm that intervals.icu estimated from the effort.
  `point` is the heart-rate curve point behind it: `secs` is the effort
  length (3600 or 1200 s) and `value` its HR. For a 1 h point, `value`
  equals `point.value` and `message` reads "1h at N bpm". For a 20 min
  point, `value` is 98% of `point.value`, rounded, and `message` reads "98%
  of 20m at N bpm".
- The estimate is per sport. Each sport has its own `lthr` on its
  activities (one value per sport over all of 2026, and Swim's differs from
  Run's). On both 2026 activities with an LTHR_UP (a run and a swim),
  `value` is above the activity's own `lthr`.
- An LTHR_UP does not show that the sport settings changed. On this
  account, every later activity of the same sport still carries an `lthr`
  below the achievement's `value` (63 of 63 runs, 23 of 23 swims; checked
  2026-10-09 on the 2026 activity list, counts only). The activity's `lthr`
  is not shown to be the setting before the rise either. So the tools call
  `value` an estimate and never "the new LTHR", and the text names the
  activity type ("Swim LTHR up: N bpm estimated").
- `BEST_PACE`, `BEST_POWER` and `FTP_UP` were not seen (no power meter, and
  no pace best in this account's history). Their `value`, `secs`,
  `distance`, `pace` and `watts` are not verified. `get-activity` reports
  `type`, `message`, `value`, the effort length (`secs`, else `point.secs`)
  and `distance` as sent. It reads `value` as bpm for `LTHR_UP` only.
- The client parses `icu_achievements` and `icu_hrr` with a fallback to
  `null`, so a malformed entry cannot fail every read of the activity.

**HR recovery (`icu_hrr`)**
- Shape (OpenAPI `HRRecovery`): `{ start_index, end_index, start_time,
  end_time, start_bpm, end_bpm, average_watts, hrr }`. It is `null` when
  intervals.icu found no recovery.
- On all 121 activities that have it (December 2023 to October 2026),
  `end_time - start_time` is 60 and `hrr` equals `start_bpm - end_bpm`.
  `average_watts` was always null (no power meter).
- `start_time` and `end_time` are `time` stream values (seconds from the
  start) at `start_index` and `end_index`. `start_bpm` and `end_bpm` are the
  `heartrate` samples there. On the pool swim checked, the 60 s window holds
  32 samples, so an index is not a second.
- It is present on about a quarter of runs (27 of 110 in 2026) and a third
  of pool swims (9 of 26). It also appears on some open-water swims,
  virtual rides, strength and Pilates sessions. The window can be anywhere
  in the activity, not only at the end. It need not follow an effort
  either: on the pool swim checked, it starts 28 s before a WORK interval
  ends. So `hr_recovery`'s describe text does not say "after a hard
  effort".

**Swims**
- Pool swims carry `lengths` (a count) and `pool_length` (m; 25 or 50 on
  this account). Both are null on runs, rides and open-water swims.
- `average_cadence` on a swim is strokes per minute as intervals.icu counts
  them. The `cadence` stream summed over one 1,500 m swim gives 538.8
  strokes, and `average_cadence × moving_time / 60` gives 538.7. The
  `SWOLF` field equals `(moving_time + average_cadence × moving_time / 60)
  × 25 / distance` (seconds plus strokes per 25 m) on all 28 swims of 2026,
  pool and open water. `SWOLF` is also set on runs, where it has no
  meaning, sometimes as the string `"Infinity"`. `get-activity` reports it
  on swims only (`swimStrokeMetrics`).
- `average_stride` is `(distance / moving_time) / (2 × average_cadence /
  60)` on swims too: intervals.icu doubles the cadence as for a run.
  `average_step_length` (mm) is within -1% to +2.5% of `average_stride` on
  the 26 pool swims. Both are about half of the distance per stroke that
  intervals.icu's own stroke count gives (1.39 m against 2.78 m on the
  swim checked). So on a swim neither field is a step length or a distance
  per stroke. `get-activity` reports the step-based fields (ground contact
  time, vertical oscillation, step length) only for the step-cadence types
  (`isRunning`, `packages/data`), on intervals as on the whole activity.
- Swim intervals (`?intervals=true`): WORK intervals carry
  `average_cadence`, `average_step_length` and `average_stride`. RECOVERY
  intervals have `distance`, `average_speed` and cadence null.
- A swim interval's `moving_time` equals its `elapsed_time`, so it counts
  the rests at the wall inside the set. The activity's `moving_time` leaves
  them out. On the 1,500 m pool swim checked (2026-10-09, from the saved
  streams), the six WORK intervals sum to 1,610 s, and the `distance`
  stream holds 1,489 s of movement in total, equal to the activity's
  `moving_time`. The first WORK interval holds 499 s of movement in its
  520 s. So each interval's pace per 100 m is slower than the activity's,
  and the activity pace can be faster than every rep. A run interval's
  `moving_time` does leave stops out (one fixture lap: 237 s of 311 s).
- The streams give a swim interval's real moving time (2026-12-28, #683, live
  read-only, the 13 pool swims since March 2026). The seconds that `moving`
  counts (`deriveMoving` with `velocity_smooth`) between an interval's
  `start_index` and `end_index`, summed over the WORK intervals, are within 1 s
  of the activity's `moving_time` on all 13, against 121 to 505 s too many
  from the intervals' own `moving_time`. Without `velocity_smooth` the turns
  stay in, 54 to 111 s too many. On the one open-water swim (its track had
  129 m) the streams gave 1,109 s of a 2,500 s `moving_time`, so
  `swimIntervals.ts` uses the streams only when the whole swim agrees within 2%.
- Open-water swims: `lengths`, `pool_length` and `average_step_length` are
  null. `average_cadence` and `average_stride` are set from a summary rate
  (there is no `cadence` stream). Their intervals were 100 m auto-laps with
  cadence null.

**Speed basis**
- The activity's `pace` field is a speed in m/s, despite its name. It
  equals `distance / moving_time` on all 148 activities with a distance in
  2026 (runs, pool and open-water swims, rides, a walk).
- The activity's `average_speed` is the device's figure and differs from
  it: by a median 9% (up to 19%) on swims and rides, and 0.3% on runs.
- On intervals, `average_speed` equals `distance / moving_time` (48
  intervals of two runs, a pool swim and an open-water swim). No interval had
  `average_speed` without a distance.
- The tools compute every pace and speed from `distance / moving_time`:
  pace per km through `paceFromDistanceTime`, and pace per 100 m and km/h
  through `sportSpeed` (both in `utils/running.ts`). A swim slower than
  0.3 m/s (`MIN_MOVING_SPEED_MPS`, one broken open-water recording) gets no
  pace.

**Gear**
- On 2026-10-08, activity rows and `GET /activity/{id}` still send `gear:
  { id, name: null, distance: null, primary: null }`.
- `GET /athlete/0/gear` items also carry `athlete_id` (equal to the
  activity's `icu_athlete_id`), `activity_filters`, `component`,
  `component_ids`, `notes`, `purchased`, `time` and `use_elapsed_time`.
- The gear id on every activity with gear is in that list, and the item's
  `activities` count matches. `get-activity` and `get-running-summary` read
  the name from the cached list (10 minutes). When the id is not in the
  cached list (gear added since it was cached), they read the list once
  more past the cache. They do not use an item whose `athlete_id` differs
  from the activity's `icu_athlete_id`.
## Past windows (2026-10-08, #80, live read-only)

- `GET /athlete/0/wellness?oldest=&newest=` includes both bounds: a read from
  2026-01-01 to 2026-04-12 returned 102 rows, one per day, each with `ctl` and
  `atl`. A past day's row is the same in a 7-day read and in a 102-day read.
  With `fields=`, only the requested keys come back.
- `GET /athlete/0/activities` reads a date-only `oldest` and `newest` as whole
  local days: `oldest` and `newest` set to one date returned an activity that
  started in the evening of that day, and `newest` set to the day before left
  it out.
- Wellness has rows after today. A read that ran 7 days past today returned a
  row for every future day, with `ctl` and `atl`, and with `ctlLoad`/`atlLoad`
  from planned workouts. These rows are intervals.icu's own projection, not
  records. `GET /athlete/0/activities` returned `[]` for the same dates. So a
  look-back window must end today or earlier: `resolveWindowEnd`
  (`utils/localDate.ts`) refuses a `newest` after today.
- A past window behaves like a window that ends today. A run-only runway
  counted back from a past `newest` (234 days, then 8 listing requests of at most
  31 days; one request since #321) and a whole-body wellness read to a past `newest` returned complete
  data, with no gaps. The cache needs no new rule: `intervalsCacheTtl` keys on
  the full URL, and a past window builds the same URL shape.

## Weather (2026-10-10, live read-only, run i195596014 and three others)

- The activity record has two temperature sources and no humidity.
  `average_weather_temp`, `average_feels_like`, `average_wind_speed` and the
  other weather fields come from intervals.icu's own weather service, and
  are null when it has no weather for the activity. On 2026-10-10 that was
  every activity of the last year on the account checked. It no longer is:
  see [the next section](#wind-rain-and-weather-coverage-2026-12-24-live-595).
  The OpenAPI spec has no humidity or dew point field on `Activity` or
  `ActivityWeatherSummary`.
- `average_temp` is the uploaded file's own average temperature, the FIT
  session's `avg_temperature`. 224 of the 315 activities had one. HealthFit
  (the Apple Watch exporter on this account) writes Apple Health's workout
  weather there: 18 °C on i195596014, as its own export said. On a Garmin
  file the same field is the watch's sensor, which a wrist warms.
- `GET /activity/{id}/file` returns the original upload as raw bytes
  (`application/octet-stream`, a FIT file here, 155 KB for a 1 h run, not
  compressed). HealthFit adds developer fields to the session, among them
  `SESSION WEATHER HUMIDITY` (uint16, no scale in its field description):
  8700 on i195596014, which is 87% in hundredths of a percent. Three other
  runs gave 6400, 6000 and 6900 with 16, 22 and 22 °C. None of the four had
  standard `weather_conditions` messages (global 128), which Garmin watches
  record with `temperature` and `relative_humidity`. `fitWeather.ts` reads
  both, and `activityWeather.ts` computes the dew point from the file's own
  temperature and humidity.

## Wind, rain and weather coverage (2026-12-24, live, #595)

Checked on outdoor runs with weather on one account.

**Invariant: no read tool may call `GET /activity/{id}/map?weather=true`, and
`weather-summary` is read only for an activity whose own record already has
wind values.** The map GET is a write. On an outdoor activity with no weather
it fetches the weather, analyses the activity again and stores the result
(`analyzed` moves to the time of the call). Activities changed this way in the
check: they gained weather fields and a `route_id`, and one that was not fully
analysed before also got a new load and zones, which moved fitness and fatigue
on later days. Whether `weather-summary` alone can do the same was not
isolated, so it is treated as if it can (`getActivityWeatherSummary` in
`intervalsClient.ts`, `loadWindByHalf` in `activityWeather.ts`).

- Source: Open-Meteo, for supporters only, since November 2024 (forum
  announcement). An older activity gets weather when it is analysed again. On
  this account nearly every outdoor run has it from late October 2026, and few
  before. The API does not say at which height the wind is, so the tools call
  it modelled wind.
- `average_wind_speed` and `average_wind_gust` are m/s, also when the
  athlete's setting is km/h: times 3.6 they match the km/h text in the
  summary's `description`.
- `prevailing_wind_deg` is where the wind comes from (180 is a south wind), as
  one of 16 sectors, cut to an integer (22, 45, 337). Headwind shares
  recomputed from `latlng` agree with this reading and not with the opposite.
- `headwind_percent` and `tailwind_percent` are 0 to 100: the share of samples
  whose heading is within 56.25 degrees (5 of 16 sectors) of straight into the
  wind, or straight away from it. The rest is crosswind. The share says
  nothing about wind strength. Over a whole run the two are nearly equal (the
  median gap was about 2 points), because most runs return to their start.
- Rain is mm per hour in the wettest hour, not a total. `max_rain` on the
  activity is about rain plus showers; on `weather-summary` it leaves out
  `max_showers`. The tools use the activity's.
- `GET /activity/{id}/weather-summary?start_index=&end_index=` gives values
  for part of an activity. The indexes are raw stream indexes (a sample with a
  null `time` counts, see `rawStreamIndex`), and `end_index` is exclusive and
  defaults to the end. Past the stream length: HTTP 500. End before start:
  422. Equal: 200 with null wind and shares of 0. The minutes in `description`
  are wrong for a part.
- Each interval of `?intervals=true` has the same wind fields, so wind per lap
  would need no extra request (not used yet).
- Without weather the activity's fields are null, but `weather-summary`
  answers 200 with null wind and 0 for rain, showers, snow and clouds. That is
  not a dry run. One run had `has_weather: false` with wind values on its
  record. So check `average_wind_speed`, not the flag and not the zeros. Not
  seen: an indoor run with GPS.
- The note thresholds (`WIND_NOTE_*` in `activityWeather.ts`): 20 points of
  headwind share between two runs, 30 between two halves, in at least 3 m/s
  (either run; for halves, the half with the larger share). A
  wind direction 22.5 degrees off moves a run's share by up to about 10 points
  and the difference between halves by up to about 26 (p90). The 3 m/s floor
  is a judgment. No effect on pace was tested.

## Moving time (2026-10-10, live read-only, run i195596014)

One 12.03 km run gave three paces in three tools: 5:08, 5:05 and 5:11 /km.
They come from three moving times, and each tool now names its source
(`moving_time_source`):

- `moving_time` is 3,700 s (5:08 /km): intervals.icu's own rule.
- The streams have 7 auto-pause gaps of 199 s in total, so elapsed time
  (3,871 s) minus the gaps is 3,672 s (5:05 /km). The FIT session's
  `total_timer_time`, the watch's own timer, is 3,671 s. The stream tools
  count this one (`moving`, "streams").
- The one WORK lap's `moving_time` is 3,731 s over 12.01 km (5:11 /km), more
  than the activity's: intervals.icu's rule for a lap is its own too
  ("lap").
- `average_speed` is 3.277 m/s, which is distance over the 3,671 s timer,
  not over `moving_time`. So every activity pace is distance over
  `moving_time`, as `sportSpeed` documents; view-cadence-trends used
  `average_speed` and now does the same.

intervals.icu's rules are not published, and copying them would change on
the next server update, so the tools label the source rather than recompute
a single time.

## Wellness and gear writes (2026-10-27, #81, #85)

How it was checked: live reads only (`GET /athlete/0/wellness/{date}`,
`GET /athlete/0/gear`), plus the intervals.icu web app's own code
(`https://intervals.icu/assets/index-tL6Ej919.js`, read 2026-10-27), which
shows the requests its wellness dialog and gear pages send. No live write
was made. `update-wellness` and `update-gear` send the same requests the web
app sends.

**Wellness**

- `GET /athlete/0/wellness/{date}` answers 200 for a date with no record:
  `id` is the date and every field is null (`tempWeight` and
  `tempRestingHR` are `false`). Checked on 2030-01-01. Today's record
  (2026-10-27) had every subjective field, `comments` and `locked` null.
- The record carries `sleepQuality`, `injury` and `locked`, plus fields the
  spec does not list (`floorsClimbed`).
- Scales, from the web app's wellness dialog. Every score is 1 to 4, and 1
  is the best state:

  | Field | 1 | 2 | 3 | 4 |
  | --- | --- | --- | --- | --- |
  | `soreness`, `fatigue`, `stress` | Low | Avg | High | Extreme |
  | `mood` | Great | Good | OK | Grumpy |
  | `motivation` | Extreme | High | Avg | Low |
  | `injury` | None | Niggle | Poor | Injured |
  | `sleepQuality` | Great | Good | Avg | Poor |
  | `hydration` (not written) | Good | OK | Poor | Bad |

- The athlete's "invert" chart option (`invertSubWellness`) shows `5 - value`
  in charts only. The stored value does not change.
- Clearing: on save, the dialog sends `-1` for a numeric field the athlete
  cleared, and `""` for cleared comments. `update-wellness` does the same.
- `locked`: the dialog's help text says it "Prevent[s] updates to wellness
  data on this day by integrations with other services and the API". The
  dialog sends `locked` only when the athlete touches the toggle.
  `update-wellness` never sends it, so a day it writes stays unlocked, and a
  device sync later the same day can still write to it.
- The spec says `PUT /athlete/{id}/wellness/{date}` changes "only fields
  provided".
- Not verified live: that a PUT on a date with no record creates one, that a
  device sync after a manual PUT still lands (#81's acceptance check), and
  what a PUT on a locked day returns (`update-wellness` warns from the
  re-read either way). Each needs one approved live write.

**Gear**

- `GET /athlete/0/gear` on 2026-10-27: four shoes. `purchased` is
  `2026-09-01T00:00:00` on one and `2026-09-24` on three; `notes` is null on
  all; `activity_filters` is one rule on 71459
  (`{ id: 1, field_id: "type", code: null, operator: null, value: ["Run"], not: false }`)
  and null on the others; `reminders` is `[]` on all. Items also carry
  `time` (s), `use_elapsed_time`, `component` and `component_ids`.
- Retire: the web app sends `PUT /athlete/{id}/gear/{gearId}` with only
  `{ "retired": "<local YYYY-MM-DD>" }`, and `{ "retired": "" }` to put the
  item back in use.
- New reminder: `POST /athlete/{id}/gear/{gearId}/reminder` with
  `{ name, distance (m), time (s), activities, days }`. `update-gear` sends
  only `name` and `distance`.
- Reset: `PUT /athlete/{id}/gear/{gearId}/reminder/{reminderId}?reset=true`
  with an empty body `{}`. The web app never sends `snoozeDays`, though the
  spec marks it required, and has no snooze control. The dialog shows "Usage
  calculated since {date}" and "Remember to reset reminders if you want to
  receive more of these emails in future", so a reset restarts the usage
  count and re-arms the reminder email.
- Every gear write answers with the gear item.

**Gear live write check (2026-10-27, user-approved, #85)**

Two writes on one pair of shoes (71459, 176.9 km), approved by the user
before running, through `updateGearTool.execute` with the real key:
`addReminderKm: 700` with `reminderName: "Replace shoes"`, then
`resetReminderId` on the new reminder. The reminder stays on the shoes as a
real one; `update-gear` has no delete, so remove it in the web app if it is
not wanted.

- A reminder in the gear list has `id`, `gear_id`, `name`, `distance` (m),
  `time`, `activities`, `days`, `last_reset`, `starting_distance` (m),
  `starting_time` (s), `starting_activities`, `snoozed_until`,
  `percent_used`, `distance_used` (m), `time_used`, `activities_used` and
  `days_used`. A field the POST did not send (`time`, `activities`, `days`)
  is 0, not null.
- A new reminder counts from the moment it is added:
  `starting_distance` was the item's whole distance (176906.7 m) and
  `distance_used` was 0. So the usage that `update-gear`'s reply echoes for
  a new reminder is 0, not the item's total.
- `last_reset` is the start of the local day, not the time of the write. A
  reminder added in the afternoon in Sydney on 2026-10-27 had
  `last_reset: "2026-10-26T13:00:00.000+00:00"` (00:00 AEDT).
- So a reset on the day the reminder was added (or last reset) leaves
  `last_reset` as it was. The reset answered 200, and the re-read was the
  same as before. Before this check, `update-gear` warned that such a reset
  "could not be confirmed". It now treats a drop in `distance_used` as a
  confirmation too, and when `last_reset` already shows today with no usage
  counted, it says the re-read cannot show the reset instead of warning.
- Not verified live: that a reset moves `starting_distance` to the item's
  current distance (no run was logged between the add and the reset), and
  what `snoozed_until` holds.

## GAP model and the `ga_velocity` stream (2026-11-19, #508, live read-only)

- The activity field `gap_model` names the model behind `activity.gap` and `interval.gap`. All 193
  runs from 2025-01-01 have `STRAVA_RUN`; rides, swims, walks, strength and Pilates have `NONE`.
  The Run sport settings have the same field. The OpenAPI enum has only these two values.
- `GET /activity/{id}/streams.json?types=ga_velocity` returns intervals.icu's own grade-adjusted
  speed in m/s, one sample per `time` sample. The activity's `stream_types` never lists it. A
  sample is null where `velocity_smooth` is null (12 of 6178, 157 of 11114 and 27 of 7434 on
  three runs; these are around stops). JSON size: 60 KB, 72 KB and 107 KB for runs of 17, 22
  and 34 km.
- A request that names `ga_velocity` for a ride, a swim, a walk or a strength session answers
  200 and leaves the stream out. The indoor run (see the indoor section) has no `ga_velocity`
  and `gap: null`, with `gap_model: "STRAVA_RUN"`.
- `activity.gap` is the plain mean of the non-null `ga_velocity` samples: 2.9686 against
  2.9691 m/s, 3.2100 against 3.2103, 3.1163 against 3.1163. `interval.gap` is the same mean
  over the interval's samples (mean absolute difference 0.0001 to 0.002 m/s on laps longer
  than 60 samples; 0.015 m/s with 30-sample laps included). The sum of `ga_velocity` times
  the sample's seconds, divided by `interval.moving_time`, is wrong by up to 0.5 m/s on a lap
  with stops.
- `ga_velocity` follows the corrected elevation. On three runs with
  `use_elevation_correction: true`, the factor `ga_velocity / velocity_smooth` correlates with
  100 m grade from `fixed_altitude` at r 0.72 to 0.76, with `grade_smooth` at r 0.80 to 0.89,
  and with 100 m grade from `altitude` at r 0.04 to 0.46. Not verified: a GPS run with
  correction off (this account has none; the only run with `false` is the indoor run).
- The factor by `grade_smooth` (mean of the samples in a 3-point band, sd 0.00 to 0.07), the
  same on all three runs:

  | Grade % | -18 | -15 | -12 | -9 | -6 | -3 | 0 | 3 | 6 | 9 | 12 | 15 | 18 |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Factor | 1.02 | 0.95 | 0.90 | 0.88 | 0.88 | 0.92 | 0.99 | 1.09 | 1.23 | 1.40 | 1.61 | 1.85 | 2.10 |

  The smallest factor is 0.874. The Minetti curve gives 0.64 at -9% and 1.35 at 6%, so the
  two models differ most on a descent.
- `distance` times `ga_velocity / velocity_smooth` does not give `activity.gap`: it was 4 to
  7 s/km slow on the three runs, because the two speed streams are smoothed differently.
- As a plan for race splits (2026-12-28, #617, live read-only): on the ten hilliest
  runs over 9 km since March 2026, each km's share of the effort from the table above
  and the 100 m grade was compared with its share from `ga_velocity / velocity_smooth`,
  both scaled to a mean of 300 s/km. RMS difference in km pace with `fixed_altitude`: 3 to
  10 s/km (worst km 34), against 5 to 17 with Minetti (worst km 62) and 7 to 33 for even
  splits. The whole-run cost was 1% to 3% lower than intervals.icu's. With the recorded
  `altitude` the table was 2 to 29 s/km off. That is no evidence for the corrected elevation,
  because `ga_velocity` is made from it (#682). Noise around the 100 m grade was 1.4 to 2.8 points (RMS), under the warning limit of 3.
- What the server does (`resolveGapModel`, `gapBasis` in `hillAnalysis.ts`): when the activity
  has `gap_model: "STRAVA_RUN"` and a `ga_velocity` stream, and the analysis reads the
  elevation intervals.icu used, every grade-adjusted pace is the moving-time mean of
  `ga_velocity` over the samples that have one. On five runs (17 to 42 km, 318 to 693 m of
  gain) the whole-run GAP from `get-split-analysis` is equal to `get-activity`'s
  `gap_min_per_km` to the second. The Minetti numbers for the same runs on the recorded
  altitude were 10 to 25 s/km slower. Other cases use Minetti and say so (`gap_model`,
  `gap_note`).

## Form as a percentage of fitness (2026-11-19, #512, live read-only and forum)

- `GET /athlete/0` has `icu_form_as_percent` (boolean). On this account it is `false`
  (2026-11-19), so the web app shows absolute form and nothing was compared with a percent view.
- The formula is from the intervals.icu forum guide to the fitness page, not from the API:
  form as a percentage is (Fitness − Fatigue) × 100 / Fitness. Its example: fitness 100 and
  fatigue 130 give -30 in the two views; fitness 15 and fatigue 19.5 give -4.5 absolute and
  -30%. The guide puts -30 "right at the Green/Red zone limit", so -30% is the limit of the
  "high risk" zone. The forum says percent is the default for new athletes.
- Not verified: the limits of the other zones in the percent view (a common statement is
  transition above 20%, fresh 5% to 20%, grey -10% to 5%, optimal -30% to -10%), and whether
  the web app rounds the percentage. The server does not use those limits: its fresh band is
  its own rule (`FRESH_FORM_PCT` in `fitnessTrend.ts`).
- Not verified live: that `get-fitness-trend`'s `form_percent` for a day is equal to the web
  app's number with the setting on. To check it, an athlete must turn the setting on, which is
  a change to the athlete's settings.
- The athlete record is never cached by `FetchClient` (it has `icu_api_key`), so
  `loadFormDisplay` (`formDisplay.ts`) keeps only this boolean, for one hour.

## fixed_heartrate and raw_watts streams (2026-11-19, #511, live read-only)

intervals.icu serves two stream pairs: `heartrate`/`fixed_heartrate` and
`watts`/`raw_watts`. On this account, the two sides of each pair are always equal.

- Scan: every activity from 2025-11-02 to 2026-11-19 with heart rate or power,
  332 activities (155 runs, 77 strength, 41 Pilates, 37 swims, 9 rides, 9 walks,
  4 other). One request per activity, `types=heartrate,fixed_heartrate,watts,raw_watts`.
  All 332 answered 200. All data comes from one device (`Watch7,5`, HealthFit upload).
- `fixed_heartrate` came back on 331 activities. On all 331 it has the same length
  as `heartrate` and the same value at every index.
- `fixed_heartrate` does not fill dropouts. 73 activities have 0 samples in
  `heartrate` (see "Heart-rate dropouts"). `fixed_heartrate` has the same 0 samples
  at the same indices. Example: run i189757825 has 292 zeros in both.
- `raw_watts` came back on 155 runs (all runs with `watts`). On all 155 it is equal
  to `watts` at every index. The 9 rides have no power stream.
- The OpenAPI description of `GET /activity/{id}/streams{ext}` says: "this endpoint
  will return 'fixed_watts' as 'watts'. If 'raw_watts' is asked for or types is null
  then the 'watts' stream is renamed to 'raw_watts'." So `watts` is the
  spike-corrected stream when a `fixed_watts` exists, and `raw_watts` is the device
  power. On this account `fixed_watts` is always empty and `icu_power_spike_threshold`
  is null on all 333 activities, so no correction was applied and the two are equal.
  With `types` left out, the response named the stream `watts`, not `raw_watts`
  (run i211944335). That agrees with the description only if the rename happens
  when a `fixed_watts` exists. This is not verified.
- The OpenAPI document does not describe `fixed_heartrate`. It is not in any
  activity's `stream_types`, and a request with `types` left out does not return it.
- intervals.icu's own heart-rate numbers leave out the zero samples. Run i189757825:
  `average_heartrate` 161; the mean of the positive samples is 160.8, the mean
  with zeros is 154.5. `max_heartrate` 180 is the stream maximum. `icu_hr_zone_times`
  `[483, 2843, 2661, 1177, 20]` (sum 7,184 s) is exactly the count of positive
  1 s samples per zone, with each `icu_hr_zones` bound inclusive at the top
  (7,476 samples less 292 zeros). `max_heartrate` equals the `heartrate` maximum on
  all 331 activities. This matches `loadIntervalsStreams`, which maps 0 to `null`.
- Power numbers cannot be checked here: `icu_average_watts`,
  `icu_weighted_avg_watts`, `power_load` and `icu_ftp` are null on every activity,
  because the account has no FTP for Run.
- Not verified: what makes `fixed_heartrate` differ from `heartrate` (probably an
  edit or a fix in the intervals.icu web app), and which side intervals.icu uses
  when they differ. An account with power-meter rides and a power spike threshold
  is needed to see `fixed_watts`.

## Ignore marks on an activity (2026-11-19, #510, live write check, user-approved, one run)

One old run (5.3 km, 2025-06-04) got each mark in turn through `PUT /activity/{id}`, with a read
of the activity (with intervals), its streams, its HR curve and its pace curve 20 s after each
write. Each mark was then set back, and the last read shows all marks off.

- `PUT /activity/{id}` accepts `icu_ignore_hr`, `icu_ignore_time`, `ignore_pace`,
  `ignore_velocity` (booleans) and `ignore_parts` (a list of
  `{start_index, end_index, hr, pace, power}`); the response has the new value. `ignore_parts: []`
  reads back as `null`.
- **No mark changes the activity's own numbers.** With `icu_ignore_hr: true`, with
  `icu_ignore_time: true`, with `ignore_pace: true`, and with an ignored part of 300 samples
  for `hr` or for `pace`, these stay equal: `average_heartrate`, `max_heartrate`,
  `icu_hr_zone_times`, `hr_load`, `pace_load`, `icu_training_load`, `trimp`, `pace`, `gap`,
  `average_speed`, `pace_zone_times`, `gap_zone_times`, the first intervals (indices, average
  heart rate, `gap`) and the `time`, `heartrate`, `fixed_heartrate`, `velocity_smooth`,
  `ga_velocity` and `distance` streams (same length, same nulls, same values).
- What does change: an ignored part with `hr: true` changes `GET /activity/{id}/hr-curve`, and
  one with `pace: true` changes `GET /activity/{id}/pace-curve`. `icu_ignore_hr: true` changed
  `polarization_index` from null to 1.55 and changed no curve of the activity. So the marks
  are for the curves (and, probably, for the athlete's curves and models, which were not
  read), not for the activity's summary.
- Result for the server: the stream tools keep the data, because a number computed without it
  would not agree with intervals.icu's number for the same activity. They add a warning
  (`ignoreWarnings` in `activityIgnore.ts`). `get-best-efforts` leaves an ignored pace part
  out, which agrees with the pace curve.
- Side effects of a write to an old activity, which stayed after the marks were set back:
  intervals.icu analysed the run again with its current rules. It added weather fields
  (`has_weather: true`, temperatures, wind), a `route_id`, a `submax_fatigue_test` and the tag
  `SFT`. With `ignore_velocity: true`, `moving_time` went from 1822 s to 1827 s (and `pace`,
  `trimp`, `average_stride` with it) and did not go back. So a write of any field to an old
  activity can change numbers that the write did not name.
- Not checked: `icu_ignore_power` (the account has no power meter data), the athlete's own
  HR and pace curves, and eFTP or threshold models.

## Indoor and treadmill runs (2026-11-19, #513, live read-only)

The account has one indoor run. A scan of every activity from 2018-01-01 to
2026-11-19 (928 activities; the first is from 2023) found one run with
`trainer: true` and no `latlng`: i50548661, 2024-09-26, 1.70 km. It is
also the oldest run on the account. No activity has type `VirtualRun`. The
other `trainer: true` activities are 5 `VirtualRide`s from 2024. All other
runs have `trainer: null` and a `latlng` stream. The list endpoint never
fills `start_latlng`, so a filter must use `trainer` or `stream_types`.

Activity record (`GET /activity/i50548661?intervals=true`):

- Apple Watch (`device_name` `Watch7,5`) through HealthFit: `source`
  `OAUTH_CLIENT`, `file_type` `fit`, the file name says "Indoor Running".
  Type is `Run`, not `VirtualRun`. Only this one device is checked.
- `trainer: true`. `stream_types` is `time, cadence, heartrate, distance,
  velocity_smooth`: no `latlng`, `altitude` or `fixed_altitude`.
- `use_elevation_correction: false`. `total_elevation_gain`,
  `total_elevation_loss`, `average_altitude`, `min_altitude` and
  `max_altitude` are all null. They are null on both laps too.
- `gap` is null (not equal to `average_speed`). `gap_model` is still
  `STRAVA_RUN`, `use_gap_zone_times` is `true` and `gap_zone_times` is null.
  `pace_zone_times` is filled.
- `start_latlng`, `end_latlng`, `route_id` and `timezone` are null.
  `has_weather` is false. `average_temp` is 14 °C from the file, and
  HealthFit's humidity field is in the file too.
- `distance` 1700.94 m, `moving_time` 550 s, `elapsed_time` 609 s,
  `average_speed` 3.06 m/s, `pace` 3.0926 m/s (distance over
  `moving_time`). `recording_stops` is `[541, 581]`.

Streams (the 13-type superset, then `ga_velocity` and `fixed_altitude`):

- The response is 200 with 6 types: `time`, `cadence`, `heartrate`,
  `distance`, `velocity_smooth`, `step_length`, all 559 samples.
  `step_length` comes back although `stream_types` does not list it.
- `altitude`, `fixed_altitude`, `latlng`, `grade_smooth`, `watts` and the
  other dynamics types are left out. On a GPS run `grade_smooth` is computed
  on request; here it is not.
- `ga_velocity` is left out (a GPS run, i195596014, returns it).
  `types=gap` answers 422 `Invalid stream type [gap]`.
- 169 of 559 `heartrate` samples are 0 (dropouts, mapped to `null`).
- `GET /activity/{id}/map` answers 200 with `latlngs: []` and `bounds: null`.

Tool results on i50548661 (tool handlers called directly with the live key):

- get-activity, get-activity-laps, get-activity-zones: correct. HR and pace
  zones come out; pace zones say "not grade-adjusted". No text says that
  the run is indoors.
- get-running-summary: correct. The aerobic line says "raw pace, no
  elevation data; intervals.icu has none". The weather line shows 14 °C,
  humidity 84% and a dew point from the file. For an indoor run this is
  probably the outdoor weather (not verified).
- get-split-analysis: correct. "Grade source: none", and the verdict is
  "on the clock only".
- get-hill-analysis: refused, clear: "❌ Neither a grade nor an altitude
  stream is available: hill analysis needs elevation data." No false climbs.
- get-aerobic-analysis: correct, on raw pace. It warns that 6 minutes is too
  short for decoupling.
- get-interval-analysis: verdict correct ("not an interval session"). It
  calls the two stops at the end of the run "traffic light". That label is
  wrong for an indoor run. Fixed with #517: the reason says "short stop".
- get-running-dynamics: correct. It says that the device did not report
  ground contact time or vertical oscillation.
- get-activity-streams: correct. It lists `altitude`, `fixed_altitude` and
  `latlng` as missing.
- compare-activities (against outdoor run i195596014): pace, HR, efficiency
  and per-km rows are correct, on moving pace. Wrong at the time of the
  check: the indoor run showed "Elevation: 0 m" and the difference "+132 m",
  because a null `total_elevation_gain` became 0. Fixed with #509: the tool
  now prints "Elevation: no elevation data", `elevation_gain_m` is null, and
  there is no elevation difference.
- Route tools (code read, not called live): `loadRunStarts`
  (`startClusters.ts`) keeps type `Run`, so it reads the indoor run's
  streams. With no `latlng`, `trackFromStreams` returns null and the run is
  left out with the warning "had no GPS track". The result is correct, but
  it costs one stream read per indoor run in the 180-day window (fixed
  with #517: an indoor run gets no stream read, and `get-activity` and
  `get-running-summary` say that the run is indoors and report no weather).

## Weather forecast (2026-12-24, #592, live read-only)

One account with one enabled location, five reads over 36 minutes. The spec
types only the location fields, so parse defensively. `runConditions.ts` and
`loadRunConditions.ts` (`get-run-conditions`) are the readers.

- `GET /athlete/0/weather-forecast` returns `{forecasts: [...]}`. Each entry has
  `id`, `provider` (`OPEN_WEATHER` is the only one in the spec), `location`,
  `label`, `lat`, `lon`, `error` (null here), `daily` and `hourly`.
  `GET /athlete/0/weather-config` returns the same location fields plus
  `enabled`. The forecast response has no `enabled`, although the spec types it.
- Coordinates are only in `lat` and `lon` on the entry. `location` is a longer
  place string that can be more precise than `label`. Keep `label`, round
  `lat` and `lon` to 0.1 degrees at the parse (for Open-Meteo only), drop the rest.
- `daily` has 14 rows, today included. `hourly` has 40 rows in 3-hour steps
  (`mins` is always 180), so the last is 117 hours after the first.
- There is no `dt`. A row's `id` is local wall-clock time with no offset:
  `YYYY-MM-DD HH:mm`, or `YYYY-MM-DD` for a day. The 3-hour rows sit on the UTC
  3-hour grid, so their local hours depend on the offset. Whether the zone is the
  athlete's or the location's is not verified: both have the same offset here.
- Both row types have `pressure`, `humidity`, `dew_point`, `clouds`,
  `wind_speed`, `wind_gust`, `wind_deg`, `rain`, `snow` and
  `weather: [{id, main, description, icon}]` (`main` is always null). 3-hour rows
  add `temp` and `feels_like` as numbers. Daily rows have them as objects
  (`morn`, `day`, `eve`, `night`; `temp` also `min` and `max`) and add `sunrise`,
  `sunset` (`HH:mm`, local) and `moon_phase` (always 0, so not filled).
- Temperatures are in C: `dew_point` is the Magnus formula (17.368, 238.88) on
  `temp` and `humidity` within 0.002 degrees on all 40 rows.
- `feels_like` ignores wind in the mild range seen: the simple heat index from
  `temp` and `humidity` gives it within 0.01 degrees on 38 of 40 rows.
- Rain is mm, a total per row and not a rate: on three full days the 3-hour rows
  sum to the daily value within 0.01, on a fourth within 0.06. Snow was always 0;
  OpenWeather documents mm.
- Wind and gust are almost certainly m/s, whatever the athlete's `wind_speed`
  setting (KMH here). Values converted from 2-decimal m/s to km/h would all fit a
  multiple of 0.036 after rounding; 29 of 108 did, which is chance (28%).
  OpenWeather's metric unit is m/s. Not compared with another wind source.
- OpenWeather documents 3-hour rain as the volume for the last 3 hours, so a
  row's rain falls before its label. The data here fits both directions, so this
  is not verified live. A window should use the rows on both sides of it.
- The row for a time was still first 1.5 minutes after it and gone 11 minutes
  after it. A run that starts now has no row at or before its start.
- Daily `wind_speed` and `wind_gust` are the day's maximum. Do not use the daily
  `dew_point`: it pairs `temp.max` with one humidity value, so it reads too high,
  once above `temp.day`.
- Updates: every read, 9 minutes apart, changed the first 1 to 3 rows and today's
  daily row slightly (about 0.3 degrees at most). Later rows, rain and wind did not
  change in 36 minutes. No field says when the forecast was fetched. Response
  headers were not inspected.
- Not verified: several locations, a disabled one, none at all, a non-null
  `error`, a Fahrenheit account, a daylight saving change, and how often the later
  rows refresh. The location states need a `PUT` to test.

## Open-Meteo air quality (2026-12-24, #597, docs and three live reads)

`openMeteoClient.ts` is the reader, off unless `AIR_QUALITY` is on. Read live with
two generic city points, one in Europe and one in North America, and one bad
request.

- `GET https://air-quality-api.open-meteo.com/v1/air-quality` with `latitude`,
  `longitude`, `hourly=pm2_5,ozone,uv_index`, `timezone=auto` and
  `forecast_days=7` (the most) gives 168 hours from 00:00 today. No key.
- By default `hourly.time` is a local label that ignores a clock change in the
  range. The reader sends `timeformat=unixtime` and labels each hour in the
  answer's IANA `timezone`, as the docs advise. The intervals.icu rows may be in
  the athlete's zone instead (not verified, see above), so the tool warns when the
  two zones have another offset on the date.
- PM2.5 and ozone are µg/m³ and the UV index has no unit. The docs say that each is
  an instant value, not an average.
- Hours past the end of the model are null, not left out: from 4.3 and 4.6 days
  after the start of today in the two reads.
- Outside Europe the model (CAMS global) is about 45 km and 3-hourly, new every
  12 hours, so hourly values are smoothed. In Europe (CAMS ENSEMBLE) it is about
  11 km and hourly, new every 24 hours.
- An error is HTTP 400 with `{"error": true, "reason": "..."}`.
- Terms: non-commercial use, under 10,000 calls a day, 5,000 an hour and 600 a
  minute. CC BY 4.0, with credit to Open-Meteo and to CAMS.
- The Atmosphere Data Store lists both CAMS datasets
  ([global](https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts),
  [European](https://ads.atmosphere.copernicus.eu/datasets/cams-europe-air-quality-forecasts))
  under CC BY 4.0 (read 2026-12-24). The older Copernicus licence, which also asked
  for a statement that the Commission and ECMWF are not responsible, is not the
  one they name.
- Not verified: how well it follows real smoke. Compare it with official station
  data on a smoky day.

## OpenRouteService (route suggestions, verified 2026-11-03)

Base `https://api.heigit.org` since #538, key in `Authorization: <key>` (no
`Bearer`), on both endpoints. Each HeiGIT service has its own prefix:
directions at `/openrouteservice/v2/...`, place search (Pelias) at
`/pelias/v1/search`. The paths and fields below are relative to those
prefixes; the verification of 2026-11-03 was against the old host.

- **Host move (checked 2026-11-27).** HeiGIT deprecated
  `api.openrouteservice.org` on 2026-04-28, cut it to 10% of the plan quota on
  2026-08-27 and removed it on 2026-11-24. It now answers HTTP 410 to every
  request, with or without a key, with an HTML page titled "Deprecated HeiGIT
  API URL" (https://ask.openrouteservice.org/t/url-api-openrouteservice-org-removed/8189).
  The deprecation post maps `/v2/directions` to
  `api.heigit.org/openrouteservice/v2/directions` and `/geocode` to
  `api.heigit.org/pelias/v1`, and says existing keys already work there with
  their full quota. Without a key, both new paths answer 401
  `{"error": "Authorization field missing"}` from the gateway (a wrong path
  answers 404). Not yet checked with a key: the response bodies are taken to
  be unchanged, as the post says "everything else stays the same".

- Quota: `x-ratelimit-limit: 200` on directions, with `x-ratelimit-reset` as a
  Unix time about 24 h ahead, so this key allows 200 routes a day (and 40 a
  minute). Every rescale call counts. FetchClient reads only `Retry-After`; the
  daily limit shows up as a 429.
- `POST /v2/directions/foot-walking/geojson` answers
  `application/geo+json;charset=UTF-8` (FetchClient leaves it as text).
  Coordinates are `[lng, lat, elevation]` with `elevation: true`.
  `properties.summary.distance` (m), `properties.ascent`/`descent` (m, the
  raw sum of rises), `properties.segments[].steps[]` with `distance` and
  `name` (`-` when unnamed), `properties.extras.waytype.summary[]` with
  `value`, `distance`, `amount` (%).
- Waytype values seen around Sydney and San Francisco: 7 Footway
  (56-83% of most loops: OSM tags sidewalks as footways), 3 Street,
  6 Cycleway, 2 Road, 0 Unknown, 8 Steps, 4 Path, 9 Ferry. Path share is
  therefore a weak "off the road" signal; off-road share and crossings
  come from the local OpenStreetMap index instead.
- Ferries: without `options.avoid_features: ["ferries"]`, a "6 km" round
  trip from The Embarcadero came back with 24 km on waytype 9 (Ferry).
  Every request now sends it, and a route with any Ferry distance is
  dropped as a backstop.
- `round_trip.length` error, `points: 4`, seeds 1-3: 4 km +13 to +17%,
  6 km -6 to +1%, 10 km -6 to +2%, 14 km -8 to 0%. One rescale
  (length times target over actual) lands within 5%. The error is not
  always small: one first answer was 39 km for 6 km, and rescaling from it
  asked for 921 m and got a 1 km loop. So a first answer more than twice or
  less than half the target is not rescaled, a rescale moves the length by
  at most 0.75 to 1.33 times, and a loop more than 25% off is dropped.
- `options.profile_params.weightings` `green`/`quiet` are accepted but gave
  the identical route in Sydney (green/quiet data covers Germany): not sent.
- `foot-hiking` against `foot-walking` (#462, 2026-11-10, live): round
  trips from the athlete's usual start in Sydney, 4, 7.3 and 17.5 km, seeds
  1-5, one request each, measured and scored as the engine does
  (`routeOsmStats`, the known-line share over 40 runs, `scoreRoute`). Hiking gave
  nearly the same loop for each seed: score difference -4 to +6, mean +0.1
  over 14 pairs; path share within 0.06 but one (0.12); seed 5 at 17.5 km was a 404 on
  both. A hiking loop beside the two walking seeds raised the best score by
  0 to 2 points; a third walking seed raised it by 1 to 4. So only
  `foot-walking` is requested. The earlier one-seed probe (4.1 against
  5.5 km of waytype 7) did not hold up in the OpenStreetMap measures.

  | Target | Walking scores (seeds 1-5) | Hiking scores |
  | --- | --- | --- |
  | 4 km | 34, 26, 38, 31, 45 | 36, 25, 35, 31, 48 |
  | 7.3 km | 27, 29, 30, 29, 42 | 26, 30, 30, 29, 41 |
  | 17.5 km | 27, 26, 30, 32, 404 | 28, 22, 36, 31, 404 |
- Climb: ORS ascent ran about 25% above the athlete's watch at home
  (14.5 vs a median 11.5 m/km); a 3 m hysteresis on the elevation column
  gives 12.3, so generated climb uses `trackClimb` with that hysteresis.
- No routable point: HTTP 404, `{"error":{"code":2010,"message":"Cannot find
  point 0: <lat>,<lng>"}}`. The message carries coordinates, so it is never
  logged or shown (route suggestions branch on the status).
- `GET /geocode/search?text=&size=10&focus.point.lat=&focus.point.lon=`
  answers `application/json; charset=utf-8`; "Embarcadero, San Francisco" gave
  "The Embarcadero, San Francisco, CA, USA" (layer street). Each feature's
  properties carry `name`, `layer` (venue, address, street, neighbourhood,
  locality, ...), `match_type` and `accuracy` (`centroid` there). A text the
  geocoder cannot place exactly falls back to a coarser layer: in Pyrmont,
  "Jones Bay Wharf" and "Darling Island" came back at one point, and the
  wharf's street address about 500 m off (reported 2026-11-07).
  `layers=venue,address,street` limits the answer to those layers; `geocode`
  uses it only with a focus point, asking with it first and without it only
  when it has no hit. Without a focus it makes one unfiltered lookup. Checked
  live 2026-11-07: "Anzac Bridge, Sydney" gave Sydney, NSW, Australia (layer
  locality) both with the filter and without it, because Pelias parses the
  city and falls back to it. "Anzac Bridge" alone with the filter and no focus
  gave "ANZAC Bridge, Eketahuna, NZ" (layer street), hence the focus rule.
  The layered request also sends `boundary.circle.lat/lon` (the focus) and
  `boundary.circle.radius=50` (km), since focus only biases; the unfiltered
  fallback sends neither. Checked live 2026-11-07 from Glebe
  (-33.8796,151.1857) with layers and circle: "Anzac Bridge" gave "ANZAC
  Bridge Shared Pedestrian and Bicycle Path, NSW, Australia" (layer street);
  "Anzac Bridge, Sydney" still gave "Sydney, NSW, Australia" (layer locality),
  which the via refusal catches.
- `confidence` and `match_type` do not show a wrong match. Checked live
  2026-11-08 from Glebe with layers and circle: "Glebe Foreshore Walk" gave
  "Foreshore Promenade, Pyrmont" first (about 3 km off) with confidence 1
  and match exact; no hit had "glebe" and "walk". "Pirrama Park" gave
  Pirrama Road first and the park venue third. So `geocode` asks for 10
  hits (`size=10`) and takes the first with every word of the text, looked
  for in `name`, `label` and the place fields (`locality`, `localadmin`,
  `county`, `macrocounty`, `region`, ...): Sydney suburbs' labels leave out
  "Sydney", which is in `county`. A park venue's point is not its centre:
  "Jubilee Park" (Glebe) came back at -33.87543,151.17872, 30 m inside the
  south edge and 330 m from the foreshore path on its north side.

## OpenStreetMap Overpass (retired 2026-11-08)

Route suggestions no longer call Overpass. The slowness and outages below
are why; crossings now come from the local OpenStreetMap index (next
section). Kept as a record.

`GET https://overpass-api.de/api/interpreter?data=<query>` with
`node[highway~"^(crossing|traffic_signals)$"](s,w,n,e);out skel qt;`. A 6 km
loop's area held about 1,500 such nodes; loops at home had 26-33 within 12 m
per km, enough to rank them. The public instances were slow: 20-42 s for a
first query, two of three timed out at 30 s, one answered "at capacity"
(502). Hence one query per area snapped to a 0.02 degree grid, cached 7
days, capped at 12 s, with path share as the fallback ranking.

Later on 2026-11-03 every public instance was down: overpass-api.de
answered 502, and kumi.systems, openstreetmap.fr, mail.ru and
private.coffee timed out. Failures are not cached, so after one the
process stops asking for 10 minutes rather than paying the 12 s cap on
every call. The query's `[timeout:10]` can also end server side as HTTP 200
with `elements: []` and a `remark` starting "runtime error"; that body is
treated as a failure and evicted from the cache, never stored as zero
crossings.

## OpenStreetMap extracts (verified 2026-11-07)

Source of the local index (`OSM_EXTRACT_URL`).

- BBBike `https://download.bbbike.org/osm/bbbike/Sydney/Sydney.osm.pbf`:
  57,755,460 bytes (55 MB). `Last-Modified` changes weekly (Sat 31 Oct 2026).
- Geofabrik `https://download.geofabrik.de/australia-oceania/australia-latest.osm.pbf`:
  973,007,838 bytes (973 MB). Answers a 307 redirect, then sends
  `Last-Modified`, which changes daily.
- The reader uses the header's HeaderBBox (field 1, nanodegrees) when
  present to know what the extract covers.
- Both are zlib-compressed blobs with `Sort.Type_then_ID`, so nodes arrive
  sorted by id (the reader relies on it and refuses an unsorted file).
- Conditional GET was not verified. The refresh sends `If-None-Match` and
  `If-Modified-Since` from the last download and falls back to a full
  download when the server ignores them.
- Australian tagging the classes rely on: a shared path is `highway=cycleway`
  with `foot=designated`; `footway=sidewalk` is the street footpath, not an
  off-road path.
- The header's replication timestamp is the data date; BBBike Sydney gave
  2026-10-31T00:00:00Z.

Smoke on the BBBike Sydney file (2026-11-08, 25 km around -33.876,151.178,
Bun 1.4.4 on macOS):

- Build 3 s, peak RSS 261 MB, `index.sqlite` 20.3 MB.
- 94,985 ways: path 59,975 (408k points), main_road 23,162, green_edge
  11,848 (5,710 rings).
- 62,974 crossing nodes merged into 31,679 stops, 3,094 of them signalised.
- `routeOsmStats` on hand-drawn tracks (straight lines between guessed
  points, so path and road shares understate), 20-40 ms per route: Glebe
  foreshore 0.8 crossings/km, 32% path, 62% green; Parramatta Road 3
  crossings/km, 0.5 signals/km, 0.8 km main road; Centennial Park 98% green.

## OpenStreetMap raster tiles (verified 2026-12-12)

The default basemap of `view-route-map`'s picture (`mapTiles.ts`).

- `https://tile.openstreetmap.org/{z}/{x}/{y}.png` answers 200 with
  `content-type: image/png` (8-bit palette PNGs, 256 x 256; a tile of
  water was 895 bytes) and `cache-control: max-age=14462,
  stale-while-revalidate=604800, stale-if-error=604800`. The server keeps
  a tile 7 days, the `stale-while-revalidate` window.
- The tile usage policy
  (https://operations.osmfoundation.org/policies/tiles/) asks for a
  User-Agent that identifies the application, local caching and
  attribution, and is for light use. The server sends
  `intervals-mcp/<version> (+https://github.com/ljcl/intervals-mcp)`.
- The 12 tiles of one picture of a 2.2 km route at zoom 15 took 424 ms
  from a cloud container; the PNG was 360 KB.

## Wellness usual range (2026-12-24, #591, live read-only)

How it was checked: one wellness read of 1,476 consecutive days (about 4
years), back-tested offline. HRV was SDNN on 1,469 days and rMSSD on none,
so nothing here is verified for rMSSD. One athlete only.

**Rule chosen**

- Usual range: mean +/- 1 SD (sample SD) of the daily values in the 60 days
  before the last 7. Status compares the 7-day average with it. The windows
  do not overlap. The same rule serves HRV, resting HR and sleep.
- It is a description of the athlete's own days, not a validated threshold.
- Raw HRV, not ln: the two gave the same status on 98.5% of days.
- Minimums: 4 of 7 and 30 of 60 days. All 1,410 days with a full window met
  them.

**Back-test** (share of Sunday-ended weeks flagged, below or above, n = 201)

| Band | HRV | Resting HR | Sleep | Shuffled days | 1 SD shift caught |
| --- | --- | --- | --- | --- | --- |
| 0.5 SD of daily values | 31% | 37% | 26% | 21 to 22% | 79 to 87% |
| 0.75 SD | 17% | 13% | 10% | 6 to 8% | 61 to 72% |
| 1 SD | 8.5% | 4.5% | 6.5% | 2 to 4% | 44 to 56% |
| 1.25 SD | 4.5% | 2.0% | 3.0% | 0.3 to 2% | 28 to 40% |
| 1 SD of 7-day averages | 36% | 53% | 39% | 37 to 39% | 83 to 90% |
| 1.5 SD of 7-day averages | 23% | 28% | 21% | 20% | 68 to 80% |
| 2 SD of 7-day averages | 11% | 13% | 11% | 10 to 11% | 52 to 65% |

- "Shuffled days" is the share of days flagged when the days are put in
  random order. "Caught" adds a 7-day shift to the real data. At 1 SD a
  shift of 1.5 SD is caught 79 to 87% of the time.
- Flags at 1 SD last a median of 3 days (HRV), 1 day (resting HR) and 2 days
  (sleep), with 5 to 9 episodes a year for each measure.
- Missing days, simulated: at exactly 4 of 7 and 30 of 60, the status changes
  on 8 to 10% of days and the flag rate goes from 5 to 8% up to 11 to 13%. It
  never turned from below to above. With all 7 recent days and 30 of 60, 2.5
  to 4% change. So the result shows its day counts.
- No link with strain was shown. The history has too few marked days and
  high-load weeks to show a link or to rule one out. Do not say that a flag
  means strain or illness.

**Data**

- `hrvSDNN` is a float with 3 to 6 decimals. `restingHR` is an integer and
  `sleepSecs` whole seconds. Compute from these, and round only to show. At
  1 decimal, the shown figures disagree with the status on under 1% of days,
  which the text words as "just above" or "just below".
- Today's row exists before the device syncs: `ctl` and `atl` are set, HRV,
  resting HR and sleep are null. 21 past rows have some of the three but not
  all. A partly filled today was not seen.
- In the last 60 days, `updated` on every past row was at least 9 hours after
  the day ended. A recalculation may also move `updated`, so this does not
  prove that HRV changed. Treat today's values as provisional.
- `GET /athlete/0/wellness/{date}` carries values forward. For today it
  returned the last known `restingHR` and `weight`, with `tempRestingHR` and
  `tempWeight` true. The range read has the same flags but leaves both values
  null. Use the range read for any average.
- Size of 68 rows: 60,525 bytes with all 47 keys, 11,037 with `fields=` set to
  the 23 keys `get-wellness` maps, 4,841 with `id`, `hrv`, `hrvSDNN`,
  `restingHR` and `sleepSecs`. Each took about 0.3 s. `fields=` leaves null
  keys out of a row.

Not verified: rMSSD, other athletes, and how the exporter reduces a day's
SDNN samples to one value.

## Track history (2026-12-24, #602, live read-only)

GET requests only: the activity list for 600 days and the streams of recent
outdoor runs. One watch model.

- `analyzed` on a list row is the time of the last analysis. It moves when
  intervals.icu analyses the activity again (a bulk re-analysis, or a write of
  ignore marks), not on every edit: a Feel change in the web UI did not move
  it. `icu_sync_date` was the same on every row, and there is no `updated`
  field.
- So the track index reads a run again when `analyzed` or
  `use_elevation_correction` differs from the stored value, and takes the name
  from the list row. A bulk analysis can mark most runs at once.
- Not verified, because each needs a write: that the correction switch alone
  moves `analyzed`; that a name, description, RPE or gear write leaves it; what
  a trim or a replaced file does; how a deleted activity appears (the index
  takes it to be missing from the list).
- How soon a run is there (2026-12-29, #614): for 49 watch runs in three months,
  `created` came 3 to 56 minutes after the run ended, with a median of 9 and 47
  of them inside 25. For 44 of them `analyzed` was within 10 seconds of
  `created`, so a listed run is as good as analysed; the other five were analysed
  again later. One bulk import of older runs was left out. The delay is the
  watch and the exporter, so another set-up can differ.
- `distance` stepped back once, by up to 3.1 m, in about one run in seven.
- Track size for a 9 km run with position, distance, altitude, elapsed and
  moving time: 61 KB as plain JSON at 5 m spacing, 21 KB as integer deltas (33
  and 13 KB at 10 m); heart rate and the GAP sums add about 40%. Against the full track, 5 m changed no corridor match
  and 10 m changed about 1 in 200.

## Corridor timing (2026-12-24, #603, live read-only)

GET requests only: the streams of 60 recent outdoor runs, one watch model, on
210 test corridors cut from their shared stretches: 2,352 passes, both
directions, the source run left out.

- The points where a run enters and leaves a corridor move along the line by
  under 1 m (median) and 3 to 8 m (p90) on corridors up to 2 km.
- 9.2% of the passes the matching rule accepts start or stop more than 10 m
  inside the corridor: `passes` has a 100 m radius and `sameLine` allows 10% of
  the length.
- Spread of the recorded length between entry and exit, an upper bound for the
  share of elapsed time that is error:

| Corridor | 68th percentile | 95th percentile | Effort pairs within 15 m |
| --- | --- | --- | --- |
| 200 m | 2.5% | 6.6% | 48% |
| 400 m | 2.2% | 5.3% | 24% |
| 600 m | 1.7% | 4.6% | 16% |
| 1 km | 1.5% | 4.1% | 12% |
| 2 km | 1.1% | 3.0% | 5% |

- So `corridorEfforts.ts` ranks at 400 m or longer, calls two efforts level
  when they differ by at most `15 * min(t1, t2) / length_m`, and gives no rank to
  a pass more than 10 m inside either end. The limits are a judgement from these
  numbers. 15 m is about two standard deviations of the difference between two
  efforts.
- Timed on tracks at 5 m spacing, a 400 m effort is within 0.7 s of the full
  track (p95).
- Not verified: other watches, and corridors of 3 km or more.

## Run heatmap payload (2026-12-24, #605, synthetic tracks)

A made-up year around an invented place: 200 runs, 2,678 km, 741 km of
different streets, about 3 m of position noise. Counts in 9 steps, sizes raw
and with gzip.

| Method | GeoJSON, 5 decimals | Integer deltas, 1e-5 degrees | Different km |
| --- | --- | --- | --- |
| Grid 10 m | 3,470 / 305 KB | 577 / 171 KB | 1,329 |
| Grid 25 m | 1,364 / 117 KB | 240 / 66 KB | 1,100 |
| Grid 50 m | 547 / 48 KB | 99 / 26 KB | 952 |
| Shared line pieces, 20 m | 409 / 58 KB | 93 / 35 KB | 756 |

- GPS noise puts one street in two rows of a grid, so a grid overstates the
  distance and splits the run counts. `runHeatmap.ts` uses line pieces
  simplified at 5 m: about 2,500 lines and 10,000 points for that year.
- With 6 m of noise the pieces gave 144 KB and 826 km, so the cap is 250 KB.
- Drawing time: docs/mcp-apps.md, Route Map.

## Manual activity (2026-12-24, #604, live write probe, user-approved)

One `POST /athlete/{id}/activities/manual` and one `PUT` on the new activity,
approved by the user before running. The body was `start_date_local` (no zone),
`type: "Run"`, `name`, `distance` (m), `moving_time` (s) and `external_id`.

- The POST answers 200 with the full activity; its `id` has the `i` prefix. A
  `GET` 5 seconds later was the same, so the response is already analysed.
- `elapsed_time` was not sent and is stored equal to `moving_time`.
  `start_date` (UTC) is worked out from the athlete's time zone. `source` is
  `MANUAL`. `external_id` is stored and returned.
- **Gear side effect.** No gear was sent, but intervals.icu gave the run the
  default shoe for runs, and that shoe's distance and activity count went up.
  The activity's `gear` has the id, with `name` and `distance` null, as on
  other activities.
- **Load without heart rate.** `icu_training_load` was there at once, equal to
  `pace_load` with `hr_load` null, from the threshold pace. CTL and ATL of that
  day and each later day had moved on the next wellness read.
- `PUT` with `icu_rpe` and `feel` stored both and set `session_rpe` (RPE times
  minutes). The load did not change, so RPE did not feed it.
- `/streams` answers 200 with `[]`. `/intervals` answers 200 with
  `icu_intervals: null` and `icu_groups: null`, so both schemas take null.
- Not probed: a body without `external_id` or without a distance; RPE, feel or
  a description in the POST; other run types and other sports; which fields
  are required; what a matching `external_id` does here (the spec promises an
  upsert only on `/manual/bulk`); whether a new run is paired with a planned
  workout; what a later sync of a recording of the same run does (a second
  activity, a merge or a replacement); what a repeated POST does; and
  `icu_intervals` in `GET /activity/{id}?intervals=true` for a manual entry.
  `log-activity` sends no `external_id`. It sends RPE, feel and the description
  in the POST and warns when the re-read does not show them.
