---
name: fitness-and-racing
description: Use for questions about whether to run hard today, a morning brief, today's planned session and the week against the plan, the best time to run from the weather forecast, fitness, fatigue and form, weekly training load and volume spikes, training totals, a recap of a month or a year, breaks from running and the return after them, best efforts, race predictions and goal paces, tapers, heart rate zones and thresholds, and recovery (HRV, resting heart rate, sleep). Covers the briefing before a workout, the weekly review, the recap, race readiness and injury check, and the rule for whole-body versus run-only numbers.
---

# Fitness, load and racing

## Tools

| Tool | Answers | Key inputs |
| ---- | ------- | ---------- |
| `get-daily-brief` | Should I run hard today? Am I fresh enough for today's session? What does my day look like? | none |
| `get-planned-workouts` | What am I running today? How is this week going against the plan? What did I do of last week's plan? | `oldest`, `newest` (default Monday of this week to 6 days after today, at most 42 days) |
| `get-run-conditions` | When should I run tomorrow to beat the heat? Will it rain on my long run? Is it too smoky? | `date` (default today), `earliestStart`, `latestStart`, `durationMin` (default the next planned run's time) |
| `get-fitness-trend` | Am I fresh or fatigued? What if I taper for a race? | `days`, `newest`, `runOnly`, `projectDays`/`plannedLoads`/`calendarPlan`, `targetDate`/`targetTsb` |
| `get-training-load` | Weekly volume, volume-spike flags, long run, HR zone split, which easy runs were too hard, weekly load; am I faster at the same heart rate, or is it the weather? How did my long runs progress, and is my heart rate drift better? | `days`, `newest`, `runOnly`, `longRunDrift` |
| `get-athlete-stats` | Run totals with the longest run, and totals for every sport (strength sessions, swim distance), for this week, month and year to date, last year to date, and any date range | `oldest`, `newest` (an optional range) |
| `get-running-recap` | How was my year (or month) of running? Biggest month or week, streaks, longest and hilliest run, races, best times set in it | `period` (`month` or `year` so far), or `oldest`/`newest` (at most 366 days) |
| `compare-training-blocks` | How does this build compare with my last one? Am I where I was at this point before my last race? | `earlierEnd`, `laterEnd` (default today; can be a race still ahead), `days` (length of each block, default 84) |
| `get-best-efforts` | My best mile, 5K, 10K, half and marathon times, or grade-adjusted bests; my fastest 100 m or 1500 m swim; my fastest 5K inside one run, and where; how my 5K best and critical speed moved by month, quarter or year | `distances`, `window`, `topN`, `gap`, `sport`, `id`, `progression` |
| `get-running-breaks` | How long did it take to get back after my last break? | `days`, `minDays` |
| `check-race-predictions` | How close were the predictions to my past races? | `activityIds`, `days` |
| `get-race-prediction` | What could I run for X? What pace do I need for a goal time? | `raceDistance` (`5km`, `10km`, `15km`, `10 mile`, `half marathon`, `marathon`, `50km`), `goalTime`, `course` |
| `get-athlete-zones` | What are my HR zones? Is 150 bpm zone 2? What is my threshold pace? Is my LTHR or threshold pace out of date? | `sport` (default Run) |
| `get-wellness` | HRV, resting HR, sleep, soreness and how I felt, for a day or a range. Is my HRV low, or normal for me? | `date`, or `oldest`/`newest` |
| `search-wellness-comments` | My knee is back: what was I doing before it started last time? | `query`, `episodes: true` |

For a chart of the same numbers, use `view-fitness-trend`,
`view-training-load` or `view-wellness`.

## Whole-body versus run-only numbers

- `get-fitness-trend` and `get-training-load` give whole-body CTL/ATL/TSB
  by default. They read it from intervals.icu's own wellness record, which
  covers every activity type.
- `runOnly: true` gives a separate series that the server computes from
  Run, TrailRun and VirtualRun only.
- The two can give very different numbers for the same athlete, and they
  answer different questions. Do not mix them in one comparison, and say
  which one each number is.
- `get-athlete-stats` gives both side by side: run totals with run-only
  load, and `all_sports` with whole-body load.
- `load_missing` in `get-athlete-stats` counts activities that `load` counts as
  0 in that period. It gives no dates, so do not explain a change in fitness
  with it: `get-fitness-trend` names the recent ones.
- If a warning names an activity with no training load, fitness and fatigue
  are too low from that date. Say so before you explain a drop, and do not
  estimate the missing load.

## Should I run hard today?

Call `get-daily-brief` first, and usually nothing else. It has today's sessions,
recovery against the athlete's usual range, form, the last 3 days, logged
scores, a sharp rise in volume and the best time to run.

- It gives facts, with no score and no verdict. You give the advice: weigh the
  facts against the session that is planned, and name the two or three that
  decide it. For a quick or spoken answer, start from `headline`.
- `missing` names each input that was absent or not read. A brief with no
  recovery data cannot say that the athlete is recovered, so say what is not
  known. After a rate limit, try again later.
- `recovery.date` can be before today. Then say which day the values are from,
  and do not call them last night's.
- `today_scores` has the sleep score and readiness that the athlete's device or
  app gave today, also when the night has not synced. Give them as that app's
  own scores: they have no usual range here, and can change when it syncs.
- `form` is whole-body, as in `get-fitness-trend`. When `warnings` says that an
  activity has no load, form looks fresher than it is.
- A newest injury score of 2 or more sets `care_note`: tell the athlete to ease off, or
  to get it checked. Do the same when a comment is about pain or illness. Do not
  name a diagnosis, and do not advise a hard session over it.
- When nobody has logged how they feel, ask. To log it, use `update-wellness`.
- Only planned workouts are read. When none is planned today, do not call it a
  rest day before you ask about a race: races and notes on the calendar are not
  in the brief.
- When an activity recorded today could be a session still to do, `warnings` says so:
  ask whether that was the session.
- `best_time` is only the first choice, which can be in the dark, wet or hot: say so when
  it is. Its times are when to start, not the whole run. For the other
  times, call `get-run-conditions`.
- When the advice is to change the session, the athlete changes it in the app
  that writes the plan, such as RunFun.

## Last night, and how recovered I am

`get-wellness` with no date reads today.

- When the text says that today has not synced yet, say so. It is not a night
  with no data. Give `last_synced_day` with its date, and do not call it last
  night.
- A score for today still shows: one the athlete logged, or a sleep score or
  readiness that came before the night's HRV, resting HR and sleep hours.
- For "is that low?", use `baseline`: the 7-day average is below, within or
  above the athlete's usual range (the 60 days before, plus or minus 1
  standard deviation). Do not work out another average, and do not judge one
  night against it.
- A status is a description, not a warning. It often lasts only a few
  days. Do not call it illness, strain or poor recovery, and do
  not compare the values with published norms.
- A null status has too few days. Say how many it has.

## The plan, against what was done

`get-planned-workouts` reads the workouts on the intervals.icu calendar and
the run that completed each one.

- "Not done" means that no activity is paired with the workout. It can have
  been moved, or done without being paired: look at `other_activities` near
  that day, and do not call it missed. The same goes for a workout still "to
  do" today when a run was recorded today.
- `done.date` is the day it was run, which can differ from the planned day.
- When `target_source` is `text` or `some_steps`, a target can be in the step
  text or the description. Quote it, and do not work out a pace.
- When planned totals are marked "too low", some workouts have no distance or
  no load. Use the time instead.
- `load_vs_planned_pct` compares training load only. It says nothing about the
  target paces. For those, use `get-interval-analysis` on the activity id.
- Totals per week are for runs only. A week marked with "only" was cut by the
  dates.
- The calendar can hold only the next few days of a longer plan. The reply
  names its last planned day, so do not say that nothing is planned after it.
- This server never changes the plan. The app that writes it does, such as
  RunFun.

## The best time to run

`get-run-conditions` ranks the start times of one day from the weather
forecast, for the run that is planned.

- Name the location with the answer. It is a fixed intervals.icu setting, so
  the forecast is wrong when the athlete is somewhere else. Ask when they may be
  travelling.
- The forecast has 3-hour steps. Give the range of starts, and do not turn it
  into an exact minute.
- Each value is the worst of the 3-hour steps around the whole run. For a long
  run, say how it feels at the end too: `feels_like_end_from_c` to
  `feels_like_end_to_c`, for the first and the last start of the range.
  On a cold day, give the coldest step, `feels_like_min_c`: it decides the order.
- When no time is dry, `warnings` says so. Say it before you give the best time.
- The order is in `ranking`. It knows nothing of the athlete's day: a time in the
  dark, or one that does not suit them, can lead. Offer the next one. Feels-like
  leaves out the wind, so mention strong gusts.
- `status: daily_only` means the day is past the 3-hour steps. Give the whole-day
  row, and say that a better answer comes about 5 days before.
- When `heat_note` is set, tell the athlete to run by effort. Do not work out a
  slower pace.
- Smoke (PM2.5), ozone and UV are there only when the server has `AIR_QUALITY` on.
  When `air_quality.status` is not `ok`, they are not known: say so when the
  athlete asks. They do not change the order: weigh `air_quality.notes` yourself,
  and offer the lower time or, when the notes do, a treadmill. Pass on `message`: it
  says which times have no value, or that the hours can be off.
- The air model is coarse and can miss local smoke. Never say that the air is
  safe. When there is smoke about, point to the official local readings, also when
  the values are low. Give the credit in `attribution` with the values.
- It suggests a time. Moving the workout is done in the app that writes the plan.

For the weather of a finished run, use `get-running-summary`.

## Workflows

### Briefing before a workout

1. `get-daily-brief` for today's session with its steps, recovery, form and the
   best time to run. For a later day, `get-planned-workouts` and
   `get-run-conditions` for that day too.
2. Only for a session with reps: `list-activities` for the last session with the
   same reps, then `get-interval-analysis` on it for the paces that were run.

- Keep it to a few sentences: the session, its targets, how the athlete comes
  into it, one caution and one cue. For example: "6 x 1 km at threshold, 2
  minutes easy between. Form is a little low, so start the first rep at the slow
  end."
- With no session planned, say so and do not invent one.
- When a target is only in the text of the workout, quote it.
- Name recovery that has not synced as missing. Leave out weather with no
  forecast.
- Suggest a route only when asked: route planning uses a daily quota.

The `workout-briefing` prompt runs this sequence.

### Weekly review

1. `get-training-load` for volume, trend, warnings, the weekly
   easy/moderate/hard split and each week's long run.
2. `list-activities` to find the hardest efforts.
3. `get-running-summary` on those runs (and `compare-activities` for two
   comparable runs).
4. `list-gear` with `usageDays` for the same days: which shoes did the work.
5. `get-planned-workouts` from the start of the review (at most 42 days in one
   call) to 7 days after today: planned against done, and next week's sessions.
   The focus points must fit those sessions.
6. `view-cadence-trends` to explore cadence patterns.

The `weekly-review` prompt runs this sequence.

### Recap of a month or a year

1. `get-running-recap`, with `period` for the current month or year, or
   `oldest` and `newest` for a past one. One call has every month, so do not
   call `get-athlete-stats` once per month.
2. `get-running-summary` on one or two runs that stand out.

- `finished: false` means that the period is still going on. It is compared
  with the same number of days of the period before, or all of it when that is
  shorter: say so.
- A month, week or streak at the edge of the period counts only its days
  inside. `complete: false` marks such a month or week, so do not call it a
  low one.
- Races are only the runs marked as a race in intervals.icu. When there are
  none, do not say that the athlete did not race.
- `all_time_best` marks a time that no other run beats, up to today.

The `recap` prompt runs this sequence.

### Two training blocks

1. The two last days. For a race that is over, ask for the date or find it
   with `list-activities`, `allHistory: true` and `minDistanceKm` (41 for a
   marathon). Its `race` filter finds only runs marked as a race.
2. `compare-training-blocks` with `earlierEnd` and `laterEnd`. For a build that
   is still going on, `laterEnd` is the day of its race, not today: with today,
   a taper and a race stand beside normal training. Do not subtract
   two `get-training-load` answers: their weeks start on Mondays, so two races
   on different weekdays do not line up.

- `finished: false` means that the later race is still ahead. Both blocks are
  then read for the same first days: say how many.
- `load` and CTL are whole-body, `run_load` is the runs only. Name which one.
- Give the temperature beside the efficiency change. With a `weather_note`,
  do not call the change a gain or a loss of fitness.
- A warning about HR zone limits means that the easy and hard shares are on
  different scales. Do not compare them then.
- More distance or load is a fact about the training. It does not say that
  the race will go better.

### Race readiness

- `get-fitness-trend` with `targetDate` and `targetTsb` for race-day form
  and the taper, plus `calendarPlan` for where form lands if the athlete
  follows the workouts planned on the intervals.icu calendar. The calendar
  often stops before race day: add `plannedLoads` for the later days, see the rule under fitness and taper planning.
- `get-race-prediction` for the time, with `course` when the athlete has the
  course as a stored route or a past run.
- `get-wellness` for the last 7 days.
- `get-training-load` for recent load.

The `race-readiness` prompt runs this sequence.

### Injury check

- `get-training-load` volume-spike warnings (a sharp rise on recent volume,
  not an injury measure).
- The HRV and resting-HR trend from `get-wellness`, with its `baseline`.
- `get-fitness-trend` flags.
- Shoe use from `list-gear` with `usageDays: 56` (the athlete's own reminders
  first). `km_left` and `estimated_date` say when a reminder comes. Distance
  alone does not show that a pair is worn out.
- For a sore spot, `search-wellness-comments` with `episodes: true`: see below.

This is training-load guidance, not a diagnosis. The `injury-check` prompt
runs this sequence.

### A niggle that came back

`search-wellness-comments` with the body part as `query` and `episodes: true`
groups the days and runs that mention it. Beside each start it gives the 14 days
before, and an average 14 days of the 4 weeks before that.

- Read the mentions first. One can say that the niggle is gone, and a word can
  match something else.
- Say how many episodes and logged days the answer rests on. With one episode,
  claim no pattern. With more, say what the starts have in common, never what
  caused them.
- No mention means that nobody wrote about it, not that it healed.
- `gear_first_used` holds gear ids: `list-gear` with `includeRetired: true` has
  the names. "First" goes back only to `activities_oldest`.
- `before` stops the day before the first mention. When a run on that day may
  matter, look at it with `list-activities`.
- Suggest one change at a time. The athlete makes a change to the plan in the
  app that writes it, such as RunFun.
- Pain that lasts, gets worse or changes the stride needs a professional. Say so,
  and name no diagnosis.

### Breaks from running and the return

Call `get-running-breaks` for "how long was I out?" and "how did I build up
again?".

- `weeks_to_level` is about distance only. Do not say that fitness or pace was
  back then.
- With `return_status` `no_level`, there is no fair distance to compare with, and
  `before_note` says why. `another_break`: the weeks before were already low.
  `no_earlier_run`: no older run was found, so do not say that the athlete ran
  little. `no_distance`: the runs have no distance. Give the weeks as they are.
- With `distance_unknown` above 0, a weekly distance can be too low. Say so.
- Name other training in the break: a month of cycling is not a month of rest.
- Wellness notes stand near the start of a break. Quote them, and ask, before you
  call one the reason.
- Show what the athlete did last time. Do not make a plan for the return from it,
  and give no medical advice.

### Race prediction

Call `get-race-prediction` alone. Pass `raceDistance` for a km split table,
or `goalTime` to pace the splits to a target instead of a prediction. It
uses one pace-curve point per run, and it counts runs marked as races in
intervals.icu twice.

For a hilly race, also pass `course`: a `route_id` or the id of a past run on
the course. `target.course` then has splits at an even effort over the hills,
and the main climbs.

- A prediction knows no course. `cost_seconds` is what the hills are estimated
  to add: give it with the prediction. With no goal the splits end on the
  prediction, which is too fast for a hilly course. For splits to race by, call
  again with `goalTime` set to the prediction plus `cost_seconds`.
- A goal is read as the time on that course. `flat_equivalent_seconds` is the
  flat time of the same effort. `goal_assessment` compares that with the
  prediction; `goal_vs_predicted_seconds` compares the goal itself.
- The splits are an estimate from grade. They hold no wind, heat, surface or
  crowd, and the athlete runs the climbs by effort, not by the clock.
- With no course at hand, find a past run there with `list-activities`, or
  build the route with `stitch-route`.

It leaves out some inputs, and says so:

- It leaves out runs that look easy beside the best effort of the last 90
  days, and names them in `warnings`. A race is never left out. If the athlete
  says that a named run was a hard effort, offer to mark it as a race with
  `update-activity` (`race: true`) if it was one.
- It ignores an activity with a time faster than world-record level, as a GPS
  error, and names it in `warnings`.
- It never predicts slower than a time run at that distance in the last 90
  days.
- If a confidence note says "slow-side estimate", the recent running may all
  have been easy. Pass that on, and do not call a faster goal unrealistic
  because of it.

### How good the predictions were

For "can I trust that?", call `check-race-predictions`. It gives each past race
beside the prediction from the day before.

- Many races are not marked in intervals.icu. When `races` is empty or a known
  race is missing, name the `candidates` and ask which were races. Then call
  again with those ids in `activityIds`: the marked races are checked with them.
  Do not choose for the athlete.
- Give the climb and the temperature beside a slow result. The prediction knows
  neither.
- With fewer than 3 races, say that this is too few to judge. Do not correct the
  next prediction with the average yourself: say what it was, and let the athlete
  weigh it.
- Offer `update-activity` with `race: true` for a run that the athlete confirms
  was a race. Later predictions then count it twice.

### Fitness and taper planning

- `get-fitness-trend` with `targetDate` and `targetTsb` solves a taper.
- `projectDays`/`plannedLoads` projects forward under an assumed plan.
- `calendarPlan` projects from the workouts planned on the intervals.icu
  calendar. When the projection runs past the last planned day, a warning
  names that day: later days are assumed rest, not the plan. Give form on that
  day as where the plan leads. `tsb_positive_date` is then null unless the
  plan itself reaches it; the warning has the later date, which takes rest.
- When the synced workouts stop before race day, pass `calendarPlan: true` and
  `plannedLoads` for the days after the last one, race day included. Ask for the
  rest of the plan, or read it from the app that holds it, such as RunFun. A
  planned run has no load yet: estimate one from recent runs of the same kind
  and length in `list-activities` (`training_load` for each km or hour, times
  the planned length). Tell the athlete that those loads are your estimate, and
  list them. `projection_parts` says which days have their load from the
  calendar and which from `plannedLoads`, and `tsb_positive_source` says which part form turns
  positive in.
- `view-fitness-trend` shows the same thing as a chart, with a Whole body /
  Runs only toggle.

`targetDate` must be after today and at most 180 days ahead.

## Rules for reading the numbers

### Training-load weeks are whole weeks

- `get-training-load` and `view-training-load` round `days` up to whole
  Monday-to-Sunday weeks, and add the current week so far. `days: 28` is
  the last 4 complete weeks plus this week.
- The current week is marked in progress. Averages and the trend leave it
  out, and it gets a warning only for the volume it already has. Do not read
  a short current week as a drop in volume.
- Weeks with no runs count as zero weeks, including a layoff that is still
  going on.
- With `newest` (a past date, never after today), `days` counts back from
  it. A past Sunday ends the window on a complete week (`days: 84` is
  exactly 12 weeks). Any other past date ends it on a partial week, marked
  "partial" and treated like the current week. Then `period.ends_today` is
  false, and `get-fitness-trend` gives no projection or taper for the past
  window.

### Volume-spike flags compare with the recent average

A week is flagged when its distance is more than 1.5 times the average of
the 4 complete weeks before it. The reason gives the ratio. A normal week
after a recovery or taper week is not flagged. The flag marks a sharp rise,
not a measured injury risk: say so, and do not present it as a diagnosis.

### The efficiency trend can be the weather

`efficiency_trend` in `get-training-load` compares steady runs in the earlier
and later weeks. Heat raises heart rate at the same pace.

- When `weather_note` is set, give it with the change. A warmer later half can
  hide a gain, and a cooler one can make fitness look better than it is.
- When `temperature_not_compared` is set, do not compare the two temperatures
  yourself: say that the weather is unknown.
- It is temperature only, with no humidity, and the efficiency figures are not
  corrected for it. Look at `temperature_runs` against `runs` too: a few runs
  may not speak for the half.

### Easy runs that were too hard

`steady_runs` in `get-training-load` names the steady runs with more than half
of their heart rate time above zone 2.

- It cannot know which runs were meant to be easy. Use the names, or ask. A
  tempo run or an unmarked race in the list is not a mistake.
- Give the temperature beside a run on a hot day: heat raises heart rate at the
  same pace.
- When `above_easy` is close to `judged` (the list itself is cut), also check the zones themselves with
  `get-athlete-zones` before you say that the athlete runs too hard.

### Long runs over a block

`get-training-load` lists each week's long run with its pace, GAP, heart rate,
efficiency and temperature, and `long_run_trend` sets the earlier ones against
the later ones. Do not open each run for this.

- Set `longRunDrift: true` only for a question about drift: it reads the
  streams of up to 12 runs and is slower. A lower `drift_pct` later means that
  heart rate rose less at the same effort.
- `weather_note` and `temperature_not_compared` read as above, for the change
  that `temperature_basis` names. Cooler air lowers drift too, so give the note
  with a better drift.
- Races and rep sessions are listed and marked, not compared. With an odd
  number of runs the middle one is in neither half: the text gives its date. When
  `drift_pct` is null, give the reason in `drift_note`.
- A longer run drifts more, so give the distances with a change in drift.

### The threshold checks are hints

The threshold pace check compares the setting with intervals.icu's critical
speed of the last 90 days. Critical speed is normally faster than threshold (6 to 8% on average in small
studies), so only a gap over 8% is flagged, and that is a hint, not proof. When it is, suggest a threshold
test after a look at the runs it names. Never tell the athlete to copy the
critical speed into the setting. A check that is not flagged does not show that
the setting is right.

A heart rate sensor error can also put a best above a setting, so check the
named activity first. The LTHR check uses intervals.icu's own rule: the
higher of the best 60-minute heart rate and 98% of the best 20-minute heart
rate, over the last 90 days. An estimate below a setting does not mean that
the setting is too high.
