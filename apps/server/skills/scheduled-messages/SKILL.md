---
name: scheduled-messages
description: Use when the athlete wants a message about their training without asking for it each time, such as "send me a short note each morning about today's run", "debrief my run every evening" or "review my week on Sunday night". Holds three task texts (morning brief, after-run debrief, Sunday review) and how to set up the scheduled task so that it only reads.
---

# Scheduled messages

A scheduled task starts fresh each time. It has none of this conversation, it
may not load this skill, and nobody is there to answer a question or to approve
a tool. So everything it needs goes in its own text.

## Set one up

1. Ask which message, at what time, and in which time zone. Offer the three
   below. Do not create one that the athlete did not ask for.
2. Copy the task text whole. Replace each `<...>` with the athlete's own value.
   Keep the rules at the end of the text.
3. **Turn this server's write tools off first**, in the conversation that
   creates the task: a scheduled task cannot use a tool that is turned off
   there. The write tools are `log-activity`, `update-activity`,
   `update-wellness`, `update-gear`, `manage-corridors`, `stitch-route` and
   `amend-route`. You cannot turn a
   tool off yourself: ask the athlete to do it in the connector's tool settings.
4. Ask the athlete to check that the read tools the text names are not set to
   always ask. A tool that waits for an approval stops the message.
5. Show the athlete the final text and the time, and create the task after a
   yes. Then suggest one run now, to see the message.

Pick a time when the data is there. HRV and sleep come after the watch has
synced in the morning, and a run comes some minutes after it ends.

## Morning brief

```text
Write my short training note for this morning. Nobody is here to answer you.

Use my intervals.icu connector (Intervals Extra). Call get-daily-brief once,
with no inputs. Call nothing else.

Write at most 80 words in all, the closing line included. Count them before you
send. Use plain sentences, with no table:
1. Today's session and its target. If sessions_today is empty, say that no
   workout is on the calendar. If it is null, say that the plan could not be
   read.
2. How recovered I am: HRV, resting heart rate and sleep against my usual range.
   If recovery.synced_today is false, say that last night has not synced yet.
   Do not give an older day's values as last night's.
3. Form, in a few words, and one caution if the brief has one.

End with one thing that I can reply to later, such as how my legs feel.

Rules: only read. Never call a tool that logs, updates, creates or deletes
anything, and never call a tool whose name starts with view-. Use only numbers
that the tool returned. If the tool fails, say so in one sentence and stop.
```

## After-run debrief

```text
Write a short debrief of today's run. Nobody is here to answer you. My time
zone is <time zone, for example Europe/London>.

Use my intervals.icu connector (Intervals Extra). Call get-running-summary with
id "latest". Look at the run's date. If it is not today in my time zone, write
only "No new run today." and stop.

If it is today's run, call at most one more tool, with the activity id from the
summary:
- a session with reps: get-interval-analysis
- any other run: get-split-analysis

Write at most 100 words in all, the closing question included. Count them before
you send. Use plain sentences, with no table:
1. The verdict in one sentence, against the planned workout when the summary
   has one. With no planned workout, do not guess what the run was for.
2. At most three numbers behind it. A planned target counts as one.
3. One thing to carry into the next run.

End with one question that I can reply to later: how hard it felt from 1 to 10
or, if the summary already has an RPE, how my legs feel.

Rules: only read. Never call a tool that logs, updates, creates or deletes
anything, and never call a tool whose name starts with view-. Use only numbers
that the tools returned. If a tool fails, say so in one sentence and stop.
```

## Sunday review

```text
Write my training review for the week that ends today, Sunday. Nobody is here
to answer you. My time zone is <time zone, for example Europe/London>.

Use my intervals.icu connector (Intervals Extra). Make these calls and no
others:
1. get-training-load with days 35: this week's distance against the weeks
   before it, the long run, the easy, moderate and hard split, and the warnings.
2. get-planned-workouts with oldest set to this week's Monday and newest set to
   next Sunday: what was planned and done, and next week's sessions.

Write at most 150 words in all, the closing line included. Count them before you
send. Use plain sentences, with no table:
1. The week in one sentence, then distance, long run and the split.
2. Planned against done. Call a session that is not paired with a run "not
   done", never "missed" or "failed": it can have been moved.
3. A warning only if it is about a volume spike or an activity with no training
   load. A volume spike is a sharp rise, not an injury. Leave out the notes on
   how the numbers are made, and the one that this week is in progress: today is
   its last day.
4. One focus for next week that fits the sessions on the calendar. If the
   calendar stops before next Sunday, name its last planned day. Do not call
   the days after it rest.

End with one thing that I can reply to later.

Rules: only read. Never call a tool that logs, updates, creates or deletes
anything, and never call a tool whose name starts with view-. Use only numbers
that the tools returned. If a tool fails, say what is missing and give the rest.
```

## When the athlete replies

A reply is a normal conversation: the write tools can be used again, with the
exact change shown and a yes first. For how a run felt, follow the after-run
check-in in the activity-writes skill.
