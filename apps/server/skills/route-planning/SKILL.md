---
name: route-planning
description: Use to plan where the athlete should run, or to build, change, save, map or export a route. Covers route suggestions from past runs and generated routes, stitched routes, amending a stored route by version, saved running corridors, route maps and GPX or GeoJSON files.
---

# Planning and changing routes

## Tools

| Tool | Answers | Key inputs |
| ---- | ------- | ---------- |
| `suggest-run-route` | Where should I run my planned run? Past runs from that start that fit the distance and terrain, plus a newly generated route, each with a `route_id` to stitch, map or export it. See "How suggestions are chosen" below | `date`, `days`, `distanceKm`, `start`, `end`, `via` (one place or a list, in order), `shape`, `terrain`, `prefer` |
| `stitch-route` | Run my Sunday route, but add a 1 km out-and-back toward Iron Cove at halfway. Joins km ranges of past runs, stored routes, saved corridors, routed sections and out-and-backs into one stored route; gaps over 30 m are routed. Returns a `route_id`, version 1, and each section's km, source, climb and path share | `segments` (`activity`, `route`, `corridor`, `generated`, `out_and_back`), `name` |
| `amend-route` | Move the turnaround 200 m west; go through the park; cut km 3-4; swap a section for a saved corridor (`replace_section` with `corridor`); make it 15 km; undo. Routes only the changed part into a new version, keeps every old one, and says the distance change and the km that changed | `route_id`, `base_version` (must be the latest), `operations` |
| `list-corridors` | Which corridors have I saved near the office? What do I keep running that I have not named? Saved corridors nearest first, and stretches that recent runs repeat; with `through` (one or two places), the newest runs that pass them. `history` says how far back it looked | `near`, `through` |
| `get-corridor-efforts` | How fast have I run this corridor, and am I getting quicker on it? See the run-analysis skill | `corridor`, or `id` |
| `manage-corridors` | Save km 3-5.4 of Sunday's run as Glebe foreshore; rename it; mark it one-way; re-cut it from another run (`recut`); forget it. A saved corridor can be a `via` in `suggest-run-route`, and a section in `stitch-route` and `amend-route` | `action`, `route_id`, `name`, `one_way`, `activity`, `route` |
| `export-route` | Send me the GPX. A stored route's version, or a past run, as a GPX or GeoJSON file with a waypoint every km | `route_id` + `version`, or `id`; `format`, `waypoints` |

`view-route-suggestions` shows the suggestions on a map with a picker.
`view-route-map` draws a run or a stored route.
`view-run-heatmap` maps everywhere the athlete ran in a date range, by how
many runs used each line. Use it for "where have I run this year?" and to
find a line to save as a corridor.

## How suggestions are chosen

- The generated route needs `ORS_API_KEY` on the server. Without it, the
  suggestions are past runs and stitched routes only.
- Routes are scored 0 to 100 from a local OpenStreetMap index and the
  athlete's runs: off-road paths, lines the athlete runs often, road
  crossings, main roads, backtracking, green space and fit to the plan. The
  best 3 come back.
- Lines many of the athlete's runs follow, and saved corridors, score
  higher than lines a few runs follow.
- `prefer: "waterfront"` is for a run along the water ("along the
  harbour", "by the river"). Paths within 50 m of the coastline, a harbour,
  a lake or a river bank score higher. A new loop goes to the water by the
  shortest streets, stays on the water's edge as long as the distance
  allows, then comes back by the shortest streets. A saved corridor near the
  start that runs along the water is part of that loop. Each route gives
  "% on waterfront" and "% by parks" as two values.
- With via points, a route stitched from sections of past runs between them
  is one of the candidates.
- Without via points, when no past run fits the distance, out-and-backs
  along past runs and past loops joined end to end are candidates.
- A via that matches only a suburb or a city is refused. Give `lat,lng` for
  it instead.

## Workflow

1. **Suggest.** `suggest-run-route` (or `view-route-suggestions` for a map)
   with the planned distance and start.
2. **Build.** To combine parts of past runs, stored routes and corridors,
   `stitch-route`. It stores a new route and gives its `route_id`.
3. **Change.** `amend-route` with the route's latest version as
   `base_version`. An older `base_version` is refused, so read the latest
   version from the last result first. Every change is a new version, and
   `undo` goes back.
4. **Check.** `view-route-map` with the `route_id` draws it.
5. **Export.** `export-route` gives the GPX or GeoJSON file as a download
   URL that works in a browser for 1 hour. Give the athlete that URL as a
   link. The result also links the file as a resource.

## Rules

- Results never carry the route's geometry. `export-route` links it as a
  file, and `view-route-map` draws it.
- Each tool call has a budget of routing calls. A stitch that needs more
  stores nothing. An amend that needs more stores nothing and returns
  `applied: false`, a warning and the latest version.
- To save a stretch as a corridor, check it first with `view-route-map`
  with the run's `id`, `from_km` and `to_km`.
- When `view-run-heatmap` gives `not_drawn` above 0, tell the athlete that
  the map is not the whole range, and from which date it starts (`from`).
- While the server fills its track history (`history.waiting` above 0), the
  corridor counts can still grow. Give the `from` date with them, and say
  that a later answer can be fuller.
- Deleting a corridor cannot be undone. Name the corridor and wait for a yes
  before you call `manage-corridors` with `delete`. A client that can show a
  form also asks the athlete to confirm it.
