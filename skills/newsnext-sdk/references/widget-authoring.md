# Widget authoring

A Widget defines data processing and an optional view. A LiveWidget is one
configured instance on a Board. Read the [manifest](schemas/widget.json) and
[parameter](schemas/params.json) schemas for the fields you need.

## Scaffold

```sh
newsnext widget create keyword-watch --preset data-only
```

| CLI template          | Files and behavior                                        |
| --------------------- | --------------------------------------------------------- |
| `live-card` (default) | Manifest with a built-in LiveCard view and `latest` query |
| `data-only`           | Manifest without a view                                   |
| `view-only`           | Manifest and `view.js`, no data pipeline                  |
| `custom`              | Manifest, sample `data.js`, and `view.js`                 |

Only `live-card` is a built-in `view.preset`. The other CLI templates create
files for data loaders or custom views.

The command prints the directory, whose name is the `widgetId`. Replacing files
requires `--force`. Declare scripts with `loader.load` and custom views with `view.entry`. Files alone do not enable capabilities.
Every Widget requires `title`. Without `view`, the Widget is data-only; without `loader`, it is view-only.

## Triggers

Widget definitions follow `on → loader → view`. `on` combines:

```json
{
  "visible": { "interval": "5m" },
  "schedule": [
    { "cron": "0 * * * *", "timezone": "Asia/Shanghai" }
  ],
  "data_changed": { "cards": ["live-card-id"] }
}
```

`on` controls Data refresh and requires `loader`. View-only Widgets omit `on`.
Manual refresh is always available for a Widget with a loader. Omit `on` to refresh
every five minutes while visible. Use `"on": {}` to refresh only on demand.
Intervals range from 10 seconds to 365 days,
with `s`, `m`, `h`, or `d` suffixes for visible refresh. Scheduled refresh uses
standard five-field cron and a required IANA timezone. For example, `0 * * * *`
is hourly at minute zero, `*/30 * * * *` is every half hour, and `0 9 * * *` is
daily at 09:00. Seconds and `@every`/other aliases are not supported.
Background schedules run while the daemon runs, without replaying missed runs.
Data changes are coalesced; omitted `cards` follows placement/history-query scope.
Data-only background Widgets use declared parameter defaults; use explicit query
or trigger card scopes when there is no Board placement. Their results are read
through `client.widget.readSnapshot(...)`. Only Widgets with a view can be placed.

For view-only Widgets, use `"view": { "entry": "view.js" }` and omit `loader`.
Local animations and clocks do not require daemon execution or refresh triggers.

## Loaders

Choose `history` for declarative queries or `custom` for a named JS/TS
callback. Use `view.width` and `view.height` for the default grid size.
Widget loaders and instance Actions share the Widget's `baseUrl`, `secrets`,
[network rules](source-authoring.md#network-rules) and
[command grants](source-authoring.md#local-commands). Omit `network`
for local computation. Put reusable logic in ordinary modules.
Widget backends can also call [Plugin Actions](plugins.md) through the injected
`client.plugins`. The Plugin owns its network permissions. Custom views call
their own instance Actions to invoke backend code.

### Loading Feeds

Use `client.feed.load` in the backend with a public `source:feed`
ID or a bare local Feed ID. This loads the Feed without a LiveCard or a
history write. Pass `params` to configure the Feed. The result includes
`content.kind`, `content.items`, `content.metadata` and cache timing. Each item is
a `{ position, value }` entry. Read news fields from `entry.value`.

```js
export async function load(params, { client, signal }) {
  const { content } = await client.feed.load({
    feedId: "recent",
    params: { topic: params.topic },
  }, { signal })
  return { feedId: content.feed.id, items: content.items }
}
```

For a private Feed, place a [Source manifest](source-authoring.md#source-files)
named `source.json` next to `widget.json`. Its Feed IDs (such as `recent`)
are local to this Widget. Use JSON, HTML or RSS extraction there. Each Feed
uses its own permissions. Private Feeds stay outside public discovery, Radar
and subscriptions. A qualified ID always selects a public Feed. For example,
`rss:feed` accepts `params: { url }` and an optional `type` parameter
(`auto`, `timeline`, `ranking` or `list`). Widget callbacks can load public or private
Feeds. To inspect a definition or test a draft Source, use
[Source debugging](source-authoring.md#debug-a-source) in eval outside the Widget.

Use `client.liveCard.load({ cardId })` to refresh a saved subscription
or `client.liveCard.readSnapshot({ cardId })` to read it without a refresh.
For a live-card preset, omit `view.query` to render the whole result. A single
history query is selected automatically. For multiple history queries, set
`view.query` to the desired name.

Set `view.type` in `widget.json` for all placements of a live-card preset.
`list` (the default) and `ranking` preserve the loader's order. `timeline` sorts
the current items by publication time, newest first, with undated items last.
Widgets manage their own history.

### History

Declare retained-history queries in `widget.json`:

```json
{
  "title": "Keyword Watch",
  "loader": {
    "type": "history",
    "queries": {
      "feed": { "type": "latest", "keyword": "AI", "limit": 30 }
    }
  },
  "view": { "preset": "live-card", "type": "timeline", "query": "feed" }
}
```

`latest` reads the placement's LiveCards, applying case-insensitive literal title
matching, publication sorting, deduplication, and limit. `search` additionally
supports `searchIn: "fullText"` and explicit `boardIds` / `cardIds`; omitted scope
inherits the placement. When both filters are supplied, cards must match both. These queries
read retained history without executing Feeds. See [history semantics](history.md).

Use `window` (`Nh` or `Nd`) for a relative publication window. For `search`,
use either `window` or explicit millisecond `from` / `to` bounds. `direction`,
`deduplicateBy` and `limit` control ordering and result size. Queries are literal;
choose parameter-dependent query arguments in `data.js`. `file` queries read local
`{ items: [...] }` JSON, up to 16 MiB / 500 items.

### Custom callbacks

Set `loader.type` to `"custom"`, keep any `loader.queries`, and declare
`"load": "./data.js#load"`. Export a named function in JavaScript or TypeScript.
The second argument adds `client`, `queries`, `widgetId` and
`event.name` to the Source helpers `fetch`, `resolveUrl`,
`secrets` and `signal`. Use `ctx.fetch(ctx.resolveUrl("/quote")).json()`
to load a root-relative URL.

```js
export function load(params, { queries }) {
  const items = queries.feed?.items ?? []
  return { feed: { items: items.slice(0, params.limit ?? 10) } }
}
```

The runtime materializes manifest queries before calling the function. Input
items use `{ value: NewsItem, cardId?, feedId?, metadata? }` envelopes. LiveCard presets
accept bare NewsItems and envelopes. The host returns the selected preset page
as entries with `position` and `value`, preserving card and Feed metadata.
Forward a single collection unchanged to keep its original positions. For a
new ranking assembled from multiple collections, omit `position` on the new
entries. The host numbers the new order before applying block rules.
Custom views receive the loader's JSON value, including arrays, scalars and null.
Any NewsItem or History entry in that value can supply a
[preview link](#standard-item-preview-links).
Preserve original millisecond `publishedAt`; collection time is a separate fact.

The injected `client` and `signal` inherit the current daemon environment.
Scripts run in moejs with declared network access; no SDK installation
is needed for client calls. Entry paths and symlinks stay inside the Widget
directory. Loaders and instance Actions share the [script import rules](sdk.md#script-imports).
Keep per-request state in the function. Data scripts have a 55-second execution budget and a 16 MiB JSON result
limit. Return results from the function and keep console diagnostics bounded.

To inspect a saved LiveWidget, pass its instance ID. The daemon resolves the
current Board and the saved parameters. An explicit refresh defaults to manual.

```js
const saved = await client.liveWidget.readSnapshot({ liveWidgetId })
return saved ?? await client.liveWidget.load({ liveWidgetId })
```

For a definition with explicit inputs, including a data-only Widget, call
`client.widget.readSnapshot` to read a snapshot or `client.widget.load` to run it.

```js
return await client.widget.load({
  widgetId: "keyword-watch",
  cardIds: ["saved-card-id"],
  params: { limit: 5 },
})
```

The result is `{ data, refreshed, refreshedAt }`. A snapshot read or cache hit
has `refreshed: false`. After a failed background run, a saved snapshot includes
`refreshError: "WIDGET_REFRESH_FAILED"` until the next success. See
[loading data](sdk.md#loading-data) for missing and empty results.

Pass `cardIds` explicitly for
standalone history scope. Manual calls recompute; identical concurrent calls share
work. Requests with `trigger: "visible"` require `on.visible` and reuse successful
results for up to 60 seconds, bounded by the configured visible interval. Changed
definitions or script dependencies invalidate reuse. The host executes visible
triggers on mount/re-entry, focus and at their configured interval, pausing while
hidden. Other trigger combinations read snapshots on display without executing.
Use the [SDK cache](sdk.md#cache) for intermediate values.

### Analytics

Data scripts can import pure helpers from the bundled `@newsnext/sdk/analytics`:

```js
import { groupCount, topN, periodChange, movingAverage, timeBuckets, compareItems } from "@newsnext/sdk/analytics"
```

- `groupCount(items, key)` preserves first-seen group order; `topN(rows, value, n)` preserves ties.
- `timeBuckets(items, timestamp, unit)` counts occupied UTC hour/day/week/month buckets, with Monday weeks, in chronological order; it does not fill gaps.
- `movingAverage(values, window)` returns null until a complete trailing window exists; null observations break it.
- `compareItems(before, after, identity)` deduplicates by identity, keeping the first item.
- `periodChange(current, previous)` returns current, previous, delta, and percent; a zero baseline gives null percent.

Helpers do not mutate inputs. Invalid numbers or window/count arguments throw.

## Parameters and metadata

Declare business settings in top-level `params` using the shared
[parameter schema](schemas/params.json):

```json
{
  "params": {
    "limit": { "type": "number", "title": "Limit", "default": 10, "min": 1, "max": 50 }
  }
}
```

Resolved values reach `data.js` as `params` and the view as `this.params`.
Use the script to choose SDK query arguments or transform manifest results.
`select` values are strings. The daemon validates types, bounds, and options.

Placements store sparse overrides. Use `liveWidget.configure` with
`{ liveWidgetId, params }` for business settings or `{ liveWidgetId, metadata }` for display
identity. Set a parameter or an entire section to `null` to restore its default.
Display metadata supports `title`, `color`, `icon`, `badge`, `desc`, and `home`. Defaults
come from `widget.json.title` / `color`. Metadata edits do not rerun data.

## Word cloud

Use a custom view with `"view": { "entry": "view.js" }`. Give the cloud a
bounded height. The [working example](examples/word-cloud-widget/widget.json)
selects and sorts topics in [data.js](examples/word-cloud-widget/data.js)
and handles empty results in [view.js](examples/word-cloud-widget/view.js).

```js
import { css, html, WidgetElement } from "/widgets/lit.js"
import "/widgets/word-cloud.js"

export default class extends WidgetElement {
  static fill = true
  static styles = css`
    newsnext-widget { display: grid; grid-template-rows: auto minmax(0, 1fr); }
  `

  render() {
    const rows = this.data?.cloud?.rows ?? []
    return html`
      <strong>Topics today</strong>
      <nn-word-cloud .rows=${rows} caption="Topics today"
        label-header="Topic" value-header="Mentions"></nn-word-cloud>
    `
  }
}
```

Pass an array of `{ label, value }` objects as a property. A label is a string or
finite number. Values must be finite, non-negative numbers. Replace the array
when the data changes. The element takes the first 500 rows in input order.
Sort or filter before binding to control which rows are included. The element
resizes with its container and inherits the theme. Its accessible table
includes even the words that do not fit on the graphic.

## Line chart

Import the chart in `view.js`. Supply points in ascending order by numeric
`x`. Set `y` to a finite number or `null` for a gap. Replace the array on
updates. By default the chart connects points with straight lines and shows
the nearest sample on hover.

```js
import { html, WidgetElement } from "/widgets/lit.js"
import "/widgets/line-chart.js"

export default class extends WidgetElement {
  render() {
    const points = this.data?.samples ?? []
    return html`<nn-line-chart .points=${points} label="Daily visits"
      .formatX=${ms => new Date(ms).toLocaleDateString()}></nn-line-chart>`
  }
}
```

Use `curve="step"` to hold each value until the next sample, `reverse-y` to
put smaller values at the top, and `.formatY=${n => "#" + n}` to format ranks.
Set `end-label="Now"` to override the last axis label. The chart defaults to
100 px high and follows its container width. Set the height with CSS.

## Debug a Widget

Use `client.widget.debug` in eval or the Console to test a loader. Pass an
installed ID such as `"keyword-watch"` or the absolute path to a directory or
its `widget.json` on the NewsNext host. A path always reads those files without
registering a Widget. Edit the files and call again.

```js
return await client.widget.debug({
  widgetId: "/tmp/keyword-watch",
  cardIds: ["saved-card-id"],
  params: { limit: 5 },
})
```

Omit `cardIds` and `params` to use an empty card scope and manifest defaults.
The loader receives a manual event. The result contains `data` before view
selection, `execution` with resolved inputs and timing, and [request diagnostics](source-authoring.md#request-diagnostics)
in `fetches`. This includes fresh `client.feed.load` requests for private and public
Feeds. On failure, check `error.diagnostics`.

Debug skips Widget snapshots and uses a separate SDK cache. Loader code still
runs and can have side effects, including LiveCard refreshes. In eval, drafts
and their private Feeds can use browser network rules. Install the Widget before
using direct HTTP, secrets or commands.

## Validate and install

After placing the files in the configured Widgets directory, check declarations
with `newsnext widget validate keyword-watch`. Use `widget.debug` with the installed
ID to test its loader with the intended inputs.

For any Widget with a view, enable Web access and open the local URL printed by
`newsnext widget preview <id>`. Use `--json` for a response with a
`url` field. The preview uses the definition defaults without adding a placement.

- Check sizes, colors and light or dark appearance. Select a Board for views
  that need card inputs. Changes to `view.js` or `assets/` reload the view.
- Live mode uses real snapshots and can run the loader. For a Widget with data,
  try loading, empty and error states. Edit sample JSON to exercise specific
  results. Enter the loader result before `view.query` selection, without a
  surrounding `data` envelope. Sample edits stay in the page.
- Download `newsnext.d.ts` from the preview for editor hints. Include it in
  the project's `jsconfig.json` or save it next to `view.js` and add
  `/// <reference path="./newsnext.d.ts" />` at the top of the module.
  Use `// @ts-check` to enable JavaScript type checking.

Resolve the chosen Board, then create and verify its placement.

```js
const matches = (await client.board.list()).filter(board => board.name === "<board name>")
if (matches.length !== 1) throw new Error("Select a unique Board ID")
const boardId = matches[0].id
const liveWidget = await client.liveWidget.create({
  boardId,
  height: 1,
  width: 3,
  widgetId: "keyword-watch",
})
if (!liveWidget.id || liveWidget.boardId !== boardId) {
  throw new Error("LiveWidget placement verification failed")
}
return liveWidget
```

New instances prepend to its Next Layer.
Sizes use half-LiveCard units; placement bounds come from the `liveWidget.create`
input schema. Omitted dimensions default to 2; definition defaults are available
from `client.widget.list()`.

Use `liveWidgetId` for instance configuration, movement, removal, and layout;
use `widgetId` for standalone data. Multiple instances can share one definition
and cached data while keeping separate parameters, metadata, and layout.
Moving an instance preserves its settings. A Board selection follows the new
Board. A fixed selection keeps its LiveCards across Boards.

## LiveWidget state and Actions

A placement stores its ID, definition ID, creation time, layout and sparse
parameter or metadata overrides. A local `icon` such as `"./clock.svg"` is
optional. Loaders can share snapshots across instances and have no instance storage.

Declare a Widget-only parameter to let users choose LiveCards.

```json
{
  "params": {
    "cards": { "type": "liveCards", "title": "Sources", "default": { "type": "board" } }
  }
}
```

Each parameter saves a rule. Use `{ type: "board" }` for all LiveCards on the
placement's Board, including future additions. Use `{ type: "cards", cardIds: [...] }`
to choose specific LiveCards from any Board. They stay selected when either
the Widget or a selected card moves. At runtime each value is a sorted array
of unique, existing IDs. Deleted cards drop out and empty selections stay empty.
The `cards` parameter also scopes implicit History queries. Other names are
independent. Standalone SDK calls resolve selections within their explicit
`cardIds` input.
Selection determines inputs. It does not restrict SDK reads to one Board.

For an interactive view, declare named exports inside the Widget directory.

```json
{
  "title": "Counter",
  "actions": { "increment": "./counter.ts#increment" },
  "view": { "entry": "view.js" }
}
```

```js
export async function increment(input, { storage }) {
  const count = (await storage.get("count") ?? 0) + input.step
  await storage.set("count", count)
  return count
}
```

In `view.js`, use `persisted` to follow the value written by the Action.
It reads the saved value on mount and tracks subsequent changes. For manual
reads, listen for `storagechange` on the Widget element. The event's
`detail` contains the changed keys.

```js
import { html, widget, WidgetElement } from "/widgets/lit.js"
import { persisted } from "/widgets/state.js"

export default class extends WidgetElement {
  count = persisted(this, "count", 0)

  render() {
    return html`<button ?disabled=${!this.frame.liveWidgetId}
      @click=${() => widget.actions.execute("increment", { step: 1 })}>
      ${this.count.value}
    </button>`
  }
}
```

Both views and Actions use `storage.get/set/delete`. Missing keys return null.
JSON storage is limited to 1 MiB and 1024 keys per instance, travels with Boards
in backups, and is removed when the placement is deleted. Keep credentials in
declared secrets.

An Action receives `(input, ctx)` with `widgetId`, `liveWidgetId`, resolved
`params`, `storage`, `client` and Source network helpers. Its storage writes
commit together on success. A concurrent change can reject the commit.
Read the latest state before retrying. External side effects cannot roll back.

Widget instance Actions are scoped to one placement. Call them with
`widget.actions.execute()` from the view. They stay outside the shared catalog.

Widget backend code can use permitted built-in queries, `feed.load`, `liveCard.load`,
history and a cache shared by instances of the same Widget. Workspace
mutations are unavailable. Views can refresh a LiveCard or their own Widget and
read permitted queries. Keep helper modules inside the Widget.

## Lit views

For a custom view, set `"view": { "entry": "view.js" }`. Write a plain JS
module at the Widget root. The host supplies the document, Lit and element
registration inside the sandbox. No local packages or build step are needed.
Keep any public helpers under `assets/`. Keep backend code outside that directory.

```js
import { css, html, WidgetElement } from "/widgets/lit.js"

export default class extends WidgetElement {
  static properties = { expanded: { state: true } }
  static styles = css`
    button { color: var(--accent); }
  `

  constructor() {
    super()
    this.expanded = false
  }

  toggle() {
    this.expanded = !this.expanded
  }

  render() {
    const rows = this.data?.cloud?.rows ?? []
    const visible = this.expanded ? rows : rows.slice(0, 3)
    return html`
      <ol>${visible.map(row => html`<li>${row.label} ${row.value}</li>`)}</ol>
      ${rows.length > 3 ? html`
        <button aria-expanded=${String(this.expanded)} @click=${this.toggle}>
          ${this.expanded ? "Show less" : "Show all"}
        </button>` : null}
    `
  }
}
```

- The root uses Light DOM. Injected tokens and `nn-*` classes apply directly.
  `static styles` applies to this iframe. Target `newsnext-widget` for the root.
  Use `static fill = true` for a panel-height view. Otherwise let the host scroll.
- Read `this.data`, `this.params`, `this.active` and `this.frame` (including
  grid `layout.width` and `layout.height`, pixel `width` and `height`, `status`, `stale`,
  `refreshed`, `refreshedAt`, `error` and `refreshError`). Data can be absent on the first load. Keep saved data visible on errors.
- Initialize reactive state in the constructor. A class field with the same
  name would hide Lit’s accessor. Keep `render()` a function of state. For
  clocks, refresh a reactive timestamp when the view becomes active and
  advance it from a timer. Use `willUpdate(changed)` for derived values.
  Use `updated(changed)` to report status or react to
  `changed.has("active")`. Stop timers when inactive. Release resources on
  disconnect and call `super.disconnectedCallback()`.
- Use `map` for simple rows. Import `repeat` from the same module for reordered
  lists with unique, stable keys. Use `this.previewLink(item)` inside
  templates for [item previews](#standard-item-preview-links).
- Put the outer `<svg>` in an `html` template. Use `svg` for dynamic SVG fragments
  inside it. For expensive chart layouts use `guard` with every relevant input,
  including width, height and displayed values. Host messages clone the data,
  so an object identity alone cannot identify an unchanged series.
- The same module exports `nothing` and `widget` for [instance operations](#livewidget-state-and-actions).
  The host supplies `this.frame.widgetId` and, for a saved placement,
  `this.frame.liveWidgetId`.

Render only the content. The host provides the header, refresh control, status
layer, scrolling and outer padding. Use `this.reportStatus(message)` to
report empty or invalid data and pass `null` to clear it. The host measures
content after Lit updates. Leave scrolling to the host.

Use CSS variables such as `--accent`, `--accent-wash` and `--color-theme-400`.
They follow the container automatically. For Canvas, read computed colors
when `changed.has("theme")` in `updated(changed)` and handle changes to the
system color scheme. Light and dark modes follow `color-scheme`.

For active SDK calls inside the iframe, bundle
`import { createClient } from "@newsnext/sdk/widget"`. The client inherits its
connection. Options are `timeoutMs` and `signal`. The iframe can read history,
discover and call the available methods. Its
`client.widget.readSnapshot()` and `client.widget.load()` use the frame's own
definition. Pass `params` and `cardIds` for explicit inputs. Use `widget.refresh()`
for the displayed placement and declared Widget Actions for instance writes.
The host owns `liveWidget.load` and `liveWidget.readSnapshot`. Backend cache
access, history export, diagnostics, Plugin Actions and workspace mutations
are unavailable through the iframe client. Query Actions can read across Boards.
Abort, unmount, or disconnect cancels active requests.

### Controls and preferences

Import `/widgets/ui.js` once for themed controls. Import `persisted` from
`/widgets/state.js` for a per-placement preference that updates the view.
Both modules are optional and share the host's Lit runtime.

```js
import { html, WidgetElement } from "/widgets/lit.js"
import { persisted } from "/widgets/state.js"
import "/widgets/ui.js"

export default class extends WidgetElement {
  speed = persisted(this, "speed", 1, value => value === 1 || value === 2)

  render() {
    return html`
      <nn-segmented label="Speed" .options=${[1, 2]} .value=${this.speed.value}
        @change=${event => { this.speed.value = event.currentTarget.value }}>
      </nn-segmented>
      <nn-metric label="Playback" .value=${this.speed.value + "×"}></nn-metric>
    `
  }
}
```

Give controls a `label`. Bind properties with `.value` to preserve numbers.
Use `@click` for `nn-button` with slotted text and `@change` for `nn-stepper`,
`nn-segmented`, `nn-slider` and `nn-input`. Segments accept strings, numbers or
`{ label, value }` entries. The stepper and slider accept `min` and `max`.
Text inputs and sliders also send `@input` for live feedback while editing.

Create a preference once per key. Its third argument is the initial value.
The optional fourth argument validates saved and assigned values. By default
their JavaScript type must match the initial value. Replace objects on edit.
The controller reads saved values, serializes writes and follows storage changes
from other views and Actions. Unsaved previews keep changes in memory.
Use a saved placement to test persistence and instance Actions.

### Standard item preview links

Pass a NewsItem or History entry from `this.data` to `this.previewLink(item, label?)`.
The link opens the article's HTTP(S) URL and supports LiveCard previews on
hover or keyboard focus. The label defaults to the article title and accepts
text or a Lit template. Use any query name or loader result shape.

```js
render() {
  const entries = this.data?.news?.items ?? []
  return html`${entries.map(entry => this.previewLink(entry))}`
}
```

Keep History entries intact to preserve Feed identity and source metadata.
For a digest, store the original entry on each source and render
`this.previewLink(source.article, "Source ↗")` when `source.article` is present.
Block rules remove hidden entries from arrays and set hidden object fields to
`null`.

Pass the original object from the displayed snapshot, even if several articles
share a URL. Sort with `toSorted()` or filter the list without mutating it.
A copy made with `{ ...entry }` renders an ordinary link without a preview.
See the
[complete example](examples/preview-links-widget/view.js) and its
[manifest](examples/preview-links-widget/widget.json).

Hover reads the referenced snapshot entry directly and makes no data request.
Images load when the preview opens. Invalid/missing references or mismatched URLs
have no preview; normal navigation remains available. A new snapshot dismisses
existing previews. Hover does not mark read; expansion does. The host owns all
preview rendering, cancellation and sandbox validation.
