# MCP App packages

Conventions shared by the eight React MCP App packages
(`packages/{activity-chart,cadence-trends,route-map,training-load,compare-activities,activity-zones,fitness-trend,wellness-trend}`),
then per-app details. Read this before adding or substantially changing an app.

## App shell conventions

Every app's `main.tsx` is the same four-branch state machine, so it lives in
`packages/ui` (`AppShell.tsx`, with the host wiring in `hostRoot.ts`) rather
than in each app.

- **`AppRoot`** connects to the host and renders: connect error → unusable input
  → waiting for input → content. `children` is a render prop, so it only runs
  once `app` and `toolArgs` are non-null and the content component never
  re-checks them. Each pre-content state renders inside the same `AppShell` as
  the loaded app, so the card chrome is stable from first paint.
- **Host context updates are partial.** A `hostcontextchanged` notification
  carries only the fields that changed. The SDK merges it into
  `getHostContext()` before any listener runs. `useHostRoot` listens with
  `addEventListener` and reads that merged context each time. Do not store
  the notification itself as the context. Each field that it omits then
  becomes undefined: the fullscreen toggle disappears and the safe-area
  padding goes (#54).
- **An app with a required id declares `missingArgsMessage`.** `parseToolInput`
  returning `null` then means "the host spoke and the input is unusable" — an
  `ErrorState` naming the missing id, not an endless skeleton. Omit the message
  only when every argument is optional (cadence-trends, training-load,
  fitness-trend, wellness-trend); omitting it on an app that needs an id puts that app on a
  permanent loading skeleton calling the server with `id: undefined`. The
  classification is pure and unit-tested (`classifyToolInput`); the branches
  are storied on `AppRootView`, since a live host is not reachable from
  Storybook.
- **Host arguments are the model's raw arguments.** The server accepts old
  spellings through its aliases, so `toolArgs` may say `activity_id`,
  `activity_id_1`/`activity_id_2` or `weeks`. Each app's `parseToolInput`
  normalises them first, to `id`, `activityId1`/`activityId2` and `days`
  (`days ?? weeks * 7`); nothing else reads the raw object, and the data
  feeds are called with the new names only. The id spellings have one home,
  `packages/ui/src/toolArgs.ts` (`ID_ARG_KEYS`, `ACTIVITY_ID1_ARG_KEYS`,
  `ACTIVITY_ID2_ARG_KEYS`, mirroring the server's `ALIAS_GROUPS` in
  `argAliases.ts`): single-activity apps use its `parseIdToolArgs`, and
  route-map, compare-activities and cadence-trends keep a small
  `src/toolArgs.ts` for their extra fields. Windowed apps (training-load,
  fitness-trend) use its `windowToolArgs`, which also maps the
  `endDate`/`asOf` spellings of `newest` and snake_case keys (#227).
- **`"latest"` is pinned to the run the app first showed.** A view tool
  called with `id: "latest"` hands the app `toolArgs` holding the word, and
  its tool result names the run in `_meta["intervals-mcp/resolvedArgs"]`
  (`RESOLVED_ARGS_META_KEY`, declared in `apps/server/src/latestActivity.ts`
  and repeated in `packages/ui/src/latestPin.ts`). `useHostRoot` registers
  `ontoolresult` before connect and replaces each `"latest"` in `toolArgs`
  with the resolved id, so a view re-mounted later (the chat reopened) still
  shows that run rather than a newer one. Until the result arrives
  `pendingLatest` holds `AppRootView` on its waiting branch, so no app
  fetches the word moments before the pin lands; after `LATEST_PIN_WAIT_MS`
  (1,500 ms) with no result it lets go and the app fetches with `"latest"`,
  so a host that never sends tool results still gets a chart. If resolution
  takes longer than that wait, the app fetches with `"latest"` first and
  refetches once the pinned id arrives: one extra fetch, then the same run.
- **Fetching.** `useServerToolData` is the mount-time single fetch every app
  makes. Anything keyed and on-demand — a stream per selected run — goes
  through `useServerToolFetcher` instead of a hand-rolled effect. Its state
  machine is `KeyedFetchStore`, deliberately outside React so its two rules are
  directly testable: a key is fetched at most once, and only an explicit
  `retry` re-fires a failed one. Do not reintroduce a "cached or in flight"
  guard — a failure satisfies neither, so the effect refetches forever.
  Both hooks pass the same call options (`progressCallOptions`). The host
  restarts its request timeout on each progress notification, and the latest
  message is kept for `LoadingState` to show. The keyed fetcher keeps one
  message per key, on the entry's `progress`. Pick what to render from a
  key's own `loading` and `error`. Do not treat "no data yet" as loading: a
  failed key has no data either, so its error and retry stay hidden behind a
  skeleton.
- **Every app opens with a `CardHeader`.** In a host transcript the card is
  otherwise detached from the tool call that produced it. Subtitles are built
  by a unit-tested helper next to the app's other pure normalizers
  (`buildCadenceSubtitle` is the pattern).
- **No-data is `EmptyState`, never a bare chart frame.** Test what the chart
  actually needs, not just the row count: an activity whose only stream is time
  parses into points that plot nothing.
- **Layout comes from `mode`** and from the card's width: see
  [Card anatomy](#card-anatomy).

Every app bundles as a single HTML file via `vite-plugin-singlefile`
(`INPUT=app.html bunx vite build`) and is served as an MCP resource
(`ui://<app>/app.html`). Apps call their `get-…-data` companion tool (app-only
visibility) on mount.

### Chart accessibility

Every Recharts chart sets `accessibilityLayer` (keyboard focus + arrow-key
tooltip stepping) plus `title`/`desc` props rendered as SVG `<title>`/`<desc>`,
with the narration built by a unit-tested `a11y.ts` in each package (mirroring
route-map's `a11yDescription.ts`). The exception is a chart with no tooltip on a
phone (fitness, wellness, training load): there the layer is off, because its
arrow keys would move dots with no values, and the arrow buttons under the chart
step the days. Host context sync goes through
`useModelContextSync` (`src/contextSummary.ts`), reporting the view state the
model should know about.

## Card anatomy

Eleven views, one card. A card answers a question first and shows how it knows
after that. The parts are in `packages/ui`, always in this order; a card leaves
out a part that it does not need. The story `UI/CardStack` draws all of them.

| # | Part | Component | What it holds |
| - | ---- | --------- | ------------- |
| 1 | Header | `CardHeader` | What this is: title; then type, date or window |
| 2 | Scope | `PillGroup` | Pills that change **which data** is read. All below follows them |
| 3 | Takeaway | `Takeaway` | One sentence from the server. No sentence, no line |
| 4 | Stats | `StatStrip` | Four numbers at most. A missing one is left out, never "-" or 0 |
| 5 | View | `PillGroup` | Pills that change **how** the same data is drawn, directly above it |
| 6 | Chart or map | `ChartFrame`, `ChartPanel` | One unit per plot. A second unit is a second panel |
| 7 | Readout | `AskDay` | The chosen day, week or point, with its steps and the ask button |
| 8 | Legend | `Legend` | Only the marks that no panel heading names |
| 9 | Notices | `Note` | What changes how the card reads today: missing data, a plan that ends |
| 10 | Details | `SectionHeading`, `RowGrid` | Rows and lists |
| 11 | Source | `SourceNote` | Where the numbers are from. What is true of them on every call is folded away |
| 12 | Actions | `PillButton` | Two at most |

Rules, most of them checked after every story of a `CardStack` by
`checkCohesion` (`packages/design-system/src/cohesion-checks.ts`):

- **One root, one edge.** An app's root element is `CardStack`. `AppShell` alone
  insets the content, and the stack alone sets the space between parts, so a
  part has no outer margin and no side padding.
- **Text** is 16 px for a title or a stat, 14 px for a sentence or a row, 12 px
  for a label or a caption, and 11 px only inside a plot. 20 px is for the one
  `lead` stat. Sentence case everywhere, no capitals. Body text is primary or
  secondary; tertiary is for axis labels.
- **Formats**: "10 Jul" (with the year when it is needed), "9.98 km",
  "5:16 /km", "142 bpm". No ISO date, no `5'16"`, a space before the unit.
  `formatShortDate`, `formatKm` and `speedDisplay` in `packages/data` write them.
- **An inline phone card is 720 px high or less**, because the host clips a tall
  card. A story that must be taller gives the reason in `parameters.tallCard`.
  The takeaway and the stats end in the first 260 px.
- **Width decides the layout**, not `displayMode`: Claude's side panel reports
  `fullscreen` at about 320 px. Use a container query or a wrap.
- **The card has no number of its own.** A takeaway, a verdict and a difference
  come from the server, where the text tool reads them too.

`takeaway`, `notices` and `about` are the names in every app-only feed. They are
optional there: a host caches the app and the feed apart, so a card also draws an
older feed that has none.

### Colours

One hue has one meaning on a card. The tokens are in
`packages/design-system/src/tokens.css`; `chart-contrast.test.ts` holds each to
3:1 on every host card and keeps the ones that share a plot apart.

| Token | Meaning |
| ----- | ------- |
| `--chart-heartrate`, `-pace`, `-power`, `-cadence`, `-altitude`, `-grade` | What a sensor measured. The same in every card |
| `--chart-distance`, `--chart-fitness`, `--chart-sleep` | Volume, and what is built slowly: blue |
| `--chart-load`, `--chart-fatigue` | Strain: violet |
| `--chart-form`, `--chart-hrv` | Readiness: teal |
| `--chart-resting-hr` | Heart rate's red |
| `--chart-trend` | An average over its own bars: neutral |
| `--chart-warning` | A state that needs care: a spike week, deep fatigue, a steep ramp |
| `--chart-intensity-easy`, `-moderate`, `-hard` | One hue, pale to dark, because hard is not bad |
| `--chart-run-a`, `--chart-run-b` | The two runs of a comparison |
| `--band-usual` | The athlete's usual range: neutral, because outside is not bad |

Warning text and boxes use `--color-text-warning` and
`--color-background-warning`. The danger tokens are for a failure (a message that
was not sent), never for a training number. Do not colour a change green or red
unless the server says that one direction is better. Color is never the only sign:
a `Swatch` has the shape of its mark, and a warning has an icon.

The host's variables win over `tokens.css`. The fallbacks and `claudeTheme` are
the values that Claude publishes, and every story uses `claudeTheme` unless it
names another theme.

## Targeting mobile

Use `useMobileMode(hostCtx)` from `@intervals-mcp/ui`. Do not roll your own
detection. Five signals at a 640px breakpoint, any one triggers mobile:

1. `host.platform === "mobile"` (strongest, rarely populated)
2. `deviceCapabilities.touch && !deviceCapabilities.hover`
3. `containerDimensions.width` or `maxWidth` under the breakpoint
4. Live `window.innerWidth` via `useSyncExternalStore` (the reliable fallback
   on Claude iOS where the first three are empty)
5. UA sniff for iPhone, iPad, Android

640px covers iPhone Pro Max, rotated iPad split view, and narrow desktop side
panels. Bias toward mobile: false-positive mobile on desktop is cosmetic;
false-negative on mobile makes charts unreadable.

Mobile token patterns: views take a `mode: "mobile" | "desktop"` prop and
read `getChartTokens(mode)` (axis font, stroke widths, dot scale).
Axes, margins and cursors are shared props ([Recharts specifics](#recharts-specifics)).
A phone may drop a dense overlay or a secondary control; `Legend size="touch"`
gives tappable vertical padding.

On a phone, every control answers a tap over 44 px of height, and nothing ends
outside the card (#621):

- `AppShell` puts `data-app-mode` on the card, and the shared controls key
  their touch styles on it. A pill is 32 px high with a 44 px tap area from a
  pseudo-element, a legend entry is 44 px high. A new icon button needs the
  same treatment.
- A `PillGroup` wraps to more rows. Do not put one in a strip that scrolls
  sideways.
- A last tick on a distance or date axis needs room at the right:
  `CHART_MARGIN` has it.
- `packages/design-system/src/mobile-checks.ts` checks all this after every
  story in the `claudeIosCard` viewport: cut axis labels, controls off the
  card, and tap height. It asks the browser what is under each point, so an
  area that a neighbour covers does not count. Data marks inside a chart, such
  as the run dots in cadence-trends, are not measured: a list or a button beside
  the chart must give the same choice.

Storybook mobile previews spread `...mobileStory()` from `packages/ui`: the
`claudeIosCard` viewport, `layout: "fullscreen"`, and the story inside
`MobileCardShell`, which is what renders inside the host iframe, not
Storybook's padded canvas. A view that does not set its own height gets it as
`mobileStory({ height: 260 })`. A desktop story spreads `...desktopStory()`: the
same shell at 760 px, on a host that offers fullscreen. The preview loads
`reset.css`, as every app does, so a story has the type and the margins that ship.

## Fullscreen layout

In fullscreen, a chart card has the height of its container, and the chart takes
what the rest leaves (#625). `FillLayout.tsx` in `packages/ui` holds the rules:

- The app passes `fill` to `AppShell`. The route map does not: it scrolls.
- The size decides, not the mode alone, because Claude reports `fullscreen` for
  the desktop side panel too. The size is the
  live window. `containerDimensions` is not used: a host can change the mode and
  not send it again, so it can describe the inline card. Under 280 px high the
  inline layout stays.
- A host report of a display mode replaces the toggle's own state, also when it
  names the same mode as before (`displayModeReports`, counted in `useHostRoot`).
- `AppShell` puts `data-fill` on the card: `tall`, or `wide` for a box under
  500 px high and at least 560 px wide, as a phone on its side.
- `FillTop` holds what is above the chart. In a `wide` card its parts share a
  row. `FillChart` is the chart's box, and has at least half of a `tall` card.
  Inline, both change nothing.
  The chart box grows with its content, so notes and a legend inside it must not
  squeeze the plot: give the plot a minimum (`OverlayView`, the wellness panels).
- `FillChart` sets `--chart-height: 100%`. A chart that sizes itself by
  `chartAspect` reads `useFill()` and takes `height="100%"` instead.
- What is under the chart (the week panel, the ask row, the taper plan) gets `order: 1`, so
  that the legend stays with the chart, and the card scrolls. In a `wide` card the
  ask row with a day's values comes before the legend: it is the chart's readout.
- The tree is the same in both modes, so zoom and pill choices survive.

Each chart card has three stories made with `fullscreenStory`: 390 x 844,
844 x 390 and a 320 px side panel. After each one, `checkFill` fails a page that
is too high, a card that overflows (unless the story says `scrolls`), and a
chart under half of a tall card.

Not checked on a real iPhone yet: the size that Claude iOS reports in
fullscreen, whether the app rotates, and the bottom inset.

## Card chrome and theming

MCP Apps own their outer chrome, not the host:

1. Server emits `_meta: { ui: { prefersBorder: false } }` on BOTH the resource
   descriptor AND the content response. Both derive from the `APP_RESOURCES`
   table in `server.ts` via `appResourceMeta`, so a new app is one table entry
   (per-app extras like route-map's `csp` go on the entry's `ui` field).
2. The app wraps content in a card with background, border, border-radius,
   responsive padding: mobile `{ y: 16, x: 14 }`, desktop `{ y: 24, x: 20 }`,
   each plus `safeAreaInsets.*` via `calc()`.
3. Mobile adds outer margin so Claude iOS (which gives the iframe zero
   surrounding padding) does not clip the card border at the iframe edge.
4. Fullscreen: `AppShell` owns the enter/exit toggle; it renders only when the
   app passes its connected `app` AND the host advertises `fullscreen` in
   `availableDisplayModes` — no dead button on hosts without the capability.
   After a request, the toggle shows the mode that `requestDisplayMode`
   returned. Some hosts grant a request and do not send new context, so this
   echo keeps the toggle correct. The next mode that the host reports
   replaces the echo.
   The layout of the card follows from the same mode: see
   [Fullscreen layout](#fullscreen-layout).
5. Width constraint keeps children from forcing the card wider than the iframe:
   `boxSizing: "border-box"`, `width: calc(100% - ${outerMargin * 2}px)`,
   `overflow: hidden`. Without it a too-wide footer forces horizontal scroll
   plus a clipped header. Footer rows use `flex-wrap: wrap`.

Theming flows entirely from the host: `packages/design-system/src/tokens.css`
intentionally has no `@media (prefers-color-scheme: dark)` rule, because
host-injected vars fight partial overrides from a media query on `:root`. Dark
mode on Claude iOS comes from the host sending dark vars. Storybook simulates
dark via the `[data-theme="dark"]` selector on its decorator; a dark story
variant needs only `globals: darkGlobals` (from `@intervals-mcp/design-system/preview`),
never a per-story decorator.

## Recharts specifics

- **Shared props.** Spread `CHART_MARGIN`, `xAxisProps(mode)`, `yAxisProps(mode)`
  and `gridProps`, and pass `lineCursor` or `barCursor` to a tooltip: Recharts'
  own cursor is `#ccc`, also in dark mode. The X axis has a height of its own
  (24 px) and its labels are inside it, so `margin.bottom` is 4 and holds the
  descenders. It was 24 on top of the axis for a long time, which left an empty
  band under every chart.
- **Every Y axis is `Y_AXIS_WIDTH` wide**, so the plots of stacked panels line up.
  Its unit is in the panel's heading, not turned beside the axis.
- **Highlight dots**: custom `dot` renderers beat extra `Scatter` series —
  Scatter draws a symbol for every row including nulls, so highlights arrive
  with phantom points attached.
- **Lines between sparse points**: efforts are weeks apart; `type="linear"`
  beats a spline that would invent times between them.
- Shared Recharts numeric tokens live in
  `packages/design-system/src/chart-tokens.ts`; use `getChartTokens(mode)` in
  any new chart view. MapLibre/canvas colours are concrete hex, not CSS vars.
- Speed, pace and their labels come from `speedDisplay` in `packages/data`
  (#63); a stopped pace sample is a gap. Pace axes take `percentileRange` as
  their domain with `allowDataOverflow`.

## Headless primitives (Base UI)

[Base UI](https://base-ui.com/) (`@base-ui/react`, pinned in `packages/ui`) is
the headless primitive of record for any non-trivial interactive control —
anything needing focus management, positioning, dismissal, or roving tabindex
(Select, Menu, Dialog, Popover, Combobox, Slider, ToggleGroup). Reach for it
before hand-rolling these. Keep styling in CSS Modules with `data-*` selectors
(Base UI exposes `data-pressed`, `data-disabled`, etc.). Use `@base-ui/react`,
not the frozen `@base-ui-components/react`.

- `Pill` / `PillGroup` and `Legend` / `LegendItem` are built on Base UI
  `Toggle` / `ToggleGroup`: arrow-key roving focus, one Tab stop; pressed
  values derive from children props.
- Every `PillGroup` takes a required `label` (its `aria-label`), so a screen
  reader names what the pills choose (#398). A one-of-N picker (the default)
  is a `radiogroup` of `radio` pills with `aria-checked`: ToggleGroup's single
  mode changes only value handling, not ARIA, so `PillGroup` sets the roles
  itself. Arrow keys move focus and Space or Enter selects. Pass `multiple`
  only for pills that turn on and off on their own (activity-chart's Smooth,
  route-map's Add point): those stay toggle buttons with `aria-pressed`.
  Stories query a picker's pills by `role: "radio"` and check
  `aria-checked`; legend toggles stay buttons.
- Not everything needs a primitive: `Tooltip` (inside Recharts' tooltip, which
  owns positioning), `Skeleton`, and `AppShell` are presentational and stay
  hand-rolled.

## View-exposed tools (host-driven views)

`App.registerTool` lets the model drive a rendered view ("show me the climb at
14 km" pans the map instead of describing it). Two SDK constraints collide, and
`packages/ui/src/viewTools.ts` resolves them: registration must happen before
`connect()` (`registerTool` only advertises the capability while `!transport`),
while the state a tool acts on (map viewBox, brush window) only exists after.
So the declaration registers up front against a stable shim in `onAppCreated` —
the one pre-connect seam `useApp` offers — and the component installs the live
implementation with `useViewTool`. A call landing before the view mounts
answers "still loading, or it failed to load" (a card showing its ErrorState
never mounts the handler either), not an SDK throw.

**There is deliberately no host-capability gate**: `McpUiHostCapabilities` has
no key meaning "the host calls tools the *app* exposes", a gate could not work
anyway (capabilities arrive after registration must have happened), and none is
needed — registering pre-connect sends nothing, so an unsupporting host sees
one extra key it already ignores.

Schemas are zod objects (`.strict()`, every field `.nullish()`): zod 4
implements Standard JSON Schema, which `registerTool` needs, and already ships
in every app through ext-apps. The registry drops null-valued arguments before
the handler runs, so null means not given. Every field is optional because a
view tool is a nudge. View tools carry `readOnlyHint: true` **with
`destructiveHint: false` stated explicitly**. Each tool echoes its effect back
through the existing `useModelContextSync` summary.

An app declares its tools in `src/viewToolDeclarations.ts` (exporting
`VIEW_TOOLS`; `main.tsx` renders on import, so a test cannot reach a
declaration there). Its `viewToolDeclarations.test.ts` calls
`expectViewToolContract(VIEW_TOOLS)` from `@intervals-mcp/ui/testing`, which
drives the declarations through a real `App` the way a host does: strict object
with nothing required, read-only annotations, every field accepts `null`, an
unknown key is rejected. The same test pins the tool's field names, bounds and
prose with `advertisedViewTools` and `viewToolFields`. A field missing
`.nullish()` or an object missing `.strict()` otherwise fails only when a host
calls the tool.

A story drives a card the same way with `ModelDriven`
(`packages/ui/src/storyHost.tsx`): a button for each call, then the reply and
the context summary, which `modelDrivenProbes` reads. For a card that asks
Claude, `askingApp()` there is the host, and `asked` holds what it was sent.
Only stories import that file, so it is not in a built app.

## Asking Claude from a card

One shared action puts a message in the chat as the athlete's own:
`useAskClaude` and `sendToChat` (`packages/ui/src/askClaude.ts`, #623). A card
never calls `sendMessage` itself.

- `available` is false when the host does not advertise `message`. Then the
  card shows no ask button, and plain rows where a row would ask.
- The message is a request that the athlete could have typed, and it names the
  activity id or the date, so the model does not guess.
- After a tap the card says "Continue in the chat." It never says that the
  request was done: a host can send the text or only fill the message box. A
  refusal shows that the message did not go. After a timeout or a lost
  connection it can still arrive, so the note says to look in the chat. The
  note goes when another day, week or scope is chosen. The button stays
  usable, but a second tap before the host answers sends nothing.
- `AskDay` is the row for a chart of days or weeks (fitness, wellness): the
  arrows and a press on the chart choose the day (`pressedPoint`), and a line
  on the chart marks it. The date is between the arrows and "Ask Claude" at the
  right. On a phone these charts have no tooltip, because it hides
  the chart: the row shows the chosen day's values (its `children`), and they
  stay. It does so on a host that takes no messages too, without the button. The training load card asks from the week panel's runs.
- Not checked yet on a phone: whether Claude iOS advertises `message`, and
  whether it sends the text or only fills the message box.

## Entry points (cards opened with no question)

Claude can list a connector's card on its Artifacts page, where the athlete
opens it with no question (#628;
<https://claude.com/docs/connectors/building/mcp-apps/entry-points>, read
2026-12-28). The tool's `_meta` asks for it:

```json
{ "openai/ui": { "entrypoints": [{ "type": "global" }] } }
```

`GLOBAL_ENTRY_POINT` in `server.ts` holds the key. `view-training-load`,
`view-fitness-trend` and `view-wellness` carry it, and an integration test names
them. Do not add it to a tool that needs an argument: the athlete gives none, so
`{}` must give a useful card. Claude can still choose a value for an optional
input. `_meta` is inside `tool-surface.lock.json`, so a new mark costs the
athlete one more approval of that tool.

From the docs: custom connectors qualify, a change can take about two hours to
show (**Refresh tools list** is faster), and Claude can ask for approval before
the card opens. They name the web page only.

Not checked yet, so record it here after a release: whether Claude iOS lists the
cards, whether it asks for approval first, and whether a pin works there. If iOS
does not list them, remove the key in the next change of the lock.

---

## Per-app notes

### Activity Chart

`view-activity-chart` renders an interactive Recharts chart (HR, power, pace,
altitude overlays; cadence and grade where recorded).

- X-axis `Brush` zoom: drag handles to zoom into a window; the window is
  controlled state joined to the memoized chart-tree deps (an uncontrolled
  Brush resets whenever the tree rebuilds), so it survives preset/legend/
  smooth toggles. Brush internals are themed via `:global` selectors in the
  CSS module.
- Lap/segment band labels sit top-left per band; `selectLapLabels`
  (`src/lapLabels.ts`, unit-tested) walks bands against the visible axis window
  and measured plot width, drawing a label only when its text clears the
  previously drawn one — the first of a crowded run wins, the rest drop out.
  Plot width comes from a `ResizeObserver` bucketed to ~24px (floored at a
  mode-based estimate) so minor reflows don't churn the memoized tree.
- Running-dynamics overlays (ground contact time, vertical oscillation, and
  related metrics recorded on run activities) are available via the "Form"
  preset, which draws them alongside its own legend toggles on top of the
  base metric set.
- A metric that is present but `null` at a given sample (a real gap in the
  recorded stream) draws as a break in the line rather than a fabricated
  zero, spike, or interpolated value; see the `gappyRun` fixture and stories
  for the intended rendering.
- A stream-less activity arrives as `noStreams: true` with an empty `time`
  stream and shows the EmptyState; there is no retry, because a retry cannot
  succeed (#65). `set-brush-window` answers an empty chart with the same
  no-streams error, reset included. A time window (`fromSeconds` / `toSeconds`)
  zooms a swim through its `time` values, since Brush is index-based and the
  swim's axis is distance; mixing km and seconds in one call is refused. The
  reply describes the window on the axis it was asked in, the context summary
  on the brush's own axis.
- A run also has a Splits view (#622) and an interval session a Reps view
  (#624), chosen with the View pills, the `view` input or `show-chart-view`. A
  view the activity does not have opens on the streams. Both draw rows of one
  grid (`PaceRows.module.css`) with a bar for the pace; `paceScale`
  (`paceRows.ts`) sets the lengths, and every number is the server's.
- Splits: one row per km with a mark for the grade-adjusted pace. A press on a
  row zooms the streams to that km. More than 12 km (`MAX_INLINE_SPLITS`) opens
  in the server's 5 km groups, because Claude clips a tall card. A column with
  no data (no altitude, no heart rate) is left out, never 0.
- Reps: `get-activity-reps-data` is called twice, keyed `reps` and `similar`,
  when the view first opens. The bars do not wait for the search; the similar sessions have
  their own loading line, reason and error below them. No recovery is drawn: a
  jog recovery is not in the result.
- The model context describes the view on screen (`splitsSummary`,
  `repsSummary`), not the hidden streams chart.

### Cadence Trends

Four views: Trend timeline, Scatter plot, Pace Zones, Overlay comparison.
The zone view buckets runs by the feed's `paceZones`: the athlete's Run pace
zones (slowest first), else the fixed `PACE_ZONES` for an older feed or an
athlete with no threshold pace. Each bar's shade follows its zone's pace
(`zoneOpacities`, darkest for the fastest), and the axis shortens "Zone 5a"
to "Z5a". `computeZoneStats` and the scatter's cadence-against-pace line
(`cadencePaceRegression`) come from `@intervals-mcp/data`, where
view-cadence-trends' text reads them too. Runs under 1 km are not in the
feed; the context summary names how many were left out.
Calls `get-cadence-trend-data` on mount with `days` (the payload echoes
`days`; the subtitle and context summary say "last 6 weeks" for a whole
number of weeks, else "last 30 days", as the server's view text does) and
`get-activity-streams-raw` for per-second overlays on demand through the
shared `useServerToolFetcher` (one
keyed fetch per selected run, each with its own loading/error/retry). The
overlay's loading state shows the progress line of the first selected run
that is still loading.

Overlay run selection has two entry points sharing `toggleRunSelection` (capped
at 4): clicking Trend/Scatter dots, and `RunSelectList.tsx` — a Base UI
`ToggleGroup` of chips (roving tabindex, one Tab stop, `aria-pressed` per run).
Recharts `Cell` dots carry no tabindex/role/key handling, so the picker is the
accessible alternative rather than fighting SVG focus. Unselected chips disable
at the cap so the limit is legible.

`set-view` (`view`, `runIds` up to 4, `xAxis`) lets the model drive the view;
`runIds` replaces the selection, in the order given, so overlay colours follow
it. The view's text lists each run with its id (`cadenceTrendLines`), and
the description also points the model at `list-activities` for ids. `resolveSetView` (`src/setView.ts`, unit-tested)
matches an id with or without the `i` prefix (not `"latest"`), and a refusal
names ids the chart lacks apart from runs with no cadence, each once; a
`runIds` or `xAxis` without a `view` moves to the overlay, while an empty
`runIds` only clears the selection. The overlay x-axis and the legend's hidden runs are `App` state
(`OverlayView` is controlled), and the context summary reports the axis while
the overlay shows. Like `set-scope`, the reply claims "Showing" only for what
is drawn: `overlayRunStatus` (`src/normalize.ts`, the reading the overlay
draws from) puts each selected run in one of drawn, hidden, loading,
noStreams or failed, and the reply and the overlay's context summary name the
rest by state ("Tempo is still loading.", "Hidden in the legend: Tempo."). The
reply goes out before a new run's fetch starts, so it says such a run is still
loading. `runIds` shows any run in it the legend had hidden; leaving the
overlay shows every run again, as when the overlay owned that state.

Trend uses a time axis (`dateTs`, UTC day), so gaps in running show as gaps.
`trendTimeAxis` gives it whole-day ticks (`ceil(span / 4)` days apart): left
to Recharts it ticks every run's x and repeats a day's label (#145). The
average line is `timeRollingAverage`, a trailing 14-day window by UTC day
(`TREND_WINDOW_DAYS`), and it breaks across a gap of more than 14 days
(#148). Rows stay one per run, so the break comes from two Lines
(`trendEven`/`trendOdd`) taking alternate stretches, each null on the
other's, with `connectNulls` off; gap rows or a Line-level `data` would
risk the Cell and tooltip mapping below. Runs on one day share an x, and Recharts' `ComposedChart` has only an axis
tooltip, which picks one row for all of them; the trend tooltip therefore
lists every run that day (`runsByDay`), name, cadence and pace each. Zone
whiskers run from min to max (`buildZoneRows`). Overlay colours follow selection
order (`assignOverlayColors`); runs sharing a name are labelled with their date
(`overlayRunLabel`). A selected run that loaded with `noStreams: true` (#65) is
left out of the lines and named in a muted note, with no retry; if every
selected run is stream-less the overlay shows an EmptyState. The pace Scatter
reads the chart's own data and Recharts skips a null pace; a Scatter-level
`data` filter makes the shared tooltip show the wrong run for some dots.

### Route Map

The most complex app; defaults to a MapLibre basemap with a pure-SVG offline
grid fallback (no Recharts). Calls `get-route-map-data` (app-only) with
`id`.

- `basemapMap.ts` makes the MapLibre map for every mode: the style, its
  load timeout and fallback, guarded layer adds, and the style swap on a theme
  change.
- Suggestion mode: with no `id` the app is `view-route-suggestions` and
  calls `get-route-suggestions-data` (app-only) with the tool's arguments;
  `SuggestionMap` wraps `RouteMap` and passes its picker (one entry per
  past or generated candidate) in the `beforeMap` slot, which renders under
  the card header and above the map. Each candidate is a route-map payload
  built by `buildTrackMapData` (the same builder as an activity's), so the
  elevation strip and metric colouring work unchanged. A hill for repeats and
  each via point are waypoints (`climb` and `custom` kinds,
  `buildSuggestionsMapData` in `routeMapData.ts`).
  The feed reads one planned run and reports the call's warnings. Each
  candidate's numbers (`stats`: distance and its difference from the plan,
  climb, score and what lost points, path and green share, crossings,
  signals, main-road km) come from `suggest-run-route`'s own `toStructured`
  run, so the card's stat strip (`suggestionStats.ts`) and the text cannot
  disagree; the run line names the start source, and without ORS_API_KEY
  the warnings carry the text's `NO_ORS_NOTE`. An argument the athlete must
  change (a `RouteSuggestionError` that is not `retryable`, or no planned
  run) comes back as a payload with no candidates and the message in
  `warnings`, shown under the card header with no retry; an upstream fault
  stays an error with a retry. The model context and narration name the
  planned run and the candidate's place ("suggested route 2 of 3"), and
  the `select-route` view tool (1-based `option`, installed by
  `SuggestionMap`) switches the candidate; with no candidate the context
  says why.
- Heatmap mode (`view-run-heatmap`): the same HTML is served as
  `ui://route-map/heatmap.html` with `data-view="heatmap"` on `<html>`
  (`view` in `APP_RESOURCES`), because the app sees a tool's arguments and
  not its name, and these arguments are all optional, as the suggestions'
  are. `RunHeatmap.tsx` calls `get-run-heatmap-data` once and unpacks the lines
  with `unpackHeatLine`. `HeatmapBasemap.tsx` draws them as one MapLibre
  layer, colour and width by `heatStep`, with the saved corridors as an
  outline; `HeatmapGrid.tsx` is the offline fallback, one SVG path per step.
  A tap or the pointer picks the nearest line (`pickLine`,
  `heatmapLayers.ts`); the most-run places are buttons that move the map and
  pick the line, so the numbers are there without a pointer. `set-viewport`
  takes only `reset` here.
- Heatmap drawing time, headless desktop Chromium with a GPU, 360 px wide at
  3x, median of 3, from the map's creation to its last long task:

  | Story | Lines | Points | JSON (gzip) | Full speed | CPU 4x slower | 6x slower |
  | --- | --- | --- | --- | --- | --- | --- |
  | `MobileFullYearBasemap` | 2,478 | 9,912 | 102 KB (25 KB) | 0.3 s | 1.0 s | 1.6 s |
  | `MobilePayloadCapBasemap` | 5,724 | 22,896 | 238 KB (57 KB) | 0.3 s | 1.1 s | 1.7 s |

  The longest task is about the same in both (0.4 s at 4x, 0.7 s at 6x), so
  the basemap costs that, not the lines. A pan or a zoom stays at 17 ms a
  frame (95th percentile), the longest frame 67 ms. Not measured in the
  Claude iOS app.
- Route mode: with a `route_id` the app is a stored route
  (`toolArgs.ts` passes `route_id`, `version`, `compare_to_version`,
  `waypoints` and `waypoints_version` to `get-route-map-data`).
  `RouteView.tsx` renders it. The payload's `route` field
  (`buildStoredRouteMapData`, `routeMapData.ts`) carries the sections,
  via points, km markers, per-section warnings and an optional compared
  version, all as indices into `coordinates`. Both views draw one line with
  a colour per section (`routeLayers.ts`), km markers, via points (a
  turnaround is styled apart), stretch pins (`endIndex`), and the compared
  version as a faint dashed line under the changed part. `RouteDetails.tsx`
  lists the sections, "version N of M", the change and the warnings.
- Route edits (`RouteEditPanel.tsx`, `useRouteAmend.ts`, `routeEdit.ts`)
  show only when `route.editable` (the latest version) and an app is
  connected. They are: drag a via point (`move_via` to "lat,lng"), add a
  point by tapping the map (`insert_via` at the nearest route km), select
  and remove a via point, and replace a km range directly or through a
  place. Each gesture also has a labelled control. Each edit is one
  `amend-route` call from the shown version; the controls are disabled
  while it runs. On `applied: true` the app fetches the new version
  (`useServerToolFetcher`), compared with the old one, with the pins'
  `waypoints_version`, and the line "Route X is now version N (…)" goes
  into the `useModelContextSync` summary, so the chat gets the new
  `route_id` and version. On `applied: false` the server's warning shows,
  and on `isError` its text. amend-route is a write, so the server refuses
  it from a 2025-revision client, which is how claude.ai loads apps
  (docs/architecture.md). On that refusal, or a failed call, the app sends
  the operations to the chat with `sendToChat` (when the host takes
  messages) so the chat model makes the call. The note then says the chat
  will apply it, never that it is done.
- Geometry always comes from the `latlng` stream: intervals.icu has no
  encoded-polyline endpoint (`GET /activity/{id}/map` returns the same
  latlng stream at the same resolution, nothing more; see docs/api-notes.md).
  Samples whose latlng is `null` are dropped from every aligned stream at
  that index, then everything is jointly downsampled to about 1,000 points:
  lat/lng/time/distance take the bucket's last sample so the axes stay
  gap-free, other metrics take the bucket mean of non-null samples and may
  still render as a gap. Stream-less (manual) activities have no GPS at all
  and render with no route.
- Projection math (`src/normalize.ts`): fit to bounds with padding, scale
  longitude by `cos(latitude)`, flip latitude so north is up.
- Metric colouring when streams exist (`src/metrics.ts`): binned same-colour
  path runs, gradient legend, pointer/touch scrub (nearest-point crosshair +
  tooltip), linked elevation strip (`src/elevationProfile.ts`) sharing the
  scrub index.
- Zoom/pan via SVG viewBox windowing (`src/panZoom.ts`): wheel+drag desktop,
  pinch+drag mobile, keyboard (focusable region; arrows pan, `+`/`-`/`0`
  zoom/reset) plus always-visible zoom buttons; changes announced via polite
  `aria-live`. Clamped to base frame; marker/stroke sizes counter-scale.
  `touch-action`: `pan-y` at base zoom, `none` once zoomed.
- Annotation layers, each toggleable via the footer legend: a marker at the
  end of every WORK interval (`activity.icu_intervals`; RECOVERY intervals
  get no marker, since the app only shows the splits a runner planned, not
  intervals.icu's rest/auto-pause segmentation), km split dots
  (`src/annotations.ts`; km marks thinned 1/2/5… per length), and
  caller-pinned waypoints. WORK-interval end times are resolved to coordinate
  indices via `indexAtOrAfterTime` (`apps/server/src/streamDownsample.ts`,
  called from `buildLapMarkers` in `routeMapData.ts`), by time rather than by
  intervals.icu's own indices, because those reference the full-resolution
  recorded stream, not the downsampled one the map renders. Waypoints are
  anchored by km in `apps/server/src/mapAnchors.ts`, which only handles
  waypoints, not lap markers.
- Waypoints: `waypoints` array (`km`, `label`, `kind: fuel|climb|water|custom`)
  anchored by cumulative distance (`resolveWaypoints` in `mapAnchors.ts`;
  recorded distance stream when present, else haversine cumulative distances).
  Out-of-range waypoints drop into `waypointWarnings`. Per-kind coloured
  diamonds on grid and elevation strip; colored circles on the basemap
  (`WAYPOINT_COLORS` — concrete hex, theme-invariant); counted in the a11y
  narration.
- Screen-reader narration (`src/a11yDescription.ts`): kind, distance, climb,
  loop vs point-to-point, geographic extent, altitude range, colour metric,
  annotation counts — in both views (SVG `<title>`/`<desc>` wiring asserted by
  SSR-markup tests; basemap as visually-hidden text + canvas `aria-label`).
- Screen-reader narration aside, the basemap (`src/BasemapView.tsx`) is the
  **default view**; a failed style load falls back silently to the offline SVG
  grid (keeping SVG zoom/pan). Track renders as GeoJSON line features reusing
  the same colour binning (`buildColorRuns` in `src/basemapData.ts`). Native
  MapLibre zoom/pan behind `cooperativeGestures`; OSM attribution via control;
  scrub tooltip positioned via `map.project`.
- `set-viewport` and reset frame the basemap camera through `BasemapView`'s
  `frame` prop (`src/basemapCamera.ts`, padding 36, max zoom 17); a frame
  sent before the style loads is applied on load, or, if the style fails
  instead, framed and announced on the grid (`gridViewForRange`, #144). The
  argument checks and their error texts live in `src/viewportRequest.ts`, so
  both views give the same reply.
- The live region and the model context say which stretch of the route is
  in view, in one wording for both views (`visibleRoute` and `describeView`
  in `src/viewport.ts`, #53): "Showing the whole route" exactly when every
  track point is in view, otherwise the stretches in view by km ("Showing
  12.0–16.0 km of the route"; a loop's start reads as its first and last
  kilometres). A point is in view inside the grid's viewBox, or inside the
  basemap bounds MapLibre reports on every `moveend` (the model's frame, the
  user's own pan, zoom or resize). With no distance stream the wording falls
  back to the zoom factor. The grid announces only button, keyboard (zoom
  and arrow-key pan, all through `applyView`) and model moves; wheel, pinch
  and drag reach the model context without an announcement.

**Basemap tile source and CSP.** The route-map resource declares
`_meta.ui.csp` on **both** descriptor and content response:

```jsonc
{ "ui": { "prefersBorder": false, "csp": {
  "connectDomains": ["https://tiles.openfreemap.org"],
  "resourceDomains": ["https://tiles.openfreemap.org"]
} } }
```

Tile origin is OpenFreeMap's public instance: $0, no key, no infra, one
CSP origin for style + tiles + glyphs + sprites, stock MapLibre style URL. The
style follows the host theme (`useDocumentTheme`): Liberty for light, `dark`
for dark; a theme change calls `setStyle` on the live map and re-adds the
overlays on `style.load`, keeping the camera. Its
risk (donation-funded, no SLA) is covered by the offline-grid fallback, with
self-hosting OpenFreeMap or a Protomaps PMTiles extract on R2 as the escape
hatch — those add cost and either another origin or the `pmtiles` protocol
shim, so they wait until the public instance actually degrades. The Claude
host honours the CSP allowlist on desktop/web and iOS.

**MapLibre worker bundling is load-bearing.** maplibre-gl (v6, ESM-only) is
inlined by the single-file build. Its worker is an ES module importing a shared
sibling chunk, which a Blob-spawned worker inside one HTML file could never
resolve, so the `bundledRawWorker` plugin (`packages/vite-config/maplibre-worker.ts`)
serves BasemapView's `maplibre-gl/dist/maplibre-gl-worker.mjs?bundled-raw`
import as that module flattened into one self-contained IIFE by a nested Vite
build; BasemapView hands the string over as a Blob URL via
`maplibregl.setWorkerUrl`. A worker re-bundled as part of the app build loses
its GeoJSON code path once vite-plugin-singlefile flattens the bundle: tiles
render but every GeoJSON overlay (track, markers, halos) throws in the worker
and silently vanishes. The nested build keeps the worker outside the app graph,
entering only as a string literal. The plugin must stay registered wherever
route-map sources are served: route-map's vite.config (build + vitest) and
Storybook's `viteFinal`. Bundle: ~2.12 MB raw (~554 KB gz).

Grid stories pin `basemapEnabled: false` (deterministic offline fallback, no
live tiles) so browser-mode story tests stay hermetic; the Basemap stories
exercise the real default view.

### Training Load

Weekly running-volume bars with rolling trend line and volume-spike warning
weeks, a weekly load line, and Fitness/Fatigue/Form tiles. Calls
`get-training-load-data` with the `days` window (default 84, max 365) and the
`runOnly` scope the view tool was called with (default false); the card's
scope pills (below) switch it from there. `runOnly` has
to travel: the data tool defaults to whole-body, so dropping it would draw a
whole-body chart under a run-only request. An optional `newest` (#80) travels
the same way, so the data tool reads the same past window; without it the
window ends today. `buildDataArgs` (`normalize.ts`) builds the arguments,
unit-tested. Volume and spike warnings are always run-based; load and
CTL/ATL/TSB follow `runOnly`.

- Server-side aggregation is pure and unit-tested in
  `apps/server/src/trainingLoad.ts` (`buildTrainingLoadData`): Monday-start
  weekly buckets over a whole-week window (`days` rounded up to whole weeks,
  to the week that holds `endDate`; `startDate`/`endDate` in the payload), gap
  weeks zero-filled so the timeline stays continuous and runs on to the
  window's last week (a layoff that is still going on shows as empty weeks), a
  centered rolling-average trend over complete weeks, per-week warning flags
  with reasons. The weeks the warnings read (`selectRunWeeks`, with the 4
  weeks before the window as a baseline only) and the rule
  (`computeWeekWarnings`: a week over 1.5 times the average of the 4 complete
  weeks before it, #60) are shared with the `get-training-load` text tool, so
  chart and prose cannot drift (#43). The feed also carries each week's
  `hrZoneS`/`intensity` and `longRun`, and the totals' `hrZoneS`/`intensity`
  and `hrZoneRunsLeftOut`, from the same `aggregateWeeks` buckets (#395): the
  app shows the payload's split as it is (the server computed it with
  `intensitySplit`) and never re-derives it. The tooltip shows the reason as the
  server wrote it. A week with an activity that has no training load has a
  reason too, but no `warning` flag, so its bar is not coloured as a spike
  (#580), and `missingLoad` puts the full warnings in the model context; the narration and model context call the weeks volume
  spikes, not injury risk.
- The current week carries `inProgress: true` and `trendKm: null`: it draws
  as a light dashed bar with a "This week so far" legend key, the trend line
  ends at the last complete week, and the tooltip, narration and model
  context all say the week is in progress. For a past window
  (`endsToday: false`) the last week is partial only when `newest` is not a
  Sunday, and the legend key ("Partial week"), tooltip, narration and model
  context say "partial" instead of "in progress". All four read one rule,
  `isPastWindow` (`packages/data`, shared with fitness-trend); the tooltip's word comes from
  `partialWeekWord`, which calls it. The subtitle spells out a past window's
  last day with its year ("12 weeks · 19 Jan – 12 Apr 2026"), so an old
  block does not read as this year's.
- `ComposedChart`: weekly distance bars (warning weeks recoloured in the
  danger hue) plus trend `Line` on the `distance` axis, and weekly `load` as a
  linear `Line` on its own right-hand `load` axis (load runs to the hundreds
  against tens of km, so one shared axis would flatten both). The shared scrub
  tooltip lists distance, trend, load and its per-type breakdown (largest
  first), runs, time, elevation, warnings. Footer `Legend` toggles trend line,
  load line (the right axis hides with it) and warning highlighting; mobile
  drops the axis titles.
- On mobile there is no tooltip: a press on a week's column opens it in a panel
  under the chart (`WeekPanel`, #623), which stays. It shows the tooltip's own rows
  (`WeekDetails`) and the week's runs (`runList` in the feed, the rows `runs` and
  `distanceKm` count). The newest week is open at first, and the arrows step
  through the weeks. The narration and the model context name the week.
- The week in progress holds only the days so far, so `buildLoadRows` keeps its
  load off the solid line (the way `trendKm` is null for it) and the chart
  draws it as a hollow point of its own beside the dashed partial bar. On the
  line it would read as a plunge in load. The tooltip still reads its `load`,
  and the narration ranges the load line over complete weeks.
- A right-hand axis lists ticks from the axis line outward, so the "Load"
  title needs a gutter past the widest tick (sized from the axis font for four
  digits, so a 1,000+ load clears it). The `LoadChart` stories assert that no
  axis title's box meets a tick label's, including a four-digit story.
- The `SummaryBar` reads Runs, Distance, Load, Easy/Mod/Hard (the window's
  run HR split, "74/14/12%"), Fitness, Fatigue, Form; the split tile is a dash
  when no run has HR zone times, and the three fitness tiles are dashes when
  `current` is null. Each week's tooltip adds its split and long run
  ("21.1 km long run (39% of week)"); a week with no run HR data has no split
  row, never 0%. The narration and model context give the window's split
  (`describeWindowIntensity`, with the runs left out, in the text tool's
  words) and its longest run (`longestRun`). A scope note under it
  (`buildScopeNote`: "Whole-body load (Run, Ride) · from intervals.icu as of 5
  Oct" or "Run-only load · computed locally as of 5 Oct") says what the load
  and the tiles add up. The narration and model context carry the total load,
  the scope and CTL/ATL/TSB with its source. Form is signed by
  `formatSignedTsb` and the source by `fitnessSourceLabel`, both in
  `packages/data` and shared with fitness-trend.
- The `view-training-load` text prints the same numbers: a `Scope:` line and a
  `Current (as of DATE): CTL x / ATL y / TSB +z` line (`End of window`, after
  a `Past window:` line, for a past window), with its `Load:` total equal to
  the payload's `totals.load`.
- A "Whole body" / "Runs only" `PillGroup` under the header (`App.tsx`) switches
  scope, as in fitness-trend. The pills start on the mount payload's `runOnly`;
  the other scope is fetched on demand through the shared keyed
  `useServerToolFetcher` with the mount's `buildDataArgs` arguments (`newest`
  included) and `runOnly` flipped, and cached, so flipping back never
  re-fetches. Everything
  derived from data (subtitle, tiles, scope note, chart, legend, narration,
  model context) reads the one payload on screen. While the other scope loads,
  a skeleton with its progress line stands in for the tiles and chart; if it
  fails, `ErrorState` shows the error and a retry. Neither ever shows the first
  scope's numbers under the second's pill.
- `set-scope` (`scope`, `show`, `hide`) lets the model switch the pills and the
  legend toggles for `trend`, `load` and `warnings`, setting the same state the
  pills do (no second fetch path). `resolveSetScope` (`src/setScope.ts`,
  unit-tested, on the toggle rules both scope cards share in
  `packages/ui/src/setScope.ts`) refuses a series named in both lists and `warnings` when the
  landing scope flags no week (a scope still loading is given the benefit of
  the doubt). The reply claims "Showing" only for a chart that is drawn
  (`landingFor`): a scope still loading is "Switching to ...; it is still
  loading", a failed fetch is an error carrying what the card shows, and a
  loaded scope with no runs has no chart or legend, so a series change is
  refused with nothing changed while a scope on its own is accepted (the tiles
  still change) and the reply says only the tiles show. The context summary
  lists hidden series by the values the schema accepts.

### Compare Activities

Overlays two activities' streams so the user can see WHERE the difference
happened (the text `compare-activities` tool reports aggregates only). Takes
`activityId1` + `activityId2`; calls `get-activity-streams-raw` once per
activity (TTL-cached server-side) and `get-compare-activities-data` for the
delta summary bar. That tool reuses the text tool's aggregate logic, extracted
as pure `buildComparison` in `apps/server/src/tools/compareActivities.ts`.
Every read uses the `?intervals=true` activity URL, so opening the app reads
each activity and its streams once (#71).

- Alignment is pure and unit-tested in `src/align.ts`: both activities
  resample onto one uniform grid over the shared distance or time axis
  (`alignSeries`, linear interpolation, light post-smoothing), so the tooltip
  shows a per-point activity2−activity1 delta and a shorter line simply ends.
  Pace renders as pace (reversed axis) only when both activities share a pace
  sport (`speedSport`); mixed pairs fall back to km/h.
- One metric at a time (intersection of what both recorded), distance/time
  axis toggle, legend toggles per activity line (blue/orange).
- Delta summary header degrades away if that fetch fails while the overlay
  still renders. The overlay does not wait for it either: a bar skeleton
  holds the delta bar's place while it loads (#315).
- A pair with no run pace gets a Speed (km/h) or `/100m` Pace tile per side,
  and the payload's `weather_note` shows under the delta bar and in the model
  context, as in the text tool.
- A stream-less side (`noStreams: true`, #65) is data, not an error: it keeps
  the delta tiles and shows the overlay EmptyState, with no retry.
- `set-metric` (`metric`, `axis`) lets the model choose the overlay. A metric
  or axis the pair did not both record is refused with the available ones listed
  (`resolveSetMetric`, `src/setMetric.ts`, unit-tested). The list names the value
  the strict enum accepts, with the displayed label beside it only where it
  differs (`pace (shown as speed)` for a mixed-sport pair, `heartrate (shown as
  heart rate)`), so a model following the list never sends a value the schema
  rejects. Either part being unavailable refuses the whole call, and a
  stream-less side gets a plain "nothing to choose" answer rather than an empty
  list. The success reply and the context summary's `Overlay:` line use the
  displayed label, as the pills do.

### Activity Zones

One activity's time-in-zone distribution (ljcl/strava-mcp#34). Calls
`get-activity-zones-data` on mount.

- The server maps the activity's own `icu_hr_zones`/`icu_hr_zone_times` and
  `pace_zones`/`threshold_pace`/`pace_zone_times`/`gap_zone_times` fields
  (same `GET /activity/{id}` fetch behind the `get-activity-zones` text tool)
  to chart-ready sets in `apps/server/src/activityZones.ts`
  (`mapIntervalsZones`): per-bucket seconds and percentages, a pace set's open
  top zone (999%) as a `null` upper bound, sets without buckets or zero
  time dropped. Power zones are dropped for now (see docs/api-notes.md).
- A pace set's bucket bounds are speeds in m/s; the app prints them as pace
  ranges with `paceZoneRangeText` and `speedDisplay(data.type)`, the same
  helpers the text tool uses, so the two carry the same ranges. The set's
  `basis` says whether its seconds are GAP (the activity's
  `use_gap_zone_times`) or plain pace: the subtitle ("Pace zones (GAP)"), the
  footnote, the chart narration and the context summary all say so.
- One `BarChart` per zone set (HR in `--chart-heartrate`, pace in
  `--chart-pace`, power in `--chart-power`, opacity ramp Z1→Zn), pct labels on
  top, shared tooltip; a `PillGroup` ("Heart rate" / "Pace") switches sets when
  more than one exists; estimated (non-sensor) power sets carry a footnote. A
  run without heart rate opens on the Pace chart, not the `EmptyState`.
- Pure logic in `src/normalize.ts` (`buildZoneRows`, `buildSummaryStats`).
  The easy/moderate/hard split (zones 1-2 easy / 3 moderate / 4+ hard) is
  `intensitySplit` in `packages/data`, shared with `get-training-load`, and
  reads pace zones by the same rule.
- The subtitle date is `start_date_local`, a local date-time with no offset.
  `formatShortDate` reads its leading `YYYY-MM-DD` as written, so the day
  does not move with the viewer's time zone.
- With no zone set to chart, `EmptyState` shows `buildEmptyMessage`: the
  payload's `hrZoneWarning` when the server dropped heart rate zones for a
  known reason (the same line the text tools print), else a neutral line
  that names no cause. When sets remain (a run with pace zones, #396), the
  warning is a footer line under the chart instead, so a pace-only card never
  reads as a run without heart rate. The context summary closes with it in
  both cases.
- `set-zone-type` (`type`: `heartrate` or `pace`; power is left out while the
  server drops it) lets the model switch the set pills (#397), setting the same
  state they do. `resolveSetZoneType` (`src/setZoneType.ts`, unit-tested)
  refuses a set the activity lacks with nothing changed, naming the values it
  can send, and a heart rate request on a card whose heart rate zones were
  dropped carries `hrZoneWarning`. The reply names the set as the subtitle
  does ("Showing Pace zones (GAP)."). The context summary's `On screen:` line
  names the set on screen, the pills' choice included.

### Fitness Trend

Performance-management chart: fitness, fatigue, form, and where the next few
weeks take them. Calls `get-fitness-trend-data` on mount with `days`, optional
`newest`, `projectDays`, optional `calendarPlan`, `plannedLoads` and
`targetDate`/`targetTsb`, built by `buildBaseArgs` (`normalize.ts`,
unit-tested). With `plannedLoads` and no `projectDays` it leaves `projectDays` out, so the
server runs to their latest date; the other scope's fetch spreads
the same arguments. A past window (`newest` before today, `endsToday: false`)
has no projection and no taper, so the chart has no forward half, no plan
legend key and no handover line, and the card shows the past-window note from
`warnings`. Its subtitle spells out the last day's year, and the narration
dates the 7-day change ("over the 7 days to 12 Apr 2026"), as the text tool
does; both read `isPastWindow` (`packages/data`). With no data yet, either
card's subtitle is `lookbackLabel` (`packages/data`): "Last 90 days", or
"90 days to 12 Apr 2026" when the arguments carry `newest`.

- **No new math.** `fitnessTrend.ts` computes series, bands, taper;
  `fitnessTrendApp.ts` (`mapFitnessTrendApp`) only renames to camelCase for the
  wire. The `view-` tool's text prints the same headline numbers and weekly
  loads so chart and prose cannot drift.
- Warning bands are **dated server-side** (`trendBands`), and `computeFlags`
  filters to bands running to the window's last day. The app could not derive them itself
  without copying `DEEP_FATIGUE_TSB` and friends across the boundary, and a
  chart shading a different "deep fatigue" than the prose describes is the
  drift the split prevents. An old resolved block still shades; only a current
  one flags. Fresh bands have hysteresis and merge server-side, so TSB moving
  around +15 shades one band, not stripes.
- The "Fresh on" tile and the context summary read `tsbPositiveDate` against
  the payload's `endDate` (the window's last day; only a window that ends
  today has a `tsbPositiveDate`): equal means form is already positive today,
  so the tile says "Today" rather than a date. The server sets the date; the
  app only compares.
- The narration's 7-day fitness change is the payload's `ctl7dDelta`
  (`ctlDelta`, by date), the text tool's `ctl_7d_delta`. The app must not
  count rows back in `series`: a whole-body series skips days with no
  wellness, so 7 rows can be 9 calendar days.
- `ComposedChart`: fitness `Area` left axis, fatigue line beside it, form
  thinner line on its own right axis with dashed zero line. The forward half
  draws as separate `plan*` series with `strokeDasharray`; handover day carries
  **both** keys, else the dashed line starts a day adrift of the solid one
  (`buildChartRows`).
- Forward half = solved taper when the caller named a target date, else
  intervals.icu's calendar plan projection when `calendarPlan` is set (the
  payload's `projectionSource`), else `plannedLoads`, else rest projection; legend, tooltip and
  handover label say which (`projectionLabel`), because a prescribed number
  reading as recorded is the worst outcome. When a calendar projection runs
  past the last planned day (`calendarPlanEnd`), the later days are rest:
  `restAfterDate` gives the second dashed line ("rest"), each tooltip day its
  own name (`projectionDayLabel`), a later planned day ends the rest
  (`restUntilDate`), and the narration and context summary the
  form on that day. The tile then says "Fresh if resting"
  (`restPositiveDate`). With `plannedLoads` after the plan (#618) the second line
  says "planned loads" (`loadsAfterDate`), each day's name comes from its
  `loadSource`, and a fresh date in that part reads "Fresh on (est.)". `TaperPlanList.tsx` prints weeks under the
  chart, hides with the plan toggle.
- On mobile there is no tooltip: the row under the chart (`AskDay`) shows the
  chosen day with the tooltip's own rows (`DayDetails`), and the last recorded day
  at first. A projected day keeps its name there ("Planned", "Rest projection").
- One legend toggle **per band kind present** (`countBandKinds`): a window
  routinely carries fatigue and ramp bands at once and reads as one smear
  otherwise.
- Story fixture is **generated** by running real `buildFitnessTrend` over a
  scripted 12-week block — CTL/ATL are recurrences, so a handwritten series
  charts a shape the server can never produce.
- A "Whole body" / "Runs only" `PillGroup` (`App.tsx`) switches the `runOnly`
  scope. The scope not shown at mount is fetched on demand through the shared
  keyed `useServerToolFetcher` store and cached, so flipping back never
  re-fetches; `fitnessSourceLabel` (`packages/data`, shared with
  training-load) notes when a scope's numbers are computed locally rather than
  read from intervals.icu. While that fetch runs, the skeleton
  shows its progress line. If it fails, `ErrorState` shows the error and a
  retry that calls the tool again.
- `set-scope` (`scope`, `show`, `hide`) lets the model switch the scope pills
  and the legend toggles for `fitness`, `fatigue`, `form` and `plan`. It sets
  the same state the pills do, so the other scope arrives through the keyed
  fetcher above and there is no second fetch path. `resolveSetScope`
  (`src/setScope.ts`, unit-tested) refuses a series named in both lists and a
  `plan` the landing scope has no rows for (a scope still loading is given the
  benefit of the doubt), naming series by the value the schema accepts. The
  reply and the context summary list what is hidden the same way, noting what
  the legend calls the plan ("taper plan", "calendar plan projection", "calendar plan, then rest", "calendar plan with a rest gap", "calendar plan, then planned loads", "planned loads projection" or "rest projection"). The reply
  claims "Showing" only for a chart that is drawn (`landingFor` reads the
  landing scope's render state): a scope still loading is "Switching to ...;
  it is still loading", a failed fetch is an error carrying what the card
  shows, and a loaded scope with no recorded load is refused with nothing
  changed, because the legend would still render over an EmptyState. The state
  change is kept while a scope loads or fails. Band-kind toggles are not
  exposed.

### Wellness Trend

HRV, resting heart rate and sleep for a date range. Calls
`get-wellness-trend-data` on mount with `oldest`/`newest` (`windowToolArgs`,
so `endDate`/`asOf` reach `newest`); both are optional and the range
defaults to the last 30 days, so there is no `missingArgsMessage`.

- **No new math.** The feed runs `loadWellness` (`tools/getWellness.ts`), the
  read get-wellness answers from, and `buildWellnessTrendData`
  (`wellnessTrendApp.ts`) only renames and lays the rows out. Past 90 days it
  charts get-wellness's weekly means (Monday start), the same threshold
  (`DAILY_MAX_DAYS`), so the chart and the text show the same numbers for the
  same range; `server.appHandlers.test.ts` checks both granularities.
- **Gaps, not zeros.** The feed puts a point on every calendar day (or
  week) of the range, all null where nothing was recorded, and the lines run
  with `connectNulls` off. Small dots keep a day between two gaps visible.
- **Three units, three panels.** ms, bpm and hours never share a y axis:
  each series is its own `LineChart`, stacked, with one `syncId` so the
  cursor and tooltips move together, and date ticks on the bottom panel only.
  On mobile there is no tooltip: the row under the panels (`AskDay`) shows all
  the series on the chosen day, and a gap says "No record".
  A series with no value in the range has no panel; with none the card shows
  `EmptyState`.
- HRV is one measure per chart: rMSSD, or SDNN when more days carry it. The
  panel label names it, since the two are not comparable.
- **Usual range.** On a daily chart each panel shades get-wellness's usual
  range (`baseline`, from `wellnessBaseline.ts`), and its caption, narration
  and context summary use `usualRangeText` (`packages/data`), the wording of
  the text tool. With too few days there is no band and the caption says why.
- Each panel has its own `title`/`desc` (`a11y.ts`: days recorded, gaps,
  range, first and latest, and the band).
