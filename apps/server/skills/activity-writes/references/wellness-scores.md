# Wellness scores for update-wellness

Every score is an integer from 1 to 4. On every scale, 1 is the best state.
`null` clears a score.

| Field | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| `soreness` | low | average | high | extreme |
| `fatigue` | low | average | high | extreme |
| `stress` | low | average | high | extreme |
| `mood` | great | good | OK | grumpy |
| `motivation` | extreme | high | average | low |
| `injury` | none | niggle | poor | injured |
| `sleepQuality` | great | good | average | poor |

## Turning words into scores

| The athlete says | Send |
| --- | --- |
| "legs are a bit sore" | `soreness: 2` |
| "legs are trashed" | `soreness: 3` or `4`: ask which |
| "slept badly" | `sleepQuality: 4` |
| "left calf is tight" | `injury: 2` and `comments: "left calf tight"` |
| "can't wait to run" | `motivation: 1` |

When a word fits two scores, ask; do not guess. Show the scores and any
comment text before you send them.

## Effort and feel of a run, for update-activity

These two are on other scales, and `feel` runs the other way from `rpe`: a low
number is good. The names are the ones that intervals.icu shows.

| The athlete says | `rpe`, 1 (easiest) to 10 (hardest) |
| --- | --- |
| "7 out of 10" | 7: always use a number they give |
| "nothing at all" | 1 |
| "very easy", "a jog" | 2 |
| "easy" | 3 |
| "comfortable": could hold a full conversation | 4 |
| "slightly challenging", "steady", "moderate": could still talk easily | 5 |
| "difficult": short sentences only | 6 |
| "hard" | 7 |
| "very hard": single words only | 8 |
| "extremely hard" | 9 |
| "max effort", "all out", "nothing left" | 10 |

| The athlete says | `feel`, 1 (strongest) to 5 (weakest) |
| --- | --- |
| "strong", "great" | 1 |
| "good" | 2 |
| "OK", "normal" | 3 |
| "poor", "flat", "heavy" | 4 |
| "weak", "awful", "nothing there" | 5 |

How hard a run was and how the athlete felt are two facts. A hard race can feel
strong. Do not work one out from the other.

## After logging

`search-wellness-comments` with `episodes: true` shows when a niggle started
and the training before it. It finds only the days that were logged.
