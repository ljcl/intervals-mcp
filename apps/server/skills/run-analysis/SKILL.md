---
name: run-analysis
description: Use to analyse one activity or to compare two. Covers the run summary, laps, splits, hills, intervals, aerobic decoupling, running dynamics, time in zones, raw streams, weather and times on a saved corridor, which tool to call first and which analysis fits which session, and how to read moving time, zone bounds, other sports and similar sessions.
---

# Analysing a run

## Start with the summary

Call `get-running-summary` first for the overall picture. Then call the one
analysis that fits what the run was:

| The run was | Call |
| ----------- | ---- |
| A workout with structured reps | `get-interval-analysis`, with `findSimilar: true` to compare with earlier sessions of the same reps |
| A steady run on a mostly flat course | `get-split-analysis` |
| Hilly for its distance | `get-hill-analysis` |
| A long, easy, steady run | `get-aerobic-analysis`, for decoupling |

When `planned` has a workout, let it choose: repeats in the plan mean
`get-interval-analysis`, whatever the laps look like. Judge an easy run by
whether it stayed easy (pace and HR zones against the planned effort), not by
how fast it was. `load_vs_planned_pct` is training load, never a pace or an
accuracy score. When the run is not linked to a planned workout, say so and do
not guess what it was meant to be.

For other sports, use `get-activity`. The `run-debrief` prompt runs this
sequence, and adds that day's wellness from `get-wellness` (the day before too,
for a long run or a late fade).

### Food and fluid before a long run

For a long run, or a run that faded late, read `get-wellness` with `oldest` set
to the day before and `newest` to the run's day. The day before matters too.

- `energy_eaten_kcal`, `carbohydrates_g`, `protein_g` and `fluid_l` are what a
  food app synced. They are absent on a day with none: say that nothing was
  logged, not that nothing was eaten.
- A low total can be an incomplete log. Ask before you link it to the run.
- A day's total does not say when it was eaten: on the run's day, some of it can
  be from after the run.
- Give the numbers. Do not judge what was eaten, and give no weight-loss target.

## Per-activity detail

| Tool | Answers | Key inputs |
| ---- | ------- | ---------- |
| `get-running-summary` | One readout for a run: what was planned, metrics, HR zones, cadence, dynamics, laps, weather (with humidity and dew point when the FIT file has them, and wind and rain when intervals.icu has them), and decoupling and efficiency factor (computed from the streams when intervals.icu has none) | `id` |
| `get-activity-laps` | What were the lap splits? | `id`, `fromLap` |
| `get-running-dynamics` | Ground contact time, vertical oscillation and ratio, step length | `id`, `includeIntervals`, `fromLap` |
| `get-activity-zones` | Time in each HR zone and, for a run, each pace zone (GAP when the activity uses it). Power zones are not reported yet | `id` |
| `get-activity-streams` | Raw time series (HR, pace, cadence, power, altitude, corrected altitude and more) | `id`, `types`, `maxPoints` |

## Per-activity analysis

| Tool | Answers | Key inputs |
| ---- | ------- | ---------- |
| `get-hill-analysis` | How did the climbs go, and did I fade on them late? | `id`, `elevationSource` (leave it out; `corrected` or `barometric` forces one source, `both` shows each source's climbs side by side) |
| `get-split-analysis` | Did I positive-split, or was that the hills? Which half was into the wind? | `id`, `elevationSource` |
| `get-aerobic-analysis` | Did I decouple? What is my efficiency factor? | `id`, `basis` (`gap`, `pace` or `power`; `gap` corrects for hills), `elevationSource` (`both` shows decoupling on each elevation source and warns when they disagree) |
| `get-interval-analysis` | Pace and HR per rep, and did the reps fade? Did I hit my target paces? Am I faster than the last times I did this workout? Are my threshold sessions getting better? | `id`, `findSimilar`, `similarBy` |
| `compare-activities` | How does this run compare with that one? Was the gap there from km 1 (conditions) or did it grow (fatigue)? Was the weather different? Am I getting faster on my usual loop? When did I last run this loop? | `activityId1` and `activityId2`, or `activityId1` with `sameRoute: true` |
| `get-corridor-efforts` | Was that my fastest time on the river path? Am I getting quicker on it? How did this run compare on my usual stretches? | `corridor` (a saved corridor's name or `route_id`), or `id` for the corridors one run covered |

## Rules for reading the numbers

### Three moving times, each labelled

intervals.icu's moving time for the activity (`get-activity`,
`get-running-summary`, `compare-activities`), the streams' moving time with
stops left out (`get-split-analysis` and the other stream tools; it matches
the watch's own timer), and intervals.icu's moving time per lap can differ by
tens of seconds on one run. So the paces differ by a few seconds per km.
Each pace's `moving_time_source` says which one it is (`intervals.icu`,
`streams` or `lap`; on an interval or lap, `moving_time_basis` is the one to
read, because a swim's are counted from the streams). Quote the one that fits the question, and say which.

### Two sources of zone bounds

`get-athlete-zones` gives today's sport settings. `get-activity-zones` and
`get-running-summary` use the bounds recorded with each activity, which can
be older. HR zone tools need the activity's own recorded zone bounds or a
matching Run sport-settings group. Without either, the HR zone data is empty
rather than wrong.

### Planned steps against the laps

`get-interval-analysis` sets each step of the paired planned workout beside
the lap that ran it (`planned`). Lead with the verdict, then the pattern: which
reps were fast or slow, cut short or without a lap. A step with no lap was not
necessarily skipped: a button press can be missed. Strides and other steps
under 60 s are not judged on pace. When no step has a target, quote the
description, and do not work out a pace.

### Decoupling and cadence on a run

- Decoupling is for steady runs. When the laps show a rep session, or one
  hard effort such as a time trial, `get-running-summary` and
  `get-aerobic-analysis` give the number with no band and say why.
  `get-activity` and `compare-activities` give the bare number. Do not judge fitness by it on any rep session, also one that only
  `get-interval-analysis` finds.
- Do not tell the athlete to raise cadence from one average: it rises with
  pace.

### Other sports

- Pace fields (`pace_min_per_km`, `gap_min_per_km`) are filled only for
  Run, TrailRun and VirtualRun. A Walk or Hike gets cadence and `speed_kmh`
  but no pace, and the charts show it in km/h too.
- A swim gets `pace_min_per_100m` and no running dynamics. `get-activity`
  adds SWOLF and distance per stroke for a swim. The interval and lap times
  of a swim leave out rests and turns (`moving_time_basis: "streams"`). With
  `"lap"` they include them, so do not read one slow set as a fade. Other sports with a
  distance get `speed_kmh`.
- Cadence is doubled to steps/min for Run, TrailRun, VirtualRun, Walk and
  Hike. A swim gives its stroke rate in strokes/min, and other sports give
  the raw rate in rpm (`units.cadence_label`).

### Which altitude a run's climb and GAP come from

The hill, split and aerobic tools read intervals.icu's corrected elevation
when it roughly agrees with the watch's recorded altitude, and the recorded one
when it does not: map data invents climbs beside water and on bridges.
`elevation_source` and `elevation_note` say which and why. The GAP and climb of
`get-activity`, `get-activity-laps`, `get-running-summary`,
`get-interval-analysis` and `compare-activities` (outside its per-km table) are
intervals.icu's own, which follow the corrected elevation when the activity has
correction on. When the two disagree on a run, prefer the GAP and climb of
`get-split-analysis`.

### How far back a route's history goes

With `sameRoute`, `same_route.history` says what was searched: `recent` is at
most 40 runs in 180 days, `all` is every run in the server's track history.
Say "in the last 180 days" for `recent`, never "the first time". While
`waiting` is above 0 the history is still being filled, so give its `from`
date with the answer, and say that a later answer can be fuller.

### Times on a saved corridor

`get-corridor-efforts` compares one stretch inside different runs, so use it
when `sameRoute` finds nothing: its note names the corridors that the run
covered. It ranks by elapsed time, and never one direction against the other.

- `level` means that GPS cannot separate the two times. Say "about the same",
  and with `level_with` above 0 on the best, say that it is shared.
- "Best" is the best in `history` only. Say "since" its `from` date, and "ever"
  only when `scope` is `all` and `waiting` is 0.
- The list mixes easy and hard runs. Before you call a change fitness, look at
  the heart rate, the efficiency and the temperature.
- `trend` compares moving time, stops left out, and needs 6 ranked efforts.
- `partial_runs` counts runs that follow most of the corridor but miss an end
  or leave the line on the way. They are not timed, so `list-corridors` can
  count more runs.
- An effort with `unranked` has a time but no place in the order. Give the
  reason, not a rank.

It needs a saved corridor: `list-corridors` lists them, and `manage-corridors`
saves one.

### Weather

Humidity and dew point come from the FIT file (HealthFit writes Apple's
workout weather there). Feels-like, wind and rain come from intervals.icu's
own weather service, which many older runs do not have. A temperature from the
file can be a watch sensor's reading, which a wrist warms. When the dew points
in `compare-activities` differ by more than 5 °C, it says so: part of the
heart rate difference can be the weather. For the forecast of a run that is
still to come, use `get-run-conditions`.

The wind is modelled, so buildings and trees change it at street level: call
it modelled wind. The headwind and tailwind shares count directions, not
strength, so always quote the speed with them; the rest is crosswind. Over a
run that returns to its start the two shares are nearly equal. So for "was I
slow on the way back, or was that the headwind?", use `get-split-analysis`:
`wind_by_half` has the share for each half, and its note says when one half
was into the wind. Its verdict is not corrected for wind, so read a "fade"
beside that note with care, and give no seconds per km for the wind. Rain is
the rate in the wettest hour, not a total. In a run's weather, no wind values
means that intervals.icu has none, not a calm day. A null `wind_by_half` can
also mean that the read failed or that there was no verdict:
`get-running-summary` shows whether the run has wind.

### Similar sessions are found from laps

`get-interval-analysis` with `findSimilar: true` compares only earlier
sessions whose laps show clean reps. A workout with no lap per rep (1 km
auto-laps only) is skipped and counted in `skipped`, not found. An empty
`sessions` list always comes with a `reason`. Quote it, rather than saying
the athlete never did the workout.

### One target pace across a block

`similarBy: "target"` finds the sessions of the last 12 weeks planned at this
session's pace range, whatever the reps, so 6 x 1 km, 4 x 2 km and 3 x 3 km at
one pace come back together. Use it for "are my threshold sessions getting
better?" and start from the newest session of that kind. Quote `progress`, which
compares with the earliest session that it can, with its notes on rep length,
hills, treadmill and heat. Two sessions are a change, not a trend: look at the
rows between them.
It needs a planned workout with a pace range, so for a run without one use
`findSimilar: true`.

### Strava stubs

An activity synced into intervals.icu from Strava with no further detail is
flagged (`is_strava_stub`). Do not expect streams or laps for it.
