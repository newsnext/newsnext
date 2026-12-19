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
| `word-cloud`          | Manifest and sample `data.mjs`                            |
| `view-only`           | Manifest and `index.html`, no data pipeline               |
| `custom`              | Manifest, sample `data.mjs`, and `index.html`             |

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
  "data_changed": { "cards": ["live-card-id"] },
  "manual": {}
}
```

`on` controls Data refresh and requires `loader`. View-only Widgets omit `on`.
For Widgets with Data, omitted `on` uses visible refresh. `{}` enables manual execution only. Manual
execution always remains available. Intervals range from 10 seconds to 365 days,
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

Use a single [Source-style loader](source-authoring.md) per Widget. Declare
`baseUrl`, `network`, `secrets` and `params` directly on the manifest. HTTP requests require matching network rules. Omit `network` for
local computation. Put the default grid size in `view.width` and `view.height`.

Declare [local commands](source-authoring.md#local-commands) in the root `exec` array
and set `loader.exec` to `[command, ...args]` for JSON, HTML or RSS output, or use
`ctx.exec(command, args)` in custom loaders. Scheduled refreshes use the same rules.
A `request(params, ctx)` callback can return a `Response` for any of these formats.
The callback owns its request. Omit `url`, `query`, `fetchOptions` and `exec` inside that loader.

For example, a custom view can read `frame.data.price` without a script:

```json
{
  "title": "Quote",
  "baseUrl": "https://example.com",
  "network": [{ "host": "example.com" }],
  "loader": { "type": "json", "url": "/quote", "fields": { "price": "data.last" } },
  "view": { "entry": "./index.html", "width": 2, "height": 1 }
}
```

JSON and HTML fields use Source selectors, transforms and templates. Omit
`items` to project the whole document, or supply it to produce `data.items`.
For a LiveCard preset, use the standard Feed fields including title and URL.
Render a declarative LiveCard or RSS result directly by omitting `view.query`.

### History

Declare retained-history queries in `widget.json`:

```json
{
  "title": "Keyword Watch",
  "on": { "visible": { "interval": "5m" }, "manual": {} },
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
choose parameter-dependent query arguments in `data.mjs`. `file` queries read local
`{ items: [...] }` JSON, up to 16 MiB / 500 items.

### Custom callbacks

Set `loader.type` to `"custom"`, keep any `loader.queries`, and declare
`"load": "./data.mjs#load"`. Export a named function in JS, MJS or TS.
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
accept both bare NewsItems and envelopes. Preserve envelopes when passing
History results to preview links. `widget.data` receives the loader's original
JSON value, including arrays, scalars and null.
Preserve original millisecond `publishedAt`; collection time is a separate fact.

The injected `client` and `signal` inherit the current daemon environment.
Scripts run in moejs with declared network access; no SDK installation
is needed for client calls. Entry paths and symlinks stay inside the Widget
directory. Plugin Widgets may import shared helpers within their plugin. Use explicit relative imports and keep per-request state in the
function. Data scripts have a 55-second execution budget and a 16 MiB JSON result
limit. Return results from the function and keep console diagnostics bounded.

A minimal data-only manifest is `{ "title": "Report", "loader": { "type": "custom", "load": "./data.mjs#load" } }`.
For a history loader, built-in views must name a declared query. A view-only manifest
omits `loader`; the host sends no `data` and hides data refresh controls.

Run data without a view or Board placement:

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

Resolved values reach `data.mjs` as `params` and custom HTML in data messages.
Use the script to choose SDK query arguments or transform manifest results.
`select` values are strings. The daemon validates types, bounds, and options.

Placements store sparse overrides. Use `liveWidget.configure` with
`patch: { params }` for business settings or `patch: { metadata }` for display
identity. Use `null` to restore the definition defaults for a section.
Display metadata supports `title`, `color`, `badge`, `desc`, and `home`; defaults
come from `widget.json.title` / `color`. Metadata edits do not rerun data.
View settings belong to the definition and are not per-placement overrides.

## Word cloud

Use the built-in view with named rows from `data.mjs`:

```json
{
  "title": "Topic cloud",
  "loader": { "type": "custom", "load": "./data.mjs#load" },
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
uses scoped history and a matching [data script](examples/word-cloud-widget/data.mjs).

## Validate and install

Validate the manifest and test data with the intended scope before installing:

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
optional. A view can work without a loader. Loaders can share snapshots across
instances and have no instance storage. Read the original JSON result through
`widget.data`, including arrays, scalars and null. Omit a preset's `query` to render the whole
loader result or the sole History query.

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

Install only trusted scripts and plugins. The host binds instance calls to
the mounted frame. The daemon checks the placement, declared function and
network policy. Widget scripts can read History, call query Actions, use
a definition-specific SDK cache and invoke installed plugins. Plugins can
have their own side effects. Workspace mutation Actions are unavailable.

## Custom HTML views

Start from the [HTML example](examples/custom-html-widget/index.html) and its
[manifest](examples/custom-html-widget/widget.json). The host owns the shell,
surface, scroll container, and status layer. Keep the document transparent and
content-only; use the injected `/widgets/newsnext.css` semantic tokens and
`nn-*` components without redeclaring them or duplicating the header, refresh
control, outer padding, rounded shell, or background.
The host scroll container supplies 16px padding around the zero-margin block
iframe. Keep the document and content root free of outer margin and padding;
use spacing only between or within content elements.
Use host-synchronized `--accent` and `--accent-wash` for primary colors, or
`--color-theme-100` through `--color-theme-900` for specific shades. Do not declare a
separate accent palette; the injected bridge follows the container's theme even
for views using the manual protocol.
The bridge applies the container's named theme class to `<html>`. The injected
stylesheet loads a palette generated from the same UI theme classes and Tailwind
colors used by LiveCards; views must not duplicate those definitions.
Theme synchronization is automatic and independent of data messages. CSS/SVG
colors update through variables; Canvas views should read the current variables
when drawing instead of retaining a startup palette. Light/dark preference follows
the embedding container's `color-scheme`.

Prefer the managed runtime:

```js
import { createView } from "/widgets/newsnext.js"
```

It handles host messaging and grid layout, passing payload, measured box, and
grid span to the view. For manual integration, use protocol version 1:

| Direction                                 | Message                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- |
| View → host after installing its listener | `{ type: "newsnext.widget.ready", version: 1 }`                                             |
| Host → view on load or state change       | `{ type: "newsnext.widget.data", version: 1, status, stale, active, data, params, layout }` |
| View → host content status                | `{ type: "newsnext.widget.status", version: 1, message }`; null clears it                   |
| View → host measured height               | `{ type: "newsnext.widget.size", version: 1, height }`                                      |

Pause timers, animation and audio while `active === false`, including when the
card is flipped. Keep saved content visible when a refresh fails.

Check `event.source === window.parent`. `status` is `loading`, `ready`, or
`error`; required `layout` contains integer width/height in half-LiveCard units
(width ≥2, height ≥1). The host owns
scrolling: report content height and keep document/root overflow hidden, with
no viewport-height or nested scroll containers. Links may open in new tabs.

For active SDK calls inside the iframe, bundle
`import { createClient } from "@newsnext/sdk/widget"`. The client inherits its
connection; options are `timeoutMs` and `signal`. The iframe permits history,
LiveWidget data, Action discovery, and query Actions. Use declared Widget Actions for instance writes. Placement scope
selects manifest inputs; it does not restrict a query Action to that Board.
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
preview rendering, cancellation and sandbox validation. The complete contract
is maintained in the app's Widget guideline.
