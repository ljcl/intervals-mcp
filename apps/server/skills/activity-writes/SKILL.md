---
name: activity-writes
description: Use before you change the athlete's intervals.icu data with log-activity, update-activity, update-wellness or update-gear. Covers adding a run the watch missed, renaming or annotating a run, setting its gear, RPE or feel, marking it as a race, tagging it, logging soreness, fatigue, mood or a niggle for a day, adding or resetting a shoe-mileage reminder, and retiring gear. Has the after-run check-in, which logs effort, feel and soreness with one yes. Says how to confirm the change, which mode keeps existing text, and what to do when a write may already have applied.
---

# Changing the athlete's intervals.icu data

Four tools write to intervals.icu:

| Tool | Changes | Key inputs |
| --- | --- | --- |
| `log-activity` | Adds one completed run that intervals.icu does not have ("my watch died, add yesterday's run") | `date`, `startTime`, `distanceKm`, `movingTimeSec`, `type`, `name`, `description`, `rpe`, `feel` |
| `update-activity` | One activity's name, description, gear, RPE (1 to 10), feel (1 to 5), race mark or tags ("that was a race, mark it") | `id`, `name`, `description`, `descriptionMode`, `gearId`, `rpe`, `feel`, `race`, `addTags`, `removeTags` |
| `update-wellness` | One day's soreness, fatigue, stress, mood, motivation, injury, sleep quality and comments ("log today: legs sore, left calf tight") | `date`, `soreness`, `fatigue`, `stress`, `mood`, `motivation`, `injury`, `sleepQuality`, `comments`, `commentsMode` |
| `update-gear` | One gear item: retire it, put it back in use, add a distance reminder or reset one ("remind me at 700 km on the new pair; retire the old ones") | `gearId`, one of `retired`, `addReminderKm` (+ `reminderName`), `resetReminderId` |

Everything else this server writes (stored routes and corridors) is in its own
route store, not in intervals.icu.

## Rules for every write

1. **Read first.** Get the current values before you draft a change:
   `get-running-summary` or `get-activity` for an activity, `get-wellness`
   for a day, `list-gear` for gear and reminder ids.
2. **Show the exact change and wait for a yes.** Quote the field, the old
   value and the new value. Do not write on an implied yes. If the athlete
   changes the text, show it again.
3. **Keep the athlete's text.** To add a note, use `descriptionMode: "append"`
   (`update-activity`) or `commentsMode: "append"` (`update-wellness`). Use
   `"replace"` only when the athlete asked to overwrite the text.
4. **Send only what changes.** Leave out every field the athlete did not ask
   to change. The tools also skip a field whose value is already the same.
5. **Report what the reply says changed**, with its before and after values,
   not what you asked for.

## When the host asks the athlete to confirm

On a client with form-mode elicitation, some writes first open a
confirmation in the host: a `replace` that would drop existing text (it
shows the current and the new text), retiring gear with `update-gear`
(it names the item and its distance), and every `log-activity` (it shows the
whole entry). Nothing is sent until the athlete
accepts, and the reply says which of these happened:

- **It came back declined.** Nothing changed: say so, and do not send the call
  again unless they ask.
- **It was not answered.** The form was closed or timed out, which is not a
  no. Never say that the athlete declined. Say that nothing was sent, ask in
  the chat, and send the call again only after a yes. In a scheduled run,
  report it and stop.

## When a write may already have applied

Each tool reads the data fresh and sends one write, which is never retried.
If the reply says it cannot tell whether the change landed (the write timed
out, or the confirming re-read failed), **do not send the same call again**.
Re-read with `get-activity`, `get-wellness`, `list-gear`, or `list-activities`
after `log-activity`, tell the athlete
what the data shows now, and write again only if the change is not there. A
logged run can take a minute to show in `list-activities`, so check twice.

## After-run check-in

"That was a 7 out of 10, felt strong, legs a bit sore" is two writes on one yes.

1. Find the run with `list-activities` and `type: "runs"`. When the athlete
   named one ("yesterday's long run"), look for that run by date or name. If
   not, take the newest (`limit: 1`), and **only when it is from today: never put
   the effort on an older run**. If it is older, say that today's run has not
   synced, and log only the day's scores.
2. The day to log is the run's date, or today when today's run has not synced.
   Call `get-wellness` for that day's scores and comments, and, with a run,
   `get-activity` for the RPE and feel it has now. The text of
   `get-running-summary` does not show them.
3. Turn the words into values with
   [Wellness scores](references/wellness-scores.md), which also has RPE and
   feel. Leave out what was not said. Ask at most one question, and only when a
   word fits two values.
4. Read everything back in one sentence: the run's name and day, each value, and
   each value that it replaces. For example: "Tuesday's Easy Run: effort 7, feel
   strong, soreness 2, which replaces soreness 1. Log it?"
5. On one yes, call `update-activity` (`rpe`, `feel`) and `update-wellness`
   (the same day as `date`, the scores, and a niggle in `comments` with `commentsMode: "append"`). Skip a
   write that has nothing in it.

If one write fails or cannot be confirmed, say which one landed, and follow the
rule above before you send anything again.

The `after-run-check-in` prompt runs this sequence.

## log-activity

- **Look first.** Check `list-activities` for that day. If the run is there,
  use `update-activity`.
- Ask for the start time, distance or moving time when the athlete did not
  give it. Never estimate one. `movingTimeSec` is seconds: 45 minutes is 2700.
- Before the yes, show every value and say three things: intervals.icu can
  give the run the default shoe and add the distance to that shoe, it can
  compute a training load from the pace, and a recording that syncs later can be
  a duplicate, so check for two entries then. This server cannot delete an
  activity.
- It adds runs only (`Run`, `TrailRun`, `VirtualRun`), and completed ones only.
  It writes no calendar event. intervals.icu may link the run to a planned
  workout; that is not checked, so look at `get-planned-workouts` afterwards if
  the day had one.
- `movingTimeSec` leaves stops out, and it is stored as the elapsed time too, so
  the overlap check does not see a long stop.
- A run that overlaps another activity is refused, and the error names that
  activity. Check the time with the athlete. Do not move the start to get past
  the refusal. When an overlap is in doubt (an activity shortly before has no
  duration, or the clock repeats that hour), the host asks the athlete, or the
  run is refused when it cannot ask. The athlete can then add it in
  intervals.icu.
- Afterwards, tell the athlete which gear and which training load the reply
  shows. If it is the wrong pair, offer to change it with `update-activity`. If
  it says there is no load, say that load and fitness do not count the run.

## update-activity

- Get the id from `list-activities`. Pass it as a quoted string
  (`"i189807578"`). `update-activity` does not take `"latest"`: resolve the
  run with `list-activities` first.
- **Annotating a run:** read `get-running-summary` (it has the laps
  and the planned workout), draft a short note from what the data shows against
  the plan, show it, then send it with
  `descriptionMode: "append"`. This is also what the `annotate-last-run`
  prompt does.
- **A description needs a mode when one already exists.** If the activity has
  a description that the new text does not contain, a call with no
  `descriptionMode` writes nothing. The error gives the existing text's
  length and its first 120 characters. Ask the athlete whether to append or
  replace, then resend. After a `replace` that drops text, the reply quotes
  what was removed.
- **Gear can be changed, not cleared.** `gearId` must be an id from
  `list-gear`. intervals.icu ignores a request to set no gear.
- `rpe` is 1 (easiest) to 10 (hardest). `feel` is 1 ("Strong") to 5 (the
  weakest feeling).
- **Marking a race:** `race: true` makes `get-race-prediction` count the run
  twice, and `get-best-efforts` and `get-running-recap` name it as a race. A run
  from a watch has no mark. Offer it when the athlete or the name of the run
  says that it was a race. Never set it without a yes: a training run marked as
  a race makes the predictions wrong. `race: false` removes the mark.
- **Tags:** `addTags` and `removeTags` keep every other tag. Spell a tag as
  `list-activities` shows it, because case counts. Find the runs of a tag with
  `list-activities` and `search: "#tag"`.
- If the reply says that intervals.icu analysed the activity again, tell the
  athlete which numbers changed.

## update-wellness

- `date` is YYYY-MM-DD and defaults to today in the configured time zone.
- Turn the athlete's words into the 1 to 4 scores in
  [Wellness scores](references/wellness-scores.md). On every
  scale, 1 is the best state. Show the scores you chose before you send them.
- Put free text such as "left calf tight" in `comments`, with
  `commentsMode: "append"` when the day already has comments.
- `null` clears a score. Device values (HRV, resting heart rate, sleep time,
  weight) are never written.
- **A locked day takes no API change.** If the athlete locked the day in
  intervals.icu, the reply warns for each value that was not applied. Tell
  the athlete to unlock the day in intervals.icu, then try again.
  `update-wellness` itself never locks a day, so a device sync later the
  same day still lands.

## update-gear

- `list-gear` shows each item's distance, purchase date, reminders (with
  their ids) and auto-assign rules. Get `gearId` and reminder ids there.
- `list-gear` with `usageDays` finds runs with no gear, and an auto-assign rule
  that put every run on one pair. Ask which pair was worn. Then correct each
  run with one `update-activity` call and its own yes. A write to an old activity
  can make intervals.icu analyse it again: say so first.
- One change per call: exactly one of `retired`, `addReminderKm` (with an
  optional `reminderName`) or `resetReminderId`. For two changes, make two
  calls, each confirmed.
- `retired: true` retires the item today. Before you retire it, name the item
  and its distance so the athlete can check it is the right pair.
- `addReminderKm` adds a reminder. The reply shows how much usage
  intervals.icu already counts toward it. `resetReminderId` restarts a
  reminder's count from now.
- A reminder with the same name and distance as an existing one is refused,
  so a repeated call adds no duplicate.
