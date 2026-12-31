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
  the loaded app, so the card chrome is stable from first paint. An error state
  is a card too: `AppRoot`'s `title`, and an app's own `ErrorState title`, give
  it the header that the loaded card has.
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

Activity Chart is another exception: its stacked plots set
`accessibilityLayer={false}` and share one `role="slider"` cursor
(`StreamPanels.tsx`), so all the panels are one tab stop, also on a phone.
Activity Zones has rows and no chart.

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
| 8 | Legend | `Legend` | Only the marks that no panel heading names. Keys first, then "Show" and the toggles; `Legend` writes the word |
| 9 | Notices | `Note` | What changes how the card reads today: missing data, a plan that ends |
| 10 | Details | `SectionHeading`, `RowGrid` | Rows and lists |
| 11 | Source | `SourceNote` | Where the numbers are from. What is true of them on every call is folded away |
| 12 | Actions | `PillButton` | Two at most |

Rules, most of them checked after every story of a `CardStack` by
`checkCohesion` (`packages/design-system/src/cohesion-checks.ts`):

- **One root, one edge.** An app's root element is `CardStack` with a
  `CardHeader`, and the check fails a card with none. A story of one part of a
  card says so with `parameters.cardPart`. `AppShell` alone
  insets the content, and the stack alone sets the space between parts, so a
  part has no outer margin and no side padding.
- **Text** is 16 px for a title or a stat, 14 px for a sentence or a row, 12 px
  for a label or a caption, and 11 px only inside a plot. 20 px is for the one
  `lead` stat. Sentence case everywhere, no capitals. Body text is primary or
  secondary; tertiary is for axis labels.
- **Formats**: "10 Jul" (with all four digits of the year when it is needed), "9.98 km",
  "5:16 /km", "142 bpm". No ISO date, no `5'16"`, a space before the unit.
  `formatShortDate`, `formatKm` and `speedDisplay` in `packages/data` write them.
- **An inline phone card is 720 px high or less**, because the host clips a tall
  card. A story that must be taller gives the reason in `parameters.tallCard`.
  The takeaway and the stats end in the first 260 px.
- **Width decides the layout**, not `displayMode`: Claude's side panel reports
  `fullscreen` at about 320 px. Use a container query or a wrap.
- **The card has no number of its own.** A takeaway, a verdict and a difference
  come from the server, where the text tool reads them too.

### Card fields in the app feeds

The server writes the sentences of a card; an app only lays them out. All fields are additive: an app shows nothing for one that is absent, because a cached app can meet an older or newer server.

| Field | Feeds | Meaning |
| --- | --- | --- |
| `takeaway` `{ text, level }` | training load, fitness, wellness (daily) | The card's answer in one sentence: a fact, never a verdict or advice. Absent with no data. `level` is `care` only for a volume spike of the last or previous week, deep fatigue or a steep ramp; else `info`. |
| `notices` `{ text, level }[]` | training load, fitness | What changes how the card reads for this call. `level` is `care` only when data is missing, so that a number is wrong or old (a load left out, days not synced); a plan that ends or an ignored option is `info`. Often empty. |
| `about` | training load, fitness | What is true on every call of this scope. For the "About these numbers" disclosure. |
| `summary` | activity chart, route map (whole activity only) | The record's own date and numbers. `null` is "not recorded", never 0. |
| `weeklyAverage` | training load | `{ weeks, distanceKm, runs, load }` over complete weeks; `null` with none. `distanceKm` and `runs` are the text tool's: they start at the first week with a run and count `weeks` (0 with no run). `load` is over every complete week in `weeks[]`, so that it is the average of the load bars. |
| `formUnit`, `formPercent` | fitness | `percent` for an athlete whose intervals.icu shows form that way. Each day then carries `formPercent`, on the scale of the bands. Plot it instead of `tsb`, so that line and bands share one axis. |

`warnings` stays in the fitness feed for the model context and for an app from before `notices`; do not draw it next to `notices`. The route feed's `elevationGain` is `null` when the climb is unknown.

**Wording.** A card names no tool and no argument and writes a date as "2 Mar". A text tool does both, so one fact can have two wordings. They sit side by side in a `CardNote` (`apps/server/src/cardText.ts`): `text` for the tool, `card` for the card, `standing: true` for `about`. Use `sameNote` when one sentence serves both; it only rewrites the dates. A takeaway stays near 120 characters and says "is" only for today's numbers: a past window, or a last day before today, is dated.

`view-wellness` and `view-run-heatmap` publish an `outputSchema`, so a card field goes only into their `get-*-data` feed, never into `structuredContent`.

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
gives its toggles tappable vertical padding.

On a phone, every control answers a tap over 44 px of height, and nothing ends
outside the card (#621):

- `AppShell` puts `data-app-mode` on the card, and the shared controls key
  their touch styles on it. A pill is 32 px high with a 44 px tap area from a
  pseudo-element, a legend toggle is 44 px high. A new icon button needs the
  same treatment.
- A `PillGroup` wraps to more rows. Do not put one in a strip that scrolls
  sideways.
- A last tick on a distance or date axis needs room at the right:
  `CHART_MARGIN` has it.
- `packages/design-system/src/mobile-checks.ts` checks all this after every
  story in the `claudeIosCard` viewport: axis labels that are cut or run into
  each other, controls off the card, and tap height. It asks the browser what is under each point, so an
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

- The app passes `fill` to `AppShell`. The route map does too; what does not fit
  under its map scrolls.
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

1. The host draws no border: `prefersBorder: false` in the
   [resource metadata](#resource-metadata).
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

### Resource metadata

`appResourceMeta` in `server.ts` writes `_meta.ui` on **both** the descriptor and the content of every app resource:

```jsonc
{ "ui": {
  "prefersBorder": false,
  "availableDisplayModes": ["inline", "fullscreen"],
  "csp": { "resourceDomains": ["https://assets.claude.ai"] }
} }
```

`https://assets.claude.ai` is where Claude serves its own typeface; without it the host's `@font-face` is blocked and the card falls back to the system font ([Claude docs](https://claude.com/docs/connectors/building/mcp-apps/transparent-theming)). A resource domain can also serve scripts and styles, so add no other origin without need. `route-map` adds `https://tiles.openfreemap.org` to `resourceDomains` and `connectDomains`.

ext-apps 2.2.0 moved `availableDisplayModes` from the app's capabilities to this metadata, and asks an app to keep sending both; `hostRoot.ts` in `packages/ui` sends the other one.

## Recharts specifics

- **Shared props.** Spread `CHART_MARGIN`, `xAxisProps(mode)`, `yAxisProps` and
  `gridProps`, and pass `lineCursor` or `barCursor` to a tooltip: Recharts'
  own cursor is `#ccc`, also in dark mode. The X axis has a height of its own
  (24 px) and its labels are inside it, so `margin.bottom` is 4 and holds the
  descenders. It was 24 on top of the axis for a long time, which left an empty
  band under every chart.
- **Every Y axis is `Y_AXIS_WIDTH` wide**, so the plots of stacked panels line up.
  Its unit is in the panel's heading, not turned beside the axis.
- **A mark on the first day** needs `ifOverflow="visible"` on its
  `ReferenceArea` or `ReferenceLine`. At some widths a rounding error puts the
  first point just before the plot, and the default drops a mark that is outside
  it. A line with an end beyond the data, such as a fit, needs `"extendDomain"`.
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
  stay, also on a host that takes no messages. Wellness shows them on every
  width. The training load card uses the row in its week panel, on every width
  too: a press chooses a week (`pressedWeek`), a shaded column marks it, and a
  press on a run there asks Claude to open the chart of that run.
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

`view-activity-chart` shows one activity: which one it was, how it went, and
its recorded streams. A run also has a Splits view (#622) and an interval
session a Reps view (#624).

- **Header, the same in every view and with no streams.** The type and date and
  the stats come from the feed's optional `summary` (`summary.ts`). A number
  that is missing has no stat, and an older feed with no `summary` shows the
  type alone. The takeaway is the server's `splits.verdict`, or in the Reps view
  its fade sentence. Until the reps are there, or with no fade, that view has
  none.
- **One unit per plot.** `StreamPanels.tsx` draws one Recharts chart per metric
  on one numeric X axis (time, or distance for a swim). `metrics.ts` is the one
  list of metrics: order, name, unit, colour and minimum span. `axis.ts` sets
  the domains and ticks: two labels at least, and no more than the measured
  height of the plot has room for. A pace far outside the usual range is cut
  off, so one stop does not squash the run.
- **Panels.** The preset pills choose a set; "Choose metrics" opens or closes
  one panel, or opens them all. Each toggle is drawn only while the list is open.
- **Cursor.** One `role="slider"` layer over all panels takes the mouse, a touch
  and the arrow keys. It replaces the Recharts tooltip and `accessibilityLayer`,
  so there is one tab stop and it works on a phone. The row above the chart
  gives distance and time, and each heading gives its value (`readout.ts`). The
  row keeps its height, so a touch does not move the chart. A tap or a sideways
  drag chooses a point, and it stays. A second tap there, a tap outside the view,
  Escape or a new zoom takes it away. The first plot holds the narration (`a11y.ts`).
- **Zoom.** `ActivityChart` holds one `zoom` (an index range, and the split it
  came from). The strip's handles, a press on a split and `set-brush-window` all
  write it; the full range is `null`. It survives preset, metric, Smooth and
  fullscreen changes. The panels read a deferred copy, so the handles stay
  smooth. With a split, the headings show the server's own numbers for it.
- **Strip** (`ZoomBrush.tsx`). Its chart holds only a Brush, so its plot has no
  height and Recharts would clip an area with `allowDataOverflow` to nothing:
  limit the values instead. Pass it the data as recorded and not the smoothed
  copy: with new data Recharts moves the handles to the two ends. The strip runs
  on samples, so a pause has no width in it.
- **Laps.** `lapLabels.ts` places the names in a band above the top panel with
  the measured plot width. Reps go first; a rest is named only inside its own
  band. Rests are shaded, or every second lap when there are none. A swim's
  rests cover no distance and have no band.
- **Gaps.** A `null` is a break in the line and a 0 is a reading. See `gappyRun`.
  A pause of the watch is a step in `time` with no samples, so `breakAtPauses`
  breaks the lines there too.
- **No streams.** `noStreams: true` shows the header and the EmptyState, with no
  retry, because a retry cannot succeed (#65). `set-brush-window` then answers
  an error, reset included.
- **`set-brush-window`** (`resolveZoomRequest`): a time window works on a swim
  too, through its `time` values. Km and seconds in one call are refused. The
  reply uses the unit that was asked.
- **Splits.** One row per km with a mark for the grade-adjusted pace. The rows
  of the fastest and the slowest km say so. A press
  zooms the streams to that km and names it. More than 12 km (10 on a phone,
  `MAX_INLINE_SPLITS`) opens in the server's 5 km groups, because Claude clips a
  tall card. A column with no data is left out, never 0.
- **Reps.** `get-activity-reps-data` is called twice, keyed `reps` and
  `similar`, when the view first opens. The bars do not wait for the search. No
  recovery is drawn: a jog recovery is not in the result.
- **Views.** The View pills, the `view` input or `show-chart-view` choose one. A
  view the activity does not have opens on the streams. The model context
  describes the view on screen.
- **Fullscreen on its side.** The Streams view hides the takeaway, the stats and
  "Choose metrics", and puts each panel's name on a low line above its plot.

### Cadence Trends

Three views under the header: Over time (`trend`), By pace (`pace`) and
Compare (`compare`). All that is below the pills belongs to the view. A window
with no cadence shows the header and the reason only.
Calls `get-cadence-trend-data` on mount with `days` (the payload echoes
`days`; the subtitle and context summary say "last 6 weeks" for a whole
number of weeks, else "last 30 days", as the server's view text does) and
`get-activity-streams-raw` for each compared run through the shared
`useServerToolFetcher` (one keyed fetch per run, each with its own loading,
error and retry). Runs under 1 km are not in the feed; `leftOutText` names
what is left out.

**Over time.** Cadence only: one dot for each run and the 14-day average. The
stats (`buildStats`) are the later half of the window against the half before,
the average, and the slope. They have no status colour: cadence changes with
pace, so a higher number is not better by itself. The time axis is `dateTs` (UTC
day), so gaps in running show as gaps. `trendTimeAxis` gives it whole-day ticks
(`ceil(span / 4)` days apart): left to Recharts it ticks every run's x and
repeats a day's label (#145). The average is `timeRollingAverage`, a trailing
14-day window by UTC day (`TREND_WINDOW_DAYS`), and it breaks across a gap of
more than 14 days (#148). Rows stay one per run, so the break comes from two
Lines (`trendEven`/`trendOdd`) that take alternate stretches, each null on the
other's, with `connectNulls` off. Runs on one day share an x, and Recharts'
`ComposedChart` has only an axis tooltip, which picks one row for all of them;
the tooltip therefore lists every run that day (`runsByDay`).

**By pace.** The slope sentence (`cadenceSlopeText`), the scatter with its line
(`cadencePaceRegression`), then a row for each pace zone that holds runs
(`paceZoneRows`, slowest first). The note under the rows names the empty zones
and the runs left out. Filled dots are the later half of the window, rings the
half before. The zones are the feed's `paceZones` (the athlete's Run pace zones),
else the fixed `PACE_ZONES` for an older feed or an athlete with no threshold
pace; `zoneSourceText` says which. The functions and wording come from
`@intervals-mcp/data`, where view-cadence-trends' text reads them too.
`paceAxis` puts the ticks on whole steps, from 15 s to 5 min.

**Compare.** `RunSelectList.tsx` is the one place to choose runs (up to 4): a
vertical Base UI `ToggleGroup` with one Tab stop and `aria-pressed` per run,
newest first, folded to 3 rows on a phone and 5 on desktop, with the chosen runs
always in it. The other rows are disabled at the limit. The dots in the other views only show
values. When the athlete opens the view with no run chosen, `openView` chooses
the newest one; `set-view` never does, because its reply says what is selected.
Colours follow the order of selection (`assignOverlayColors`); runs that share a
name are labelled with their date (`overlayRunLabel`). A run that loaded with
`noStreams: true` (#65) is named in a note with no retry; when no chosen run has
streams, the view shows an EmptyState. The loading state shows the progress line
of the first run that is still loading.

`set-view` (`view`, `runIds` up to 4, `xAxis`) lets the model drive the view.
The older names `scatter`, `zones` and `overlay` still work (`VIEW_ALIASES`).
`runIds` replaces the selection, in the order given. The view's text lists each
run with its id (`cadenceTrendLines`), and the description also points the model
at `list-activities`. `resolveSetView` (`src/setView.ts`) matches an id with or
without the `i` prefix (not `"latest"`), and a refusal names ids the chart lacks
apart from runs with no cadence, each once; a `runIds` or `xAxis` without a
`view` moves to Compare, while an empty `runIds` only clears the selection. A
chart with no runs refuses every view. The x-axis and the legend's hidden runs
are `App` state. Like `set-scope`, the reply claims "Showing" only for what is
drawn: `overlayRunStatus` (`src/normalize.ts`) puts each chosen run in one of
drawn, hidden, loading, noStreams or failed, and the reply and the context
summary name the rest by state. The reply goes out before a new run's fetch
starts, so it says such a run is still loading. `runIds` shows any run in it that
the legend had hidden; leaving Compare shows every run again.

### Route Map

The most complex app: a MapLibre basemap, with an SVG grid when the style does
not load (no Recharts). Calls `get-route-map-data` (app-only) with `id`. One
HTML serves four views, each a `CardStack`:

| View | Component | Data |
| --- | --- | --- |
| Activity | `ActivityMap.tsx` | `get-route-map-data` with `id` |
| Stored route | `RouteView.tsx`, `StoredRouteMap.tsx` | the same, with `route_id` |
| Suggestions | `SuggestionMap.tsx` | `get-route-suggestions-data` |
| Run heatmap | `RunHeatmap.tsx` | `get-run-heatmap-data` |

**Shared parts of the first three**

- `RouteMap.tsx` only chooses between an activity and a stored route.
  `MapPanel.tsx` is the map, the readout and the elevation strip;
  `useRouteDrawing.ts` makes what both maps draw; `MapKey.tsx` is the legend;
  `CardTop.tsx` is the stats and the pills.
- One chosen point for all of them (`useScrub.ts`). A mouse shows a point while
  it is there; a tap or a key keeps it until a second tap or Escape.
  `reading.ts` writes the values, and `Readout.tsx` keeps its place when no
  point is chosen.
- The elevation strip is a slider: arrows, Page Up/Down, Home and End. Its
  height is at least 30 m, so that 8 m of climb does not look like a mountain;
  the labels keep the true lowest and highest height.
- "Whole route" shows once the camera has moved away (`useMapCamera.ts`). The
  +/- buttons are on the desktop grid only.
- Fullscreen: the app passes `fill`, and the map takes what the rest leaves.
  Under the map the card scrolls. One finger pans there; inline,
  `cooperativeGestures` stays on, because the card is in a chat that scrolls.
  When the box changes its size, the camera fits again, unless the user moved
  it.
- The map credit folds to its button after load on a phone. It must stay
  reachable: OpenFreeMap needs it.
- A field that an older server does not send is left out (`summary`, the climb).
  An unknown climb is absent, never 0 m.
- `basemapMap.ts` makes the MapLibre map for every view: the style, its load
  timeout and fallback, guarded layer adds, and the style swap on a theme
  change. Tests mock `./BasemapView`, so no file that they reach may import from
  `basemapMap.ts`, not even a type: the type of the overlays is in
  `basemapOverlays.ts` for that reason.

**Suggestions**

- With no `id` the app is `view-route-suggestions` and calls
  `get-route-suggestions-data` with the tool's arguments. Each candidate is a
  route-map payload built by `buildTrackMapData`, as an activity's is. A hill for
  repeats and each via point are waypoints (`buildSuggestionsMapData`).
- All candidates are on one map: the chosen line is thick, the others thin. A
  pill, a tap on a thin line (`tappedLine` in `basemapData.ts`) or
  `select-route` changes the choice. The map is not made again: do not give it a
  `key` per candidate. When the chosen line is not all in view, the camera goes
  back to every candidate (`useMapCamera.ts`).
- The numbers come from `suggest-run-route`'s own `toStructured` run
  (`suggestionStats.ts` only formats them), so the card and the text agree. The
  card has three stats; the rest is under "Why this score".
- An argument that the athlete must change comes back with no candidates and the
  message in `warnings`, with no retry; an upstream fault is an error with a
  retry. Without ORS_API_KEY the warnings carry `NO_ORS_NOTE`.
- The model context names the planned run and the option ("suggested route 2 of
  3").

**Run heatmap**

- The same HTML as `ui://route-map/heatmap.html` with `data-view="heatmap"` on
  `<html>` (`view` in `APP_RESOURCES`), because the app sees a tool's arguments
  and not its name.
- `HeatmapBasemap.tsx` draws the lines as one MapLibre layer, colour and width
  by `heatStep`, with the saved corridors as an outline; `HeatmapGrid.tsx` is the
  offline one. A tap picks the nearest line (`pickLine`). The most-run places are
  buttons that move the map and pick the line, so the numbers are there without
  a pointer. `set-viewport` takes only `reset` here.
- Drawing time, headless desktop Chromium with a GPU, 360 px wide at 3x, median
  of 3, measured before the card redesign:

  | Story | Lines | Points | JSON (gzip) | Full speed | CPU 4x slower | 6x slower |
  | --- | --- | --- | --- | --- | --- | --- |
  | `MobileFullYearBasemap` | 2,478 | 9,912 | 102 KB (25 KB) | 0.3 s | 1.0 s | 1.6 s |
  | `MobilePayloadCapBasemap` | 5,724 | 22,896 | 238 KB (57 KB) | 0.3 s | 1.1 s | 1.7 s |

  The basemap costs that, not the lines. Not measured in the Claude iOS app.

**Stored routes**

- `toolArgs.ts` passes `route_id`, `version`, `compare_to_version`, `waypoints`
  and `waypoints_version`. The payload's `route` field
  (`buildStoredRouteMapData`) has the sections, via points, km marks, warnings
  and an optional compared version, all as indices into `coordinates`.
- The map has a colour per section (`routeLayers.ts`) and the compared version
  dashed under the changed part. `RouteSections.tsx` has a row per section with
  its climb; a row shows its section on the map, and again the whole route. A
  move by hand ends the selection, so the next press shows the section.
- The editor (`useRouteEditor.ts`, `RouteEditPanel.tsx`) is closed until "Edit
  route" is pressed, and exists only when `route.editable` and an app is
  connected. A dragged via point asks first: nothing is sent before "Move here".
  Each gesture also has a labelled control.
- Each edit is one `amend-route` call from the shown version
  (`useRouteAmend.ts`, `routeEdit.ts`). On `applied: true` the app fetches the new
  version, compared with the old one, and the model context gets the new
  version. On `applied: false` the server's warning shows, and on `isError` its
  text.
- amend-route is a write, so the server refuses it from a 2025-revision client,
  which is how claude.ai loads apps. Then the app sends the operation to the chat
  (`sendToChat`). The note says that this map stays on its version and to open
  the route again; it never says that the change is done.

**Geometry and marks**

- Geometry comes from the `latlng` stream: intervals.icu has no encoded-polyline
  endpoint (docs/api-notes.md). Samples whose latlng is `null` are dropped from
  every aligned stream, then all are downsampled together to about 1,000 points:
  position, time and distance take the bucket's last sample, other metrics the
  mean of the non-null ones, so they can have a gap.
- `normalize.ts` projects (longitude scaled by `cos(latitude)`), `metrics.ts`
  colours, `panZoom.ts` and `useGridGestures.ts` move the grid. The grid's
  `touch-action` is `pan-y` at base zoom and `none` once zoomed.
- Marks with a legend toggle: the end of each WORK interval (never
  RECOVERY), numbered km marks (`annotations.ts`, thinned to 15 at most) and
  waypoints. Interval ends are found by time (`indexAtOrAfterTime`), because
  intervals.icu's own indices are for the full stream.
- Waypoints (`km`, `label`, `kind: fuel|climb|water|custom`) are anchored by
  distance in `apps/server/src/mapAnchors.ts`; one out of range goes to
  `waypointWarnings`. `WAYPOINT_COLORS` are fixed hex values in both themes, and
  `MapKey.tsx` has a key for each kind on the map.

**Viewport and narration**

- `set-viewport` and reset move the basemap camera through the `frame` prop
  (`basemapCamera.ts`); a frame sent before the style loads is applied on load,
  or on the grid if the style fails (`gridViewForRange`, #144). The argument
  checks are in `viewportRequest.ts`, for both maps.
- The live region and the model context say which stretch is in view, in one
  wording (`viewport.ts`, #53). The grid announces only button, keyboard and
  model moves; wheel, pinch and drag reach the model context silently.
- `a11yDescription.ts` writes the narration (`useMapNarration.ts` places it):
  SVG `<title>`/`<desc>` on the grid, hidden text and a canvas label on the
  basemap.

**Basemap tile source and CSP.** `route-map` adds `https://tiles.openfreemap.org`
to `connectDomains` and `resourceDomains` of its resource
([Card chrome and theming](#card-chrome-and-theming)).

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
Storybook's `viteFinal`. Bundle: about 2.21 MB raw (608 KB gzip).

**Stories**

Grid stories set `basemapEnabled: false`. Basemap stories spread `stubBasemap`
(`__fixtures__/stubBasemap.ts`), which answers the style and tile requests, so
they make no request to another host. Only `LiveBasemap` reads the real tiles;
its `!test` tag keeps it out of the test runs.

### Training Load

Answers "am I building too fast?" and "how does this week compare with my usual
one?". Calls `get-training-load-data` with the `days` window (default 84, max
365) and the `runOnly` scope of the view tool's call (default false); the scope
pills switch it from there. `runOnly` has to travel: the data tool defaults to
whole-body, so dropping it would draw a whole-body chart under a run-only
request. An optional `newest` (#80) travels the same way; without it the window
ends today. `buildDataArgs` (`normalize.ts`) builds the arguments, unit-tested.
Distance and spike warnings are always run-based; load, its average and
CTL/ATL/TSB follow `runOnly`.

- Server-side aggregation is pure and unit-tested in
  `apps/server/src/trainingLoad.ts` (`buildTrainingLoadData`): Monday-start
  weekly buckets over a whole-week window, gap weeks zero-filled so the timeline
  stays continuous and runs on to the window's last week (a layoff that is still
  going on shows as empty weeks), a centered rolling-average trend over complete
  weeks, and per-week warning flags with reasons. The weeks the warnings read
  (`selectRunWeeks`) and the rule (a week over 1.5 times the average of the 4
  complete weeks before it, #60) are shared with the `get-training-load` text
  tool (#43). The split (`intensity`) and `longRun` come from the same buckets
  (#395); the app never re-derives them.
- **Top of the card.** The takeaway is the server's `trainingTakeaway`: a spike
  of the last week or the one before it, in the care tone, else the last 2
  complete weeks against the 2 before. `buildStats` gives four numbers at most: this week ("Week so far" while
  it is not over, "Final week" for a past window), the server's `weeklyAverage`,
  the longest run and the easy share. One that is not known is left out. The
  subtitle has the window and its totals ("13 weeks to 24 Jun · 49 runs ·
  382.6 km"), with the year for a past window. Fitness, fatigue, form and the
  total load are not on the card, because fitness-trend owns the first three:
  they stay in the narration and the model context.
- **Two panels, one unit each, no right axis** (`LoadChart.tsx`). Top: run
  distance as bars, the 3-week trend as a neutral line, spike weeks in
  `--chart-warning` with a sign above the bar. Bottom: weekly load as bars, one
  stacked `Bar` per key of `loadByType`, the run types first in `--chart-load`
  and every other sport in a lighter tint. The app sums nothing. The heading has
  the average load per week. Distance does not follow the scope pills, so the
  load panel is what shows the switch.
- The partial week (`inProgress: true`, `trendKm: null`) is light and dashed in
  both panels, and the trend line ends at the last complete week. The desktop
  heading and the week panel call it "in progress", or "partial" for a past
  window whose `newest` is not a Sunday. All read one rule, `isPastWindow`
  (`packages/data`, shared with fitness-trend), through `partialWeekWord`.
- **Week panel** (`WeekPanel.tsx`, #623), on every width: the newest week at
  first; a press on a column in either panel or the arrows choose another one,
  and it stays when the scope changes. The chosen column is shaded in both
  panels. Its `ReferenceArea` needs `ifOverflow="visible"`: with the default, a
  rounding error at the plot's edge drops the last column. `AskDay` holds the
  arrows, one line of values and the question about the week. The week's reasons
  are notes. The fold has the runs (a press asks Claude to open one),
  `IntensityBar`, and the longest run, climb, trend and load per sport. It is
  closed on an inline phone card, which has no room for it, and open on desktop
  and in fullscreen. A week with no run HR data says so, never 0%.
- The desktop tooltip has only distance and load, so that it does not hide the
  weeks beside it. A phone has none.
- An activity with no training load is a notice under the chart (`notices`), and
  its week has a reason but no `warning` flag, so its bar is not a spike (#580).
  `missingLoad`, the text tool's wording, goes to the model context, and is the
  notice when an older feed has no `notices` (`cardText` writes its dates as
  "18 Jun"). An older feed has no takeaway, average or `about` either: the
  `OldFeedMobile` story draws one.
- The panel headings name what is drawn. The legend holds the toggles for
  `trend`, `load` and `warnings`: all of them on desktop, and on a phone only a
  hidden one, to bring it back. Hiding the load removes its panel, and the
  distance panel gets the dates.
- The scope pills work as in fitness-trend. They start on the mount payload's
  `runOnly`; the other scope is fetched on demand through the keyed
  `useServerToolFetcher` with the mount's arguments and `runOnly` flipped, and is
  cached. While it loads, a skeleton stands in for the stats and the chart; a
  failure shows `ErrorState` with a retry. Neither ever shows the first scope's
  numbers under the second's pill.
- `set-scope` (`scope`, `show`, `hide`) sets the same state as the pills and the
  legend. `resolveSetScope` (`src/setScope.ts`, on the shared rules in
  `packages/ui/src/setScope.ts`) refuses a series named in both lists and
  `warnings` when the landing scope flags no week (a scope still loading is given
  the benefit of the doubt). The reply claims "Showing" only for a chart that is
  drawn (`landingFor`); a loading or failed scope is reported as such, and a
  scope with no weeks refuses a series change but accepts a scope on its own.
  The context summary lists hidden series by the values the schema accepts, and
  names the chosen week with its runs.
- The `view-training-load` text prints the same numbers: a `Scope:` line and a
  `Current (as of DATE): CTL x / ATL y / TSB +z` line (`End of window`, after a
  `Past window:` line, for a past window), with its `Load:` total equal to the
  payload's `totals.load`.

### Compare Activities

Shows where two activities differ. Takes `activityId1` + `activityId2`; calls
`get-activity-streams-raw` once per activity (TTL-cached server-side) and
`get-compare-activities-data` for the comparison. That tool reuses the text
tool's logic, the pure `buildComparison` in
`apps/server/src/tools/compareActivities.ts`. Every read uses the
`?intervals=true` activity URL, so opening the app reads each activity and its
streams once (#71).

- The takeaway is the feed's optional `takeaway`, else the per-km
  `interpretation` when there is a verdict. With a `takeaway`, the full
  interpretation moves behind "About these numbers".
- Two views. **By km** (`KmRows.tsx`) is first when the feed has per-km rows:
  one bar per km toward the faster run, the signed seconds and the HR
  difference, 12 rows and then "Show all". **Overlay** (`OverlayChart.tsx`) is
  first when `km_comparison` is null; for two runs the card then shows
  `km_comparison_note`. While a run pair's comparison loads, By km holds a
  skeleton and Overlay is one tap away.
- The app derives no difference and no verdict: rows, changes and words come
  from the feed, and a change that the feed does not send is an empty cell. The
  one exception is the overlay tooltip's "difference" row, which subtracts the
  two points under the pointer.
- One table (`CompareTable.tsx`, rows from `compareRows.ts`): metric, run 1,
  run 2, change. The column heads are the colour key, with the number, name and
  date (`runSides.ts`; with the year when a run is not of this year), and over
  the chart they show and hide the lines. Two
  activities with one name show it once, under the title. On a phone the table
  folds after three rows, or two over a fullscreen chart.
- Alignment is pure and unit-tested in `src/align.ts`: both activities
  resample onto one uniform grid over the shared distance or time axis
  (`alignSeries`, linear interpolation, light post-smoothing), so a shorter
  line simply ends. Pace renders as pace (reversed axis) only when both
  activities share a pace sport (`speedSport`); mixed pairs fall back to km/h.
- The pace axis covers the 2nd to 98th percentile of both lines, with whole
  ticks from `speedTicks` (4:30, 4:45, 5:00). Speed ticks keep a decimal.
- One metric at a time (what both recorded), with a distance/time axis toggle.
- Warnings are one `Note` each with the care tone, never red. `weather_note`,
  `elevation_note` and the per-km `basis_note` show below the view.
  `cardText.ts` fits the feed's sentences to the card: "activity 1" is "Run 1"
  as in the table, one elevation fact is said once, and a pair of walks has no
  warning that it is no run, because the title says it.
- The comparison degrades away if that fetch fails, and the overlay still
  renders. Every field added after the first feed is optional; the `OldPayload`
  stories hold that.
- A stream-less side (`noStreams: true`, #65) is data, not an error: the table
  stays and the overlay's `EmptyState` shows, with no retry.
- `set-metric` (`metric`, `axis`) lets the model choose the overlay, and
  switches the card to it. A metric or axis the pair did not both record is
  refused with the available ones listed (`resolveSetMetric`,
  `src/setMetric.ts`, unit-tested). The list names the value the strict enum
  accepts, with the displayed label beside it only where it differs (`pace
  (shown as speed)` for a mixed-sport pair, `heartrate (shown as heart rate)`),
  so a model following the list never sends a value the schema rejects. Either
  part being unavailable refuses the whole call, and a stream-less side gets a
  plain "nothing to choose" answer rather than an empty list.
- The context summary says which view is open and carries the per-km
  interpretation and the weather note.
- The fixtures in `src/__fixtures__/runs.ts` are real `buildComparison` output
  on invented runs. The Storybook Cards page imports some of them.

### Activity Zones

One activity's time in zone (ljcl/strava-mcp#34). Calls
`get-activity-zones-data` on mount. No chart library: the card is the
`IntensityBar`, then a `RowGrid` row per zone.

- The server maps the activity's own `icu_hr_zones`/`icu_hr_zone_times` and
  `pace_zones`/`threshold_pace`/`pace_zone_times`/`gap_zone_times` fields
  (same `GET /activity/{id}` fetch behind the `get-activity-zones` text tool)
  in `apps/server/src/activityZones.ts` (`mapIntervalsZones`): per-bucket
  seconds and percentages, a pace set's open top zone (999%) as a `null` upper
  bound, sets without buckets or zero time dropped. Power zones are dropped for
  now (see docs/api-notes.md); an older feed that has them still draws.
- **Intensity first.** The easy/moderate/hard split (zones 1-2 / 3 / 4+) is
  `intensitySplit` in `packages/data`, shared with `get-training-load`, and
  reads pace zones by the same rule. A row has the color of its part of the
  split (`buildZoneRows`), so the rows explain the bar.
- **Rows** (`ZoneRows.tsx`): range, bar, time and share, with nothing behind a
  tap. A bar is measured against the longest zone. Shares are whole percents,
  as in the intensity bar, so that zone 3 and "Moderate" agree. In a container
  under 480 px the bar goes under its range. The list's accessible name
  (`a11y.ts`) says what it holds and which zone has the most time.
- A pace set's bounds are speeds in m/s; the app prints them with
  `paceZoneRangeText` and `speedDisplay(data.type)`, the helpers of the text
  tool. The set's `basis` says whether its seconds are GAP (the activity's
  `use_gap_zone_times`) or plain pace: the subtitle, the source line, the list's
  name and the context summary all say so.
- The subtitle names the set and its total time ("Run · 10 Jul · 1h 07m in
  heart rate zones"), because the pills are there only when the activity has two
  sets. A run without heart rate opens on its pace zones, not the `EmptyState`.
  Its date is `start_date_local`, a local date-time with no offset, which
  `formatShortDate` reads as written.
- With no zone set, `EmptyState` shows `buildEmptyMessage`: the payload's
  `hrZoneWarning` when the server dropped heart rate zones for a known reason
  (the line the text tools print), else a neutral line that names no cause. When
  sets remain (#396), the warning is a `Note`, so a pace-only card never reads
  as a run without heart rate. The context summary closes with it in both cases.
- `set-zone-type` (`type`: `heartrate` or `pace`; power is left out while the
  server drops it) lets the model switch the set pills (#397), setting the same
  state they do. `resolveSetZoneType` (`src/setZoneType.ts`, unit-tested)
  refuses a set the activity lacks with nothing changed, naming the values it
  can send, and a heart rate request on a card whose heart rate zones were
  dropped carries `hrZoneWarning`. The reply names the set ("Showing Pace zones
  (GAP)."). The context summary's `On screen:` line names the set on screen,
  the pills' choice included.
- In fullscreen the card has no `FillChart`: it fills the window and scrolls.

### Fitness Trend

Performance-management chart: fitness, fatigue, form, and where the next few
weeks take them. Calls `get-fitness-trend-data` on mount with `days`, optional
`newest`, `projectDays`, optional `calendarPlan`, `plannedLoads` and
`targetDate`/`targetTsb`, built by `buildBaseArgs` (`normalize.ts`,
unit-tested). With `plannedLoads` and no `projectDays` it leaves `projectDays` out, so the
server runs to their latest date; the other scope's fetch spreads
the same arguments. A past window (`newest` before today, `endsToday: false`)
has no projection and no taper, so the chart has no forward half and no handover
line, and a notice says so. Its subtitle spells out the last day's year, and the
narration dates the 7-day change ("over the 7 days to 12 Apr 2026"), as the text
tool does; both read `isPastWindow` (`packages/data`). With no data yet, either
card's subtitle is `lookbackLabel` (`packages/data`): "Last 90 days", or
"90 days to 12 Apr 2026" when the arguments carry `newest`.

- **No new math.** `fitnessTrend.ts` computes series, bands, taper;
  `fitnessTrendApp.ts` renames to camelCase for the wire and writes the card's
  sentences (`takeaway`, `notices`, `about`). The `view-` tool's text prints the
  same headline numbers and weekly loads so chart and prose cannot drift.
- **Stats** (`buildStats`): form first, then fitness, fatigue and the 7-day
  fitness change. A missing number is left out. The 7-day change is the
  payload's `ctl7dDelta` (`ctlDelta`, by date), the text tool's `ctl_7d_delta`.
  The app must not count rows back in `series`: a whole-body series skips days
  with no wellness, so 7 rows can be 9 calendar days.
- **Form has the athlete's own unit.** With `formUnit: "percent"` every form
  value is the feed's `formPercent` (`formOf`, `formatForm`), and so are the
  form panel, the stat, the readout and the narration. The taper target stays in
  points, and says "points".
- **Two panels, one date axis** (`TrendChart.tsx`): fitness and fatigue above,
  form below with the zero line "Fitness = fatigue". One tooltip has both
  panels' values. A hidden series leaves its panel, and an empty panel is not
  drawn. The first panel has the narration for the whole chart.
- Warning bands are **dated server-side** (`trendBands`), and `computeFlags`
  filters to bands running to the window's last day. The app could not derive them itself
  without copying `DEEP_FATIGUE_TSB` and friends across the boundary, and a
  chart shading a different "deep fatigue" than the prose describes is the
  drift the split prevents. An old resolved block still shades; only a current
  one flags. Fresh bands have hysteresis and merge server-side, so TSB moving
  around +15 shades one band, not stripes. Steep ramp is in the fitness panel,
  deep fatigue and fresh in the form panel (`isFormBand`); the newest band of
  each kind has its name in the plot, and there is no toggle per kind.
- **The heading of the form panel looks forward** (`formAhead`): the landing form
  of a taper ("+12 on 19 Jul"), else the day form goes above 0
  (`tsbPositiveDate`), with "if resting" (`restPositiveDate`) or "(estimate)"
  when that day is after the calendar plan. It says nothing when that date is the
  payload's `endDate`: form is positive already. It says "Above 0", not "Fresh",
  because the Fresh band starts higher.
- **A day with no wellness record is a row of nulls** (`buildChartRows`), so the
  lines break there. The forward half is separate `plan*` keys with a dashed
  stroke; the handover day carries **both** keys, else the dashed line starts a
  day adrift of the solid one.
- Forward half = solved taper when the caller named a target date, else
  intervals.icu's calendar plan projection when `calendarPlan` is set (the
  payload's `projectionSource`), else `plannedLoads`, else rest projection. The
  legend, or on a phone the first panel's heading (`planLabel`), and each day's
  heading and tooltip (`dayKind`) say which, because a prescribed number reading
  as recorded is the worst outcome. No name is in the plot: the days ahead are too
  narrow for it, so it covered the last recorded weeks. When a calendar
  projection runs past the last planned day (`calendarPlanEnd`), `restAfterDate` gives a second dashed line, a
  later planned day ends the rest (`restUntilDate`), and the narration and
  context summary have the form on that day. With `plannedLoads` after the plan
  (#618) the second line is where those start (`loadsAfterDate`), and each day's
  name comes from its `loadSource`. `TaperPlanList.tsx` lists the weeks under the
  chart, each with its load per day because a plan can start or end with a part
  of a week, and hides with the plan.
- **Legend:** the panel headings name the lines, so the legend has only what is
  hidden (a press brings it back) and, on a desktop card, the plan toggle. A
  phone card has no plan toggle until the plan is hidden, so there the first
  panel's heading names the dashed part.
- On a phone there is no tooltip: the line under the chart (`DayReadout` in
  `AskDay`) shows the chosen day, and the last recorded day at first. On the day
  that the stats are for, it gives only the load.
- **An older feed** has no `takeaway`, `notices` or `about`. The card then shows
  its `warnings` under the chart, with ISO dates rewritten by `cardText`.
- Story fixture is **generated** by running real `buildFitnessTrend` over a
  scripted 12-week block: CTL/ATL are recurrences, so a handwritten series
  charts a shape the server can never produce. `mockTypicalData` is the default
  call, with gap days and the standing notes.
- A "Whole body" / "Runs only" `PillGroup` (`App.tsx`) switches the `runOnly`
  scope. The scope not shown at mount is fetched on demand through the shared
  keyed `useServerToolFetcher` store and cached, so flipping back never
  re-fetches; the source line (`sourceLine`) says when a scope's numbers are
  computed locally rather than read from intervals.icu. While that fetch runs,
  the skeleton shows its progress line. If it fails, `ErrorState` shows the error
  and a retry that calls the tool again.
- `set-scope` (`scope`, `show`, `hide`) lets the model switch the scope pills
  and show or hide `fitness`, `fatigue`, `form` and `plan`. It sets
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
  changed. The state change is kept while a scope loads or fails.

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
- **Three units, three panels.** ms, bpm and hours never share a y axis: each
  series is its own `ChartPanel`, with one `syncId` and date ticks on the bottom
  panel only. The plots are equal: `WellnessChart.module.css` shares out what
  the headings leave, and the date axis has its own room under the last plot.
  A series with no value in the range has no panel; with none the card shows
  `EmptyState`.
- **Each measure against usual.** On a daily chart a panel's heading has the
  7-day average, its side and the range ("58.4 ms · above usual", "Usual 44.9 to
  52.3 ms"), from `usualRangeParts` (`packages/data`). It counts days only when
  some of the 7 are missing or there is no comparison. The narration and the
  context summary keep the whole sentence of the text tool (`usualRangeText`).
  The band is `--band-usual` and the average is a thick line over the last 7
  days in `--chart-trend`: both neutral, because above or below usual is not
  good or bad.
- **The day it opens on** is the newest one with a charted value
  (`newestRecorded`), because the feed has a null point for a day that has not
  synced. A note then says "Today has not synced yet.", or "No record after 29
  Oct." when the range does not end today or more days are empty. "Today" is the
  device's own date.
- The row under the panels (`AskDay`) has the chosen day's values on every
  width. The heading between the arrows is the only place with the date. A week
  also says how many of its days have a record.
- HRV is one measure per chart: rMSSD, or SDNN when more days carry it. The
  heading names it, and an SDNN card says not to compare the two.
- Each panel has its own `title`/`desc` (`a11y.ts`: days recorded, gaps,
  range, first and latest, and the band).
