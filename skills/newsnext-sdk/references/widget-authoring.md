# Widget authoring

A Widget defines data processing and an optional view. A LiveWidget is one
configured instance on a Board. Read the [manifest](schemas/widget.json) and
[parameter](schemas/params.json) schemas for the fields you need.

## Scaffold

```sh
newsnext widget create keyword-watch --preset data-only
```

| Preset                | Files and behavior                                        |
| --------------------- | --------------------------------------------------------- |
| `live-card` (default) | Manifest with a built-in LiveCard view and `latest` query |
| `data-only`           | Manifest without a view                                   |
| `word-cloud`          | Manifest and sample `data.js`                             |
| `view-only`           | Manifest and `index.html`, no data pipeline               |
| `custom`              | Manifest, sample `data.js`, and `index.html`              |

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
through `client.widgets.readSnapshot(...)`. Only Widgets with a view can be placed.

For view-only Widgets, declare `view: { "entry": "index.html" }` and omit `loader`.
Local animations and clocks do not require daemon execution or refresh triggers.

## Loaders

Choose `history` for declarative queries or `custom` for a named JS/TS
callback. Use `view.width` and `view.height` for the default grid size.
Widget loaders and instance Actions share the Widget's `baseUrl`, `secrets`,
[network rules](source-authoring.md#network-rules) and
[command grants](source-authoring.md#local-commands). Omit `network`
for local computation. Put reusable logic in ordinary modules.
Widget backends can also call [Plugin Actions](plugins.md) through the injected
`client.actions`. The Plugin owns its network permissions. Custom HTML calls
its own instance Actions to invoke backend code.

### Loading Feeds

Use `client.actions.feed.load` in the backend with a public `source:feed`
ID or a bare local Feed ID. This loads the Feed without a LiveCard or a
history write. Pass `params` to configure the Feed. The result includes
`result.kind`, `result.items`, `result.metadata` and cache timing. Each item is
a `{ position, value }` entry. Read news fields from `entry.value`.

```js
export async function load(params, { client, signal }) {
  const { result } = await client.actions.feed.load({
    feedId: "recent",
    params: { topic: params.topic },
  }, { signal })
  return { feedId: result.feed.id, items: result.items }
}
```

For a private Feed, place a [Source manifest](source-authoring.md#source-files)
named `source.json` next to `widget.json`. Its Feed IDs (such as `recent`)
are local to this Widget. Use JSON, HTML or RSS extraction there. Each Feed
uses its own permissions. Private Feeds stay outside public discovery, Radar
and subscriptions. A qualified ID always selects a public Feed. For example,
`rss:feed` accepts `params: { url }`. Widget callbacks cannot submit
inline manifests or use `client.run()`.

Use `client.actions.liveCard.load({ cardId })` to refresh a saved subscription
or `client.actions.liveCard.readSnapshot({ cardId })` to read it without a refresh.
For a live-card preset, omit `view.query` to render the whole result. A single
history query is selected automatically. For multiple history queries, set
`view.query` to the desired name.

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
  "view": { "preset": "live-card", "query": "feed" }
}
```

`latest` reads the placement's LiveCards, applying case-insensitive literal title
matching, publication sorting, deduplication, and limit. `search` additionally
supports `searchIn: "fullText"` and explicit `boardIds` / `cardIds`; omitted scope
inherits the placement. Explicit scopes form a deduplicated union. These queries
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
Preserve envelopes when passing History results to preview links. Custom HTML
views receive the loader's JSON value, including arrays, scalars and null.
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
const saved = await client.actions.liveWidget.readSnapshot({ liveWidgetId })
return saved ?? await client.actions.liveWidget.load({ liveWidgetId })
```

For a definition with explicit inputs, including a data-only Widget, call
`client.widgets.readSnapshot` to read a snapshot or `client.widgets.data` to run it.

```js
return await client.widgets.data({
  widgetId: "keyword-watch",
  cardIds: ["saved-card-id"],
  params: { limit: 5 },
})
```

The result is `{ data, refreshedAt, errors }`. Pass `cardIds` explicitly for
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

Resolved values reach `data.js` as `params` and custom HTML in data messages.
Use the script to choose SDK query arguments or transform manifest results.
`select` values are strings. The daemon validates types, bounds, and options.

Placements store sparse overrides. Use `liveWidget.configure` with
`patch: { params }` for business settings or `patch: { metadata }` for display
identity. Set a parameter or an entire section to `null` to restore its default.
Display metadata supports `title`, `color`, `icon`, `badge`, `desc`, and `home`. Defaults
come from `widget.json.title` / `color`. Metadata edits do not rerun data.
For the live-card preset, override `metadata.presentation` with `auto`, `list` or `ranking`. Reset metadata to restore the manifest defaults.

## Word cloud

Use the built-in view with named rows from `data.js`:

```json
{
  "title": "Topic cloud",
  "loader": { "type": "custom", "load": "./data.js#load" },
  "color": "teal",
  "view": { "preset": "word-cloud", "query": "observations" }
}
```

```js
export function load() {
  return { observations: { rows: [
    { label: "Research", value: 42 },
    { label: "Products", value: 28 },
  ] } }
}
```

Rows require a string or finite numeric `label` and a non-negative finite
numeric `value`. View `label` / `value` options are literal field names.
Sorting precedes the row limit; input may contain up to 10,000 rows. See the
manifest schema for view options and bounds.
The [working example](examples/word-cloud-widget/widget.json)
uses scoped history and a matching [data script](examples/word-cloud-widget/data.js).

## Validate and install

Validation checks files and declarations. Run the loader separately with the
intended scope before installing.

```sh
newsnext widget validate keyword-watch
newsnext eval 'return await client.widgets.data({ widgetId: "keyword-watch", cardIds: ["saved-card-id"], params: { limit: 5 } })'
```

Resolve the chosen Board, then create and verify its placement:

```js
const matches = (await client.actions.board.list()).filter(board => board.name === "<board name>")
if (matches.length !== 1) throw new Error("Select a unique Board ID")
const boardId = matches[0].id
const { liveWidgetId, liveWidget } = await client.actions.liveWidget.create({
  boardId,
  size: { height: 1, width: 3 },
  widgetId: "keyword-watch",
})
if (liveWidget.liveWidgetId !== liveWidgetId || liveWidget.boardId !== boardId) {
  throw new Error("LiveWidget placement verification failed")
}
return liveWidget
```

New instances prepend to its Next Layer.
Sizes use half-LiveCard units; placement bounds come from the `liveWidget.create`
input schema. Omitted dimensions default to 2; definition defaults are available
from `client.actions.daemon.getWidgets()`.

Use `liveWidgetId` for instance configuration, movement, removal, and layout;
use `widgetId` for standalone data. Multiple instances can share one definition
and cached data while keeping separate parameters, metadata, and layout.
Moving an instance preserves those settings; Board scope follows the new Board
and explicit card selections are restricted to its LiveCards.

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

Each parameter saves a rule. Board selection follows the placement. A fixed
selection uses `{ type: "cards", cardIds: [...] }`. At runtime each value is a
sorted array of IDs from the current Board. Empty selections stay empty.
The `cards` parameter also scopes implicit History queries.
Other names are independent.
Selection determines inputs. It does not restrict SDK reads to one Board.

For an interactive view, declare named exports inside the Widget directory.

```json
{
  "title": "Counter",
  "actions": { "increment": "./counter.ts#increment" },
  "view": { "entry": "index.html" }
}
```

```js
export async function increment(input, { storage }) {
  const count = (await storage.get("count") ?? 0) + input.step
  await storage.set("count", count)
  return count
}
```

In the entry document use a module script.

```js
import { widget } from "/widgets/newsnext.js"

await widget.ready()
const button = document.body.appendChild(document.createElement("button"))
const render = async () => { button.textContent = String(await widget.storage.get("count") ?? 0) }
button.onclick = () => widget.actions.execute("increment", { step: 1 })
const unsubscribe = widget.on("storage", render)
await render()
```

The view exposes `id`, `liveWidgetId`, `params`, `data`, `status`, `theme`,
`layout`, `visible` and `refresh()`. Subscribe to `data`, `params`, `theme`,
`resize`, `visible`, `hidden` or `storage`. Call the returned function to
unsubscribe. Storage events contain changed keys. Both views and Actions use
`storage.get/set/delete`. Missing keys return null. JSON storage is limited to
1 MiB and 1024 keys per instance, travels with Boards in backups, and is
removed when the placement is deleted. Keep credentials in declared secrets.

An Action receives `(input, ctx)` with `widgetId`, `liveWidgetId`, resolved
`params`, `storage`, `client` and Source network helpers. Its storage writes
commit together on success. A concurrent change can reject the commit.
Read the latest state before retrying. External side effects cannot roll back.

Widget instance Actions are scoped to one placement. Call them with
`widget.actions.execute()` from the view. They stay outside the shared catalog.

Widget backend code can use permitted built-in queries, `feed.load`,
history and a cache shared by instances of the same Widget. Workspace
mutations are unavailable. The view's SDK client can only discover and
execute permitted built-in queries. Keep helper modules inside the Widget.

## Custom HTML views

Put view dependencies such as JavaScript, styles and images under `assets/`.
The host serves only that directory, the declared entry document and the
declared icon. Keep backend files outside `assets/`.

Start from the [HTML example](examples/custom-html-widget/index.html) and its
[manifest](examples/custom-html-widget/widget.json). Render only the content.
The host provides the shell, header, refresh control, status layer, scrolling
and 16px padding. Keep the document transparent and remove outer margins and
padding from the document and content root.

Use the injected `/widgets/newsnext.css` tokens and `nn-*` components.
`--accent`, `--accent-wash` and `--color-theme-100` through `--color-theme-900`
follow the container's theme automatically, including in manual views.
Use CSS variables in SVG and read their current values when drawing on Canvas.
Light and dark modes follow the container's `color-scheme`.

Prefer the managed runtime:

```js
import { createView } from "/widgets/newsnext.js"
```

It handles host messaging and grid layout, passing payload, measured box, and
grid span to the view. For manual integration, use protocol version 1:

| Direction                                 | Message                                                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| View → host after installing its listener | `{ type: "newsnext.widget.ready", version: 1 }`                                                                     |
| Host → view on load or state change       | `{ type: "newsnext.widget.data", version: 1, widgetId, liveWidgetId, status, stale, active, data, params, layout }` |
| View → host content status                | `{ type: "newsnext.widget.status", version: 1, message }`; null clears it                                           |
| View → host measured height               | `{ type: "newsnext.widget.size", version: 1, height }`                                                              |

Pause timers, animation and audio while `active === false`, including when the
card is flipped. Keep saved content visible when a refresh fails.

Check `event.source === window.parent`. `status` is `loading`, `ready`, or
`error`; required `layout` contains integer width/height in half-LiveCard units
(width ≥2, height ≥1). The host owns
scrolling: report content height and keep document/root overflow hidden, with
no viewport-height or nested scroll containers. For a view that fills the panel,
send `height: 0` with `fill: true`. Links may open in new tabs.

For active SDK calls inside the iframe, bundle
`import { createClient } from "@newsnext/sdk/widget"`. The client inherits its
connection. Options are `timeoutMs` and `signal`. The iframe can read history,
discover Actions and call the available built-in queries. Its
`client.widgets.readSnapshot()` and `client.widgets.data()` use the frame's own
definition. Pass `params` and `cardIds` for explicit inputs. Use `widget.refresh()`
for the displayed placement and declared Widget Actions for instance writes.
The host owns `liveWidget.load` and `liveWidget.readSnapshot`. Backend cache
access, history export, diagnostics, Plugin Actions and workspace mutations
are unavailable through the iframe client. Query Actions can read across Boards.
Abort, unmount, or disconnect cancels active requests.

### Standard item preview links

Use the shared component from the managed runtime. It creates an ordinary link
with LiveCard hover preview, pictures, Markdown and expanded dialog:

```js
createView({
  root: document.getElementById("root"),
  render({ root, data, previewLink }) {
    const list = document.createElement("ul")
    for (const [index] of (data?.news?.items ?? []).entries()) {
      const row = document.createElement("li")
      row.append(previewLink("news", index))
      list.append(row)
    }
    root.replaceChildren(list)
  },
})
```

`previewLink(query, index, label?)` addresses `data[query].items[index]`; omitted
label uses the article title. An entry is
`{ value: NewsItem, metadata?: FeedMetadata, feedId?: string }`, matching History
query output. Preserve the envelope when transforming results. For an aggregate
or AI report, keep each original item once in a separate named query:

```js
export function load(_params, { queries }) {
  return {
    report: { /* aggregate output with references to original item indices */ },
    originals: { items: queries.news.items },
  }
}
// In the view: previewLink("originals", referenceIndex, "Source ↗")
```

Do not return only URLs/titles and expect the host to search History later. Keep
original content and optional Feed metadata with the displayed snapshot, within
the 16 MiB result limit. Many citations may reference the same entry without
copying its body. Query names are nonblank, at most 128 characters; indices range
from 0 to 9999. Use the original query index when sorting/filtering display rows.

Manual markup can use
`<a href="https://example.com/article" data-newsnext-preview="news:0">Source</a>`.
The final colon separates query and index. `createView` delegates hover/focus
intent automatically. Manual runtimes can import `createPreviewLink(query, index,
entry, label?)` and `bindLinkPreviews(root, getRevision)` from `/widgets/newsnext.js`.

For manual bindings, `getRevision` returns the current payload's `refreshedAt` (or
zero without data); the host rejects messages from older snapshots. See the
[complete example](examples/preview-links-widget/index.html) and its
[manifest](examples/preview-links-widget/widget.json).

Hover reads the referenced snapshot entry directly and makes no data request.
Images load when the preview opens. Invalid/missing references or mismatched URLs
have no preview; normal navigation remains available. A new snapshot dismisses
existing previews. Hover does not mark read; expansion does. The host owns all
preview rendering, cancellation and sandbox validation.
