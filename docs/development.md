# Development

Working in the monorepo: layout, task running, tests, coverage gates,
Storybook, and the Docker image contract. Day-to-day commands live in
[AGENTS.md](../AGENTS.md#commands); release mechanics live in
[releasing.md](releasing.md).

## Project structure

```
apps/server/                 MCP server (tools, HTTP transport, config)
apps/storybook/              Storybook for UI development
packages/activity-chart/     Interactive activity chart (MCP App)
packages/cadence-trends/     Cadence trend analysis (MCP App)
packages/route-map/          Activity GPS map (MCP App)
packages/training-load/      Weekly training volume and trend (MCP App)
packages/compare-activities/ Two activities compared, per km and overlaid (MCP App)
packages/activity-zones/     Per-activity time-in-zone chart (MCP App)
packages/fitness-trend/      Fitness/fatigue/form chart with taper plan (MCP App)
packages/wellness-trend/     HRV, resting HR and sleep trend chart (MCP App)
packages/data/               Shared pure data utilities
packages/ui/                 Shared presentational React components + app shell runtime
packages/design-system/      Design tokens, color constants, Storybook preview
packages/vite-config/        Shared Vite config for MCP App builds
packages/tsconfig/           Shared TypeScript configurations
```

Bun workspaces with Turborepo. A `topo` transit node in `turbo.json` keeps
`test` and `typecheck` cache-correct when upstream JIT packages change source.
JIT packages (`data`, `ui`, `design-system`) export raw TypeScript; only the
eight MCP App packages produce build artifacts (single-file HTML via Vite). The
server has no build step. Biome (`//#lint`) and Knip (`//#knip`) run as root
tasks — Knip is a whole-graph analyzer that cannot decompose per-package; Biome
is fast enough to run at root per Turborepo docs.

Root tasks and `--affected`: turbo maps changed files to the workspaces that
own them, and the root package enters scope only when a root-owned file
changes. So `--affected` silently drops `//#lint`, `//#knip` and
`//#typecheck:root` on a PR that touches only `apps/` or `packages/`. Anything
that filters with `--affected` names the root tasks in a separate, unfiltered
`turbo run` (`check:affected`, `typecheck:affected`, and ci.yml's PR check
step). Root tasks hash the whole repository by default, so running them
unfiltered is correct and costs a cache hit when nothing changed.

### Typecheck coverage

Each workspace's `typecheck` is `tsc --noEmit` over its tsconfig `include`:
`src` plus the package's own `vite.config.ts` or `vitest.config.ts`, and
`stories` in `design-system`. `packages/vite-config` has its own tsconfig.
Files outside every workspace (`scripts/`, `.claude/hooks/`,
`knip.config.ts`, `vitest.stories.config.ts`) are covered by the root
`tsconfig.json` through the root task `typecheck:root`, which `bun run
typecheck` runs beside the package tasks. It is its own task rather than a
`dependsOn` of `typecheck` because a root task's hash covers the whole repo,
and depending on it would invalidate every package's typecheck cache on any
change. `scripts/live-check.ts` imports server tools by name, so a server
rename fails `typecheck:root`.

**Do NOT change root `lint` to `turbo run lint`** (infinite loop). Biome runs
directly via root `lint`; turbo dispatches it only through `bun run check` or
`turbo run lint`. In CI, `ci.yml` runs Biome as a dedicated step
(`bun run lint --reporter=github`, not through turbo) so diagnostics surface as
inline PR annotations — turbo's task-name prefix breaks that parsing.

A nursery preset grants no rules (`biome rage --linter` lists none), so
`biome.json` names each nursery rule it enforces. The type-aware ones
(`noFloatingPromises`, `noMisusedPromises`, `useExhaustiveSwitchCases`) roughly
double lint time, still under a second. Two 2.6 defaults are off on purpose:
the Markdown formatter (no GFM or frontmatter support yet; it rewrote every doc
and broke the `SKILL.md` YAML frontmatter) and `useMathMinMax`, whose fix turns
the `YYYY-MM-DD` string comparisons here into `Math.max` calls that return
`NaN`.

Biome bumps arrive in their own Dependabot group and are never auto-merged: a
minor promotes nursery rules into `recommended` and can add formatters, and
the autofix job commits whatever `lint:fix` rewrites.

### Package boundaries

Enforced via `turbo boundaries`; six tags: `app`, `mcp-app`, `shared-ui`,
`shared-data`, `design-system`, `config`. Key rules: apps cannot cross-import,
mcp-apps cannot cross-import, `data` is pure (no React), `design-system` sits at
the bottom.

Because mcp-apps cannot import each other, anything two apps need has exactly
one home in `packages/data` or `packages/ui` — never a copy. Neither knip nor
Biome can see a genuinely-imported duplicate; the only defence is not making it.

## Verification sweep

Run before declaring a task complete, opening a PR, or cutting a release. Each
step is a hard requirement.

```bash
bun run check             # Lint + knip + test:coverage + typecheck + build + boundaries (cached) + story docs
bun run check:affected    # Same, only packages changed since main (root lint, knip and typecheck:root always run)
bun run test:stories      # Every story renders in headless Chromium (needs Playwright browsers)
docker compose build      # Server container builds from current sources
```

Individual steps if needed:

```bash
bun run typecheck         # TS across every workspace package plus typecheck:root
bun run lint              # Biome (root task, not per-package)
bun run test              # Vitest (server + any package with tests)
bun run build             # Produces MCP App single-file HTML bundles
bun run boundaries        # Package boundary enforcement
bun run knip              # Dead code / unused export analysis
bun run audit             # Dependency audit gate (bun audit, high and above, less AUDIT_IGNORES)
bun run test:coverage     # Tests with coverage (per-package coverage/ output)
bun run check:story-docs  # Every Storybook component has a Docs page
bun run coverage:summary  # Aggregate coverage into one markdown table
```

Supplementary when the change touches UI:

- `bun run cards` writes all the shipped cards to one sheet per layout: look at
  the set, not only at the card that you changed.
- Storybook sweep: look at each affected story in desktop and the
  `claudeIosCard` mobile viewport (`bun run shots <story-id>…` renders PNGs).
- MCP endpoint smoke test: `cd apps/server && bun run start`, then
  `curl http://localhost:3000/health`. Any non-empty `INTERVALS_API_KEY`
  starts the server; tool calls need a real one.

The server's vitest env sets `TZ=UTC`, so "today" is the UTC day on any
machine. A test of another zone stubs `TZ` or `getTimeZone`; no test mocks
`config` only to get UTC.

## Coverage thresholds

`apps/server`, `packages/data`, `packages/design-system`, and `packages/ui`
set `coverage.thresholds` in their vitest.config.ts, and each `test:coverage`
run **auto-ratchets** them: vitest rewrites the numbers to a fixed cushion under
measured coverage (5 points for server and ui, 2 for the ~100% packages).

vitest's own rewrite is not monotonic: `autoUpdate` gets only the newly
measured value, not the previous threshold, so it can floor a rewrite below
the committed value whenever coverage drops by less than the cushion (#62).
`scripts/coverage-ratchet-guard.ts` wraps each `test:coverage` script: it
snapshots thresholds before the run and restores any key vitest wrote below
that snapshot, so a run can raise a threshold but never lower one. Commit a
dirtied vitest.config.ts; never hand-edit the numbers.

`bun run check` and `check:affected` run `test:coverage`, not `test` (#419),
so a drop below a floor fails locally, as it does in CI's Coverage step,
rather than first in CI. A plain `vitest run` applies no threshold. Cold, the
coverage pass took about 30 s against 24 s for `test` (2026-11-13); turbo
caches either one when nothing changed.

`scripts/check-coverage-thresholds.ts` is the CI half, run after the Story
tests step on pull requests. It fails the build if a committed threshold is
lower than the same key on `origin/main` (escape hatch: the
`coverage-lower-ok` label), catching a hand-lowered threshold the guard
script can't see; a removed key counts as lowered too. It also warns,
without failing, when a run above raised a threshold the PR hasn't
committed.

The view-heavy packages are intentionally unthresholded per package; their
component floor is the story render-path report
(`vitest.stories.config.ts`, own auto-ratchet, 5-point cushion) — same rule:
commit the rewrite, don't hand-edit. `packages/ui` is hybrid: its coverage
`include` lists only hooks/stores/helpers no story reaches (`hostRoot`, which
holds `useHostRoot` for `AppRoot`, `useServerToolData`, `useServerToolFetcher`,
`keyedFetchStore`, `latestPin`, `useModelContextSync`, `useMobileMode`,
`serverToolResult`, `toolArgs`), while components stay
with the render-path report. "No story reaches it" is the entry test, not "it
is logic": `viewTools.ts` is logic and deliberately out, because stories already
floor it. Listing a module in both reports drags the aggregate — and therefore
the ratchet — down over the hooks the floor guards. Those hooks are tested via
the small `renderHook` harness in `src/renderHook.ts` (happy-dom environment);
the repo has no React testing library and needs none.

CI's check job runs specs once, in the `test:coverage` step — `test` is absent
from the `turbo run` line on purpose (adding it doubles every spec), and that
step is deliberately not `--affected` (turbo restores cached `coverage/**` for
unchanged packages, keeping every row of the summary table populated). Knip
runs on every PR (see root tasks above), so its green result is real; the
"Knip summary" step re-runs it with the JSON reporter for the job summary.
Only jobs that run turbo tasks take the `.turbo` cache, and the key is namespaced
`<os>-turbo-<workflow>-<job>-<sha>` — otherwise an early-finishing job reserves
the key and later jobs cannot save, or same-SHA jobs collide.

## Toolchain versions

Bun comes from root `packageManager`; Node comes from the `nodejs` line of
`.tool-versions`, pinned to a full x.y.z. `bun run` hands Node-shebang tools
(vitest, vite, knip, Storybook) to whatever `node` is on PATH, so the setup
action (`.github/actions/setup`) installs that Node with `actions/setup-node`
rather than letting the runner image choose. `dockerRuntime.test.ts` fails if
the line is not a full version or the setup action stops reading it.

### Upgrading Node

`.tool-versions` is the one home; CI and the Docker builder follow it. A
Dependabot minor or patch PR for the `node` image changes only the
Dockerfile; `dependabot-autofix.yml` then sets the `nodejs` line to the new
tag on the same branch (for an `oven/bun` bump it does the same to
`packageManager` and the `bun` line). Dependabot ignores Node majors; do a major as
one PR:

1. Wait for the new major's LTS date (see the
   [release schedule](https://github.com/nodejs/release#release-schedule));
   odd majors never get LTS.
2. Bump the `nodejs` line in `.tool-versions` to the full x.y.z. CI's Node
   moves with it.
3. Update the Dockerfile's `FROM node:<x.y.z>-trixie-slim@sha256:<digest>`
   stage: same version, a freshly fetched index digest, and keep the Debian
   release in step with the `oven/bun` base.
4. Check the binary's shared libraries. The builder copies only
   `/usr/local/bin/node` into the `oven/bun` stage, so any library the new
   Node links that the base lacks must come too. Node 26 needs
   `libatomic.so.1`, which `oven/bun` does not ship, so the builder copies it
   from the `node` stage. List them with
   `docker run --rm node:<tag> ldd /usr/local/bin/node`, then copy any other
   missing `.so` files the same way.
5. Run `bun run check`, `bun run test:stories` and `docker compose build`,
   then confirm the PR's docker.yml build passes on both arches.

## Workflow security

`workflow-lint.yml` runs [zizmor](https://docs.zizmor.sh) on any change under
`.github/`; run it locally with `zizmor .github`. Conventions it enforces:

- Each job gets only the permissions it uses; a job that installs
  dependencies never also holds a deploy or publish permission
  (`storybook.yml` builds in one job and deploys from another).
- Every checkout sets `persist-credentials: false` unless the job pushes.
- Every `uses:` is SHA-pinned; same-repo actions use `$/` (self-repository
  syntax), which pins them to the running commit. actionlint does not know
  `$/` yet and reports it as an invalid format.
- Values from expressions reach `run:` scripts through `env:`, never inline.
- A new composite action under `.github/actions/` needs its directory added to
  the github-actions `directories` in `dependabot.yml`, or its pins never get
  bumped.
- An intentional exception carries `# zizmor: ignore[<audit>]` with the
  reason beside it (the three `pull_request_target` workflows).
- Dependabot waits 7 days (`cooldown`) before proposing a version update;
  security updates skip the wait.
- The Dockerfile pins every image by digest (`dockerRuntime.test.ts` checks)
  and has no `# syntax=` line.

## Weekly live check

`live-check.yml` runs `scripts/live-check.ts` (every read-only text
tool, against the real account) each Sunday at 20:37 UTC, and by hand through
`workflow_dispatch` (#418). A failing tool turns the run red, so a change in
intervals.icu's response shapes, or a script that broke unseen (#384), shows
up within a week.

- `scripts/live-check.test.ts` fails when a new tool is neither called by the
  script nor in its list of tools left out, with the reason.
- It has no `pull_request` trigger, so a fork's code never runs beside the
  key.
- `INTERVALS_API_KEY` is a secret of the `live-check` environment, which only
  `main` may deploy to (`scripts/setup-branch-protection.sh` sets the rule;
  set the secret once with `gh secret set INTERVALS_API_KEY --env
  live-check`). The script makes no writes, but the key can write.
- The log is public, so the workflow passes `--names-only`: each check
  prints its name and `ok` or `error`, an over-budget answer still says
  `OVER BUDGET`, and a failure keeps its category (an error class,
  `auth/config error`, the fields of an unexpected shape). None of the
  athlete's numbers (resting HR, best efforts, CTL/ATL/TSB, year-to-date
  totals) reach the log; the first runs printed them. The workflow also
  drops stderr, which is the server's own logging and can quote an upstream
  error body. To see the numbers, or why a tool failed, run the script
  locally: `bun scripts/live-check.ts [activityId]`.
- The job builds the MCP Apps first. `server.ts` resolves each app's
  `dist/app.html` when it loads, so in an unbuilt checkout the script
  stopped at import with no output, and the first run failed that way
  (2026-11-19). Output that does not end in the summary line now fails the
  step with an error line that says the script stopped early.

## Refreshing the intervals.icu API spec

`docs/intervals-openapi.json` is a vendored, pretty-printed copy of
intervals.icu's OpenAPI document. Re-fetch it when the API changes, or
periodically to catch drift:

```bash
curl -s -A "intervals-mcp/<version> (+https://github.com/ljcl/intervals-mcp)" \
  https://intervals.icu/api/v1/docs | jq . > docs/intervals-openapi.json
jq -r '.info.title, .info.version, (.paths|keys|length)' docs/intervals-openapi.json
```

Anything the spec itself does not say (auth quirks, undocumented behaviour,
open questions) belongs in [api-notes.md](api-notes.md), not here.

## Clearing a `bun audit` failure

`ci.yml`'s `audit` job runs `bun run audit` (`scripts/audit.ts`: `bun audit
--audit-level=high` less a short ignore list). It is advisory on PRs and main
pushes and a **hard gate on the weekly schedule**. Dependabot's bun ecosystem
sends version updates but no security update PRs, so this job is what turns a
new advisory into a red build. Findings are almost always transitive, and
`bun update` will not touch them: it only moves within package.json ranges
(every direct dep is exact-pinned for Dependabot), while the lockfile keeps
serving whatever transitive versions resolved months ago. Try these in order:

1. **`bun audit fix`.** It moves each vulnerable package to the lowest safe
   version that every dependent's range allows, and changes only `bun.lock`
   (or an exact pin that has to move). `bun audit fix --dry-run` shows the
   plan first. This is the usual fix: a few lockfile lines, each one named.
2. **Re-resolve fully**, when a range blocks the fix (see below).
3. **Ignore it**, only when `bun audit fix` lists the advisory under "no
   published version fixes" and its vulnerable code cannot be reached here.
   Add the GHSA id, the package and that reason to `AUDIT_IGNORES` in
   `scripts/audit.ts`. The gate fails once a fixed version ships (the
   advisory leaves `bun audit fix`'s unfixable list), which tells you to run
   `bun audit fix` and delete the entry. Each run prints the ignored
   advisories with their reasons, so the list is never silent.

```bash
bun audit fix --dry-run          # what a targeted fix would change
bun audit fix                    # apply it
rm -f bun.lock && bun install    # or: re-resolve every transitive dep
bun run audit                    # expect "No vulnerabilities found"
```

A full re-resolve is a lockfile-only diff, but it re-races hoisting across the
whole graph — run the entire verification sweep after it (`test:stories`
especially, the only gate rendering the apps in a real browser). Check the diff
for **downgrades and dropped packages**, not just bumps: the winner of the
re-race is whichever constraint is hard, not whichever version is right.
`overrides` in root package.json pins the cases where the race picks wrong
(currently `react-is: 19.3.0` — hoisting can satisfy recharts' peer with
pretty-format@27's `^17.0.1`, whose brand-check misses React 19 elements and
silently stops fragment flattening).

## Storybook

Storybook (`apps/storybook`) renders the UI packages. The `main` build publishes
to GitHub Pages (`storybook.yml`); there is no per-PR hosted build, so review a
branch's UI by checking it out and running `bun run storybook`. The root
`build:storybook` task depends on `^build:storybook`, so a change in any
package the stories reach, including `packages/data` (reached only through
the apps), changes the hash and the deploy rebuilds instead of restoring a
stale `storybook-static`.

A running dev server also exposes an MCP endpoint (`@storybook/addon-mcp`) with
story, docs, and test tools, pre-wired in `.mcp.json` as `storybook` at
`http://localhost:6006/mcp`. The GitHub Pages build is static and has no
endpoint.

The automated UI gate: every story renders in real headless Chromium as a
Vitest browser-mode smoke test and passes axe accessibility, on every PR and
main push. Behaviour lives in stories' `play` functions.

**No pixel-level visual-regression gate exists, on purpose.** Chromatic was
removed once its free snapshot budget ran out; render + a11y + interaction
coverage stayed. Vitest 4 browser mode ships `toMatchScreenshot` if
self-hosted visual regression is ever wanted, but it needs a pinned render
environment and committed baselines, which we chose not to maintain.
`scripts/story-shots.ts` (`bun run shots`) is the look-at-it tool, not a gate:
it renders stories to PNGs in gitignored `story-shots/`, catching what DOM
assertions structurally cannot — a smoothed line implying data between points,
a clipped axis label, a chart that renders perfectly and says the wrong thing.

```bash
bun run shots --list                              # story ids from the build index
bun run shots training-load-app--default          # PNG per story id
bun run shots --width 380 <id>                    # mobile width (pair with the Mobile story)
bun run shots --dark <id>                         # backgrounds.value:dark
bun run shots --hover "svg.recharts-surface" <id> # capture a chart tooltip
bun run shots --url http://localhost:6006 <id>    # shoot a running dev server, skip the build
```

`--hover-at x,y` aims within the hovered element; `--wait` extends settle time
for slow-mounting charts. A shot waits until Storybook shows the story. A story
that throws or never shows is printed with its error, the others are still
taken, and the run exits 1.

### Designing a card with Storybook

Storybook answers three questions about a card. Use them in this order.

**1. Is it one product?** Open **Cards / All**. It shows the built `dist/app.html` of all 11 views on one page, in a host that speaks the real protocol: Phone, Phone Dark, Desktop and Waiting. Look across the cards, not at one: header, first line, left edge, order of the parts, colors. The cards work, so you can change a view, open fullscreen, or press Ask Claude (the message is printed below the card).

```bash
bun run cards                  # phone, phone-dark, desktop, waiting -> story-shots/cards/
bun run cards --width 402      # one sheet at one card width
bun run cards --dark           # all sheets dark
```

The page shows what is *built*. `bun run storybook` and `build:storybook` build the apps first, but a running dev server does not build them again after an edit: run `bun run build` (cached) and reload. A card that is not built says so on the page. `bun run cards` exits with 1 when a card is missing, throws, stays on its placeholder, or calls a tool that has no answer.

**2. What is it made of?** Start a new card from **UI / CardStack**. **Design System / Colors** gives each color with its meaning and **Chart Tokens** the props that all charts share. Colors and Token Reference read `tokens.css`, so a new token shows there with the comment above its group.

**3. Does each state hold?** Write one story per state in the app's package: phone, dark phone, a gap in the data, an old payload, an error. Each story is also a test (`bun run test:stories`). For a change to a card that exists, compare it with the branch point:

```bash
bun run shots --compare origin/main <story-id>…   # <id>.compare.png: before and after, and % changed
```

This builds the merge base in a temporary git worktree and removes it. The pictures are for your eyes and for a PR; there is no visual gate and no baseline in the repository. An id that does not exist fails and writes nothing. A story that fails on one side is reported as failed on that side, never as new.

Rules:

- **A new view, or a new feed**: add it to `apps/storybook/stories/shippedCards.ts`, the only place that maps a tool to its fixtures. Take the data from the package's `src/__fixtures__`, and invent it.
- **The date is fixed.** Each story and each card starts at `STORY_NOW` (`packages/design-system/src/preview.tsx`). Only `Date` changes; timers run.
- **The font is part of the story.** Inter stands in for the host's typeface and
  ships with the preview (`@fontsource-variable/inter`), so a card has the same
  height on each machine. With the machine's own font, the 720 px check failed
  in CI only.
- **Host Theme** in the toolbar changes the host's variables, in Cards too. Claude is the default. `.storybook/preview.tsx` must spread `preview.input`: with `...preview` the toolbar is gone and `hostTheme` in a URL is refused, with no error.
- **Sidebar order** is `storySorts` in `.storybook/main.ts`. Storybook 11 does not read `storySort` in the preview.
- **No tags for states.** Titles, and `tags: ["!autodocs"]` for a story that does not belong on a Docs page, are enough.
- **`storybook tools`** attaches to a running dev server, which can have an old `main.ts`. Add `--no-attach` to use the files on disk.

### Story smoke tests

Root `vitest.stories.config.ts` (deliberately not `vitest.config.ts` — vitest
searches parent directories, so a default-named root config would hijack every
package's bare `vitest run`) defines one `storybook` project via
`@storybook/addon-vitest`'s `storybookTest` plugin, rendering each story in
headless Chromium. All stories use CSF factories, so no vitest setup file is
needed. Config caveats:

- The addon pins project root to `apps/storybook` but resolves co-located story
  globs against `test.dir` — the project's `test.dir` must stay at repo root or
  no story files are found.
- Coverage needs `coverage.allowExternal: true`, or every `packages/*` file is
  "external" and the report is empty.
- Browser resolution: `resolveChromiumExecutablePath()` returns `undefined`
  (no-op) whenever Playwright's pinned build is installed — local and CI. It
  resolves to a path only in sandboxes shipping a different pre-installed
  Chromium and blocking downloads; `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`
  overrides everything.
- CI caches Playwright browsers keyed on the pinned playwright version plus
  runner image; a miss downloads Chromium, a hit installs nothing. Neither
  runs apt-get: the runner image ships every library Chromium links, and
  `install-deps` only added fonts no story renders from a mirror that could
  stall for 10 minutes (#327). A missing library fails loudly, naming it.
- Plain `bun run test:stories` stays coverage-free; `test:stories:coverage`
  adds v8 render-path coverage over every `packages/*` source the stories
  execute (ljcl/strava-mcp#197's report, gated by the ratchet above).

### Autodocs

`@storybook/addon-docs` generates a Docs page per component from stories and
JSDoc. The props in the Controls panel and the MCP manifest come from the
TypeScript types, which needs TypeScript 7.1 or later (7.0 has no API Storybook
can use). Placement is load-bearing: the docs indexer reads `tags` from the
source of `apps/storybook/.storybook/preview.tsx` and does **not** follow its
import of the shared design-system preview, so that file default-exports
`{ ...preview.input, tags: ["autodocs"] }`. Storybook 11 ignores a named `tags` export
beside a re-export: the build stays green and the Docs pages are gone. Write
docs by writing good stories: JSDoc above a `component` or story becomes Docs
prose; opt noisy interaction-only stories out with `tags: ["!autodocs"]`.

`bun run check:story-docs` (`scripts/check-story-docs.ts`) fails when a
component has no Docs page, and names it. It runs in `bun run check` and in CI,
and reads `storybook index`, so it needs no build. Opt out single stories only,
never a whole component: the index cannot tell that apart from a lost tag.

### Per-story axe checks

`@storybook/addon-a11y` runs axe on every story — panel in dev, and inside the
story smoke tests in CI (preview annotations composed into the design-system
`definePreview`). Global default is `parameters.a11y.test: "error"` repo-wide,
so a violation fails the build wherever it appears; do not reintroduce a
per-file `a11y` parameter to route around a violation.

What the sweep that made this repo-wide actually found: all violations were
`color-contrast`, none structural. Three conventions keep the checks honest:

- The design-system preview decorator paints `--color-background-primary` on
  the theme wrapper (axe otherwise measures dark-mode text against the white
  test canvas).
- Hidden/faded `Legend` labels keep contrast-passing text (only the swatch
  dims) because enabled toggles must stay readable.
- `--color-text-tertiary` is decoration, never an element's only label — at
  12px it falls under 4.5:1 in some host palettes.

## Docker image build

Built via `turbo prune @intervals-mcp/server --docker`; the builder stage uses
`--filter=@intervals-mcp/server^...` to build only the server's workspace deps
(the MCP App packages), excluding the JIT server itself. The prune stage
derives the package set from the workspace graph — no edit per package needed
there.

**Which runtime builds the MCP Apps: Node, the `.tool-versions` one.** The
builder copies the `node` binary from a `FROM node:<x.y.z>-trixie-slim AS
node` stage (it never reaches the runner). Vite starts from a Node shebang,
and `oven/bun` ships only a fallback `node` symlinked to bun, so before this
the shipped `dist/app.html` files were built under Bun while CI builds, tests
and renders them under Node. The output is byte-identical today; the pin
exists so a Bun or Vite change cannot make the image diverge from what CI
checked. Bun still installs, runs turbo, and bundles the server.
`dockerRuntime.test.ts` pins the stage's tag to `.tool-versions`, the same way
it pins the `oven/bun` tags to `packageManager` (Dependabot bumps the image,
never the file; `dependabot-autofix.yml` syncs the file).

The builder then bundles the server with `bun build --target=bun` into
`apps/server/dist/index.js` (plus a linked source map, so stack traces name the
`.ts` files). Every npm dependency and the JIT `@intervals-mcp/data` are
inlined, so the runner has no `node_modules` install: a production install
over the pruned workspace used to ship the apps' React, Recharts and maplibre
and, through `vite-config`'s peers, Vite and Rolldown native binaries (#89).

The distroless **runner** stage copies the bundle, the pruned `package.json`
files (the root one for `version.ts`, each app's `exports` map), the server's
`node_modules/@intervals-mcp` workspace symlinks, and each app's `dist/`
explicitly. That per-app COPY list is the image's one manual step — adding an
MCP App means adding one `COPY --from=builder .../packages/<app>/dist` line
there.

Missing a COPY is invisible until the container starts: the symlink and the
manifest are there, so `APP_RESOURCES`' `createRequire(...).resolve()` walks to
a file that is not in the image and startup fails. No image build catches it,
which is why `apps/server/src/dockerRuntime.test.ts` resolves every
runtime-resolved `@intervals-mcp/*` specifier (the `.resolve()` calls; static
imports are bundled) through the target package's `exports` map and asserts
the file lands inside a runner COPY — in both
directions (a stale COPY for a removed app fails too), pinning that destinations
mirror source paths (bun resolves against `/app` as repo root) and that the
entry point a specifier resolves to is covered. It models only `--from=builder`
copies as content, and it is sound only while COPYs are directories — narrowing
one to a single file outruns the test.

Each `docker.yml` build leg (amd64 and arm64) then starts the image before
anything is published: `scripts/docker-smoke.sh` runs it on `PORT=8080`
with `TZ` set, so it never calls intervals.icu, not even for the athlete's
time zone. It waits for the image's own `HEALTHCHECK` to report healthy
(which proves the check reads `PORT`). It then checks `/health` against
`package.json`, that its `commit` is the `EXPECTED_COMMIT` docker.yml passes
(null when unset, as for a local build), that `?token=` in the URL gets the
liveness half only, and that `time_zone_source` is `env`, and checks
that the image carries no `node_modules` install tree, the bearer gate, that
`tools/list` matches `tool-surface.lock.json`, that every `ui://` app resource
returns HTML, that a bad-argument `tools/call` comes back as `isError` and
writes a `tool_call` line with `ts` and the client's name and version (proof
that the call scope works on Bun), that a 2025-era `initialize` is served
and a 2025-era `update-activity` is refused (the write guard), that an
envelope naming an unserved revision gets `-32022`, that
`TZ=Australia/Sydny` with `PORT=abc` exits 1 naming both variables, and that
`docker stop` exits 0 promptly. It also checks that the 401 and the `-32022`
rejection each wrote an `mcp_rejected` line, and that no log line holds the
token. A failing leg keeps the merge job from publishing
any tag. Run it locally against any build:

```bash
docker build -f apps/server/Dockerfile -t intervals-mcp:smoke .
scripts/docker-smoke.sh intervals-mcp:smoke
```
