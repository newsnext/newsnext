# Insight authoring

An Insight defines data processing and an optional view. A LiveWidget is one
configured instance on a Board. Read the [manifest](schemas/insight.json) and
[parameter](schemas/params.json) schemas for the fields you need.

- [Scaffold](#scaffold)
- [Data](#data)
- [Parameters and metadata](#parameters-and-metadata)
- [Word cloud](#word-cloud)
- [Validate and install](#validate-and-install)
- [Custom HTML views](#custom-html-views)

## Scaffold

```sh
newsnext insight create keyword-watch --preset data-only
```

| Preset | Files and behavior |
| --- | --- |
| `live-card` (default) | Manifest with a built-in LiveCard view and `latest` query |
| `data-only` | Manifest without a view |
| `word-cloud` | Manifest and sample `data.mjs` |
| `custom` | Manifest, sample `data.mjs`, and `index.html` |

The command prints the directory; its name is the `insightId`. Existing files
require `--force` to replace. The runtime discovers `data.mjs` and `index.html`
by convention; `id`, `entry`, and `data.entry` are not manifest fields.
A renderable Insight requires `title`. Without `view`, `index.html` selects a
custom view; without either, the Insight is data-only.

## Data

Declare retained-history queries in `insight.json`:

```json
{
  "title": "Keyword Watch",
  "data": {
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

Use `window` (`Nh` or `Nd`) for a relative publication window, or millisecond
`from` / `to`; `window` cannot be combined with `from`. `direction`,
`deduplicateBy`, and `limit` control ordering and result size. Queries are literal;
parameters are not interpolated into them. `file` queries read local
`{ items: [...] }` JSON, up to 16 MiB / 500 items.

For custom processing, default-export a function from `data.mjs`:

```js
export default async function load({ client, signal, queries, params, cardIds, insightId }) {
  const items = (queries.feed?.items ?? []).map(item => item.value)
  return { feed: { items: items.slice(0, params.limit ?? 10) } }
}
```

The runtime materializes manifest queries before calling the function. Input
items use `{ value: NewsItem, cardId?, feedId?, metadata? }` envelopes; return
raw NewsItems in output `items` arrays. The return value replaces the named
query results, which may also contain arbitrary JSON such as statistics.
Preserve original millisecond `publishedAt`; collection time is a separate fact.

The injected `client` and `signal` inherit the current daemon environment.
Scripts run in moejs with Go host filesystem/network access; no SDK installation
is needed for client calls. Entry paths and symlinks stay inside the Insight
directory. Use explicit relative imports and keep per-request state in the
function. Data scripts have a 55-second execution budget, 16 MiB JSON output,
and 64 KiB diagnostics; use console logging for diagnostics.

A data-only manifest can be `{}` when `data.mjs` supplies the queries. Without a
script, built-in views must name a declared query. With neither queries nor a
script, the pipeline yields empty `queries` and the host hides refresh controls.

Run data without a view or Board placement:

```js
return await client.liveWidgets.data({
  insightId: "keyword-watch",
  cardIds: ["saved-card-id"],
  params: { limit: 5 },
})
```

The result is `{ queries, refreshedAt, errors }`. Pass `cardIds` explicitly for
standalone history scope. The daemon reuses successful results for 60 seconds
per definition, resolved scope, and parameters; concurrent calls share work.
Changed definitions or script dependencies invalidate reuse. There is no `force`
option. Initial/re-entry visibility, focus, and manual refresh request data;
Insights have no timer or background schedule. For reusable intermediate values,
use the [SDK cache](sdk.md#cache).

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
identity. `{}` restores that section's definition defaults; `null` resets it.
Display metadata supports `title`, `color`, `badge`, `desc`, and `home`; defaults
come from `insight.json.title` / `color`. Metadata edits do not rerun data.
View settings belong to the definition and are not per-placement overrides.

## Word cloud

Use the built-in view with named rows from `data.mjs`:

```json
{
  "title": "Topic cloud",
  "color": "teal",
  "view": { "preset": "word-cloud", "query": "observations" }
}
```

```js
export default function load() {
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
No HTML or chart library is needed. The [working example](examples/word-cloud-insight/insight.json)
uses scoped history and a matching [data script](examples/word-cloud-insight/data.mjs).

## Validate and install

Validate the manifest and test data with the intended scope before installing:

```sh
newsnext insight validate keyword-watch
newsnext eval 'return await client.liveWidgets.data({ insightId: "keyword-watch", cardIds: ["saved-card-id"], params: { limit: 5 } })'
```

Resolve the chosen Board, then create and verify its placement:

```js
const matches = (await client.actions.board.list()).filter(board => board.name === "<board name>")
if (matches.length !== 1) throw new Error("Select a unique Board ID")
const boardId = matches[0].id
const { liveWidgetId, liveWidget } = await client.actions.liveWidget.create({
  boardId,
  dataScope: { type: "board" },
  size: { height: 1, width: 3 },
  insightId: "keyword-watch",
})
if (liveWidget.liveWidgetId !== liveWidgetId || liveWidget.boardId !== boardId) {
  throw new Error("LiveWidget placement verification failed")
}
return liveWidget
```

`dataScope` is `{ type: "board" }` or `{ type: "cards", cardIds }`; selected
cards must belong to the Board. New instances prepend to its Next Layer.
Sizes use half-LiveCard units; placement bounds come from the `liveWidget.create`
input schema. Omitted dimensions default to 2; definition defaults are available
from `daemon.getInsights()`.

Use `liveWidgetId` for instance configuration, movement, removal, and layout;
use `insightId` for standalone data. Multiple instances can share one definition
and cached data while keeping separate parameters, metadata, and layout.
Moving an instance preserves those settings; Board scope follows the new Board
and explicit card selections are restricted to its LiveCards.

## Custom HTML views

Start from the [HTML example](examples/custom-html-insight/index.html) and its
[manifest](examples/custom-html-insight/insight.json). The host owns the shell,
surface, scroll container, and status layer. Keep the document transparent and
content-only; use the injected `/insights/newsnext.css` semantic tokens and
`nn-*` components without redeclaring them or duplicating the header, refresh
control, outer padding, rounded shell, or background.

Prefer the managed runtime:

```js
import { createView } from "/insights/newsnext.js"
```

It handles host messaging and grid layout, passing payload, measured box, and
grid span to the view. For manual integration, use protocol version 1:

| Direction | Message |
| --- | --- |
| View → host after installing its listener | `{ type: "newsnext.widget.ready", version: 1 }` |
| Host → view on load, refresh, and resize | `{ type: "newsnext.widget.data", version: 1, status, stale, queries, params, layout }` |
| View → host content status | `{ type: "newsnext.widget.status", version: 1, message }`; null clears it |
| View → host measured height | `{ type: "newsnext.widget.size", version: 1, height }` |

Check `event.source === window.parent`. `status` is `loading`, `ready`, or
`error`; `layout` contains width/height in half-LiveCard units. The host owns
scrolling: report content height and keep document/root overflow hidden, with
no viewport-height or nested scroll containers. Links may open in new tabs.

For active SDK calls inside the iframe, bundle
`import { createClient } from "@newsnext/sdk/widget"`. The client inherits its
connection; options are `timeoutMs` and `signal`. The iframe permits history,
LiveWidget data, Action discovery, and query Actions. Mutations and other SDK
methods belong in trusted local scripts such as `data.mjs`. Placement scope
selects manifest inputs; it does not restrict a query Action to that Board.
Abort, unmount, or disconnect cancels active requests.
