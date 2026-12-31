# SDK

The SDK is built into NewsNext. Run scripts with `newsnext eval` or use it in
Sources, Widgets and [Plugins](plugins.md). The host supplies the SDK.

For saved news, see [History](history.md). For current content, see
[Loading data](#loading-data).

## Execution

An `eval` script is an async function body. Use `await`, return the result for
JSON output, and load modules with `await import(...)`. An undefined return
prints nothing. Each invocation starts a fresh runtime.

For long scripts, pass stdin:

```sh
newsnext eval < /absolute/path/script.js
```

Only run trusted scripts. Eval and the desktop Console inject `client`.
They can modify NewsNext data and run installed Feeds and Widgets. Each
Feed and Widget uses its own network and command grants.

Eval can import `@newsnext/sdk`, its `/analytics`, `/fetch`, `/plugin` and `/source`
entry points, and `node:buffer`. It has no `ctx`, global `fetch` or HTTP
transport. Importing `createFetch` does not grant network access. Filesystem
access, local module imports, and arbitrary daemon RPC are unavailable.

The client inherits the current daemon connection. Batch independent
requests in one script and return only the required fields. `status()` reports
Server health, connections, paths, and Source count. Read business data through
Board, LiveCard, and Source Actions:

```js
const status = await client.status()
return { paths: status.paths, defaultBrowserConnectionId: status.defaultBrowserConnectionId, browsers: status.browsers }
```

RPC methods accept a final `{ timeoutMs?, signal? }` argument. `timeoutMs`
is 1–600000, default 60000, per request; time spent processing a yielded
observation is excluded. Use an AbortSignal for a total export deadline.
Clients need no close call. Abort or early iterator return cancels the request,
but does not undo an Action already executed.

## Script imports

Sources, Widgets, Plugins and their Action handlers can import the host modules
listed above and files inside their own directory. Use ESM with explicit file
extensions. The same rule applies to dynamic imports and symlinks. The daemon
rejects third-party package names and paths through `node_modules`.

```ts
import { format } from "./helpers.ts"
import labels from "./labels.js"
```

The daemon loads each file directly. Use `.js` for JavaScript and `.ts` for
erasable TypeScript. These are the only extensions accepted for entrypoints
and local imports. Type annotations, interfaces and
`import type` work. Avoid enums, parameter properties, JSX and CommonJS.
For static data, export a value from a script such as `labels.js` with
`export default { en: "English" }`. JSON imports are unsupported. The host
reads `source.json` and `widget.json` directly. Module state is shared within
one execution and starts fresh on the next run.

## HTTP requests

In Feed loaders, Widget backends and Plugin Action handlers, use `ctx.fetch`
with the executing manifest's [network rules](source-authoring.md#network-rules).
The host selects the transport for each URL and method. Global `fetch` is unavailable.

`ctx.fetch` accepts the usual Fetch API arguments plus the options below.

```js
const items = await ctx.fetch("https://example.com/items", {
  searchParams: { page: 1 },
  signal: AbortSignal.timeout(30_000),
}).json()
const result = await ctx.fetch("https://example.com/items", {
  method: "POST",
  json: { title: "News" },
}).json()
```

Await the call for a standard `Response`, or chain `.json()`, `.text()` or
`.arrayBuffer()` directly to read the body. Use `.extend()` to reuse defaults.

```js
const api = ctx.fetch.extend({ headers: { Accept: "application/json" }, timeout: 5000 })
const response = await api("https://example.com/items", { throwHttpErrors: false })
return { status: response.status, body: await response.text() }
```

- Each `.extend()` creates an independent fetch function. Headers merge case-insensitively
  in this order: instance defaults, input `Request` headers, then call options.
  Set a header to `null` to delete it. An `undefined` option inherits its default.
- `searchParams` accepts a record, pairs, a query string or `URLSearchParams`.
  Defaults replace matching URL parameters, and call options override defaults.
  Use an array for repeated keys, `null` to delete a key and `undefined` to skip it.
  Unrelated parameters keep their original encoding.
- `json` serializes the request body and sets the JSON content type. Choose
  `json` or `body` and set `method` explicitly when sending a body.
- `timeout` sets the per-attempt timeout in milliseconds (default 10,000).
  Set `timeout: false` to disable this per-attempt limit. Outer execution and
  transport deadlines still apply. Signals from defaults, the input `Request`
  and the call are combined. The first abort cancels the operation, including
  any retry wait, and preserves the original reason.
- `retry` sets the maximum number of additional attempts (0–63). Set `retry: 0`
  to send once. Only GET requests without a body can retry. The default is 1
  for direct, background and tab fetches and 0 for `extension.render`. Each
  attempt counts toward the Feed's limit of 64 requests per execution.
- The host retries HTTP 429, 500, 502, 503 and 504 or a confirmed transient
  network error before a response is delivered. Timeouts, cancellation,
  permission failures, ambiguous browser fetch errors, closed tabs and missing
  selectors stop retries. A failure while reading the body never replays the request.
- For HTTP 429 and 503, the host honors `Retry-After`. If the delay exceeds
  10 seconds or the remaining execution time, the host returns the final HTTP
  response immediately. When automatic Feed collection fails, the next attempt
  waits for both the normal backoff and the server's deadline to expire.
- A custom `fetch` implementation receives one normalized `Request`. It must
  honor `request.signal` and manage its own timeouts and retries. Where direct
  fetch is unavailable, explicitly passing `{ fetch: globalThis.fetch }` throws
  a `TypeError` to prevent accidental use of the browser session.
- Non-2xx responses throw `HTTPError` by default. Use `error.request` for the
  original request and `error.response` for status, headers and a readable copy
  of the body. The SDK reads up to 64 KiB. Above that limit it cancels the
  stream, sets `error.truncated` and omits the body. Use `throwHttpErrors: false`
  to handle the original response stream yourself.
- `error.data` contains parsed JSON for JSON media types, a string for text or
  malformed JSON, or a `Uint8Array` for binary content. Empty, unreadable and
  oversized bodies yield `undefined`. Avoid logging request headers or error
  payloads, which can contain credentials.

`@newsnext/sdk/fetch` exports `createFetch`, `HTTPError`, `TimeoutError`,
`isHTTPError` and `isTimeoutError`.

```js
const { isHTTPError } = await import("@newsnext/sdk/fetch")
try {
  return await ctx.fetch("https://example.com/items").json()
} catch (error) {
  if (isHTTPError(error) && error.response.status === 404) return []
  throw error
}
```

NewsNext routes SDK, Source and native script requests through the same daemon
hostname scheduler across clients and VMs. Defaults are one active request and
one start per rolling 500 ms window per hostname; different hostnames proceed
independently. Retries rejoin the queue, and abort cancels queued or active work.
Read or cancel response bodies to release concurrency. These limits are
owned by the daemon, not independent SDK instances. Built-in `rss:feed` uses
its own native HTTP client without hostname throttling.

For `rss:feed`, pass `params: { url, type }`. Omitting `type` uses the same
dataset as `"auto"`. Auto chooses `timeline` when at least 80% of
entries have publication dates and at least 90% of adjacent pairs among dated
entries are newest first (ties count). Otherwise it chooses `list`. Auto decides
before sorting. Saved subscriptions reuse the choice from their snapshot or
retained history for the same Feed version. Set `timeline`, `ranking`
or `list` explicitly to override it. Each explicit mode has separate history
and can share the same URL fetch.

## Methods

Use `client.module.method({ ...input }, { signal, timeoutMs })`. The second
object is optional. For a call with no input, use `client.status()` or
`client.status({}, { timeoutMs: 5000 })`. A question mark in a signature marks
an optional field. Omit the question mark in the actual call.

Call known methods directly. Use `client.help()` when the method or input is
unclear. It lists the modules and top-level calls available in this context.

| Need                                       | Call                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| Discover methods, kinds and descriptions   | `client.help({ path: "liveCard" })`                                          |
| Check inputs, returns, errors and example  | `client.help({ path: "liveCard.load" })`                                     |
| Inspect available input and output schemas | `client.help({ path: "liveCard.load", schema: true })`                       |
| List Boards                                | `client.board.list()`                                                        |
| List a Board's LiveCards or LiveWidgets    | `client.liveCard.list({ boardId })` or `client.liveWidget.list({ boardId })` |
| Read a LiveCard's configuration            | `client.liveCard.get({ cardId })`                                            |
| Find available Feeds or Widgets            | `client.feed.list()` or `client.widget.list()`                               |
| Read the latest retained items             | `client.history.latest({ boardIds: [boardId], limit: 10 })`                  |
| Read observations on a Board               | `client.history.collected({ boardIds: [boardId], from, to })`                |
| Compare first and last observations        | `client.history.changes({ boardIds: [boardId], from, to })`                  |

Use `list()` to find IDs and `get(...)` to inspect a definition or placement.

- `board.list()` gives `id`, `name`, `color`, `layer`, and ordered `cardIds` and
  `liveWidgetIds`. Pass `cardIds` to `liveCard.readSummaries({ cardIds })` for
  display metadata. Use `board.get({ boardId })` for settings and full placements.
- `source.list()` gives Source identity and qualified `feedIds`. Use
  `source.get({ sourceId })` for all its Feed definitions.
- `feed.list()` gives `id`, optional `name`, `version`, `source` and `metadata`.
  Call `feed.get({ feedId })` before supplying parameters to a Feed.

Built-in methods are enumerable. For example, `Object.keys(client.feed)` lists
the methods available to this caller. A module lookup returns only `name`,
`kind` and `description` for each method. An exact path adds the following fields.

| Field       | Use                                                                                          |
| ----------- | -------------------------------------------------------------------------------------------- |
| `signature` | Read required inputs first, then optional inputs marked with `?`.                            |
| `returns`   | Locate the result fields, including nested items and nullable results.                       |
| `example`   | Run the JavaScript in eval after filling in placeholders.                                    |
| `errors`    | Look up `error.code` for suggested recovery steps. This optional map covers selected errors. |

Use `schema: true` on an exact method for `inputSchema` and, when available,
`outputSchema`. SDK helpers such as `history.changes` and `cache.getMany`
provide an input schema and describe the returned fields in `returns`.

An unknown or unavailable method returns `null` from help. Replace placeholders
such as `"<cardId>"` with IDs from a read. Check `kind` before executing an
example. A mutation changes data and a command can trigger external requests.
Discover [Plugins](plugins.md) with `client.help({ path: "plugins" })`. Custom Widget views
call [instance Actions](widget-authoring.md#livewidget-state-and-actions) through
`widget.actions.execute()`.

Created and updated entities are returned directly. Use `id` for the entity
itself and named IDs for references. For example, pass a Feed's `id` as
`feedId` and a LiveCard's `id` as `cardId`.

```js
const card = await client.liveCard.create({
  boardId,
  feedId: "rss:feed",
  params: { url: "https://example.com/feed.xml" },
})
return await client.liveCard.configure({ cardId: card.id, metadata: { title: ["News"] } })
```

Omit `boardId` in either placement list to include all Boards. Each instance
has a `boardId`. Use `move({ cardId, targetBoardId })` or
`move({ liveWidgetId, targetBoardId })` to change Boards. Use `reorder` within
a Board (`beforeId: null` moves it to the end). For a complete order, use
`liveCard.setOrder` or `liveWidget.setLayouts`. When deleting a Board, specify
`targetBoardId` to transfer all LiveCards and LiveWidgets or `deleteContents: true`
to delete both.

Pass `params` and `metadata` directly to `create` or `configure`. On updates,
omitted fields stay unchanged. Use `null` to reset `params`, `metadata`,
`browserConnectionId` or an individual parameter. Widget creation and resizing
accept `width` and `height` directly.

For example, update one Board field and verify the returned entity:

```js
const matches = (await client.board.list()).filter(board => board.name === "AI")
if (matches.length !== 1) throw new Error("Select a unique Board ID")
const updated = await client.board.update({ boardId: matches[0].id, color: "blue" })
if (updated.color !== "blue") throw new Error("Board color verification failed")
return { id: updated.id, name: updated.name, color: updated.color }
```

Deletes and removals return `{}`. `widgetId` identifies a Widget definition;
`liveWidgetId` identifies one installed instance.

Inspect `NewsNextError.code` before retrying. For `INVALID_PARAMS`, check the
field in the message and use the suggested `client.help({ path, schema: true })`
call to see the method's inputs. `FEED_LOGIN_REQUIRED` carries
`loginUrl`. For `BOARD_NOT_FOUND`, `SOURCE_NOT_FOUND`, `FEED_NOT_FOUND`,
`LIVE_CARD_NOT_FOUND`, `WIDGET_NOT_FOUND` or `LIVE_WIDGET_NOT_FOUND`, list the
corresponding collection again to resolve the ID. Transport failures can also
be process or stream errors.

## Loading data

Use `readSnapshot` when you only need saved data. Use `load` when a refresh is
appropriate. A load can reuse cached data or make network requests.

| Target                | Load or refresh                                     | Read without refreshing                                     |
| --------------------- | --------------------------------------------------- | ----------------------------------------------------------- |
| LiveCard on a Board   | `client.liveCard.load({ cardId })`                  | `client.liveCard.readSnapshot({ cardId })`                  |
| LiveWidget on a Board | `client.liveWidget.load({ liveWidgetId })`          | `client.liveWidget.readSnapshot({ liveWidgetId })`          |
| Standalone Feed       | `client.feed.load({ feedId, params })`              | —                                                           |
| Standalone Widget     | `client.widget.load({ widgetId, cardIds, params })` | `client.widget.readSnapshot({ widgetId, cardIds, params })` |

Use the instance ID to apply a Board item's saved settings. To preview a Feed
or supply different inputs without creating a Board item, use the standalone
call. `feed.load` leaves card history untouched. A LiveCard refresh can update
its snapshot and history. Widget results carry the loader output in `data`.

`load` returns `refreshed: true` when it ran the loader or joined an in-flight
execution. The result can be unchanged or empty. `refreshed: false` means the
call used saved state, including a LiveCard with a missing definition.
`readSnapshot` never executes a loader and every result object has
`refreshed: false`. A failed manual refresh throws. Call `readSnapshot` to
retrieve any previous result.

To test a loader with request traces, call [`client.feed.debug({ feedId, params })`](source-authoring.md#debug-a-source)
or [`client.widget.debug({ widgetId, cardIds, params })`](widget-authoring.md#debug-a-widget).
Both accept installed IDs or absolute paths on the host. Use `client.feed.inspect({ feedId })`
to inspect the expanded definition without running a Feed.

LiveCard data returns the same presentation as `readSummaries`, plus `content` and `refreshed`.
Presentation contains `id`, `inputKey`, `revision`, `definitionStatus`, a small
`feed` identity (`id`, `version`, `source`), and daemon-resolved automatic `metadata`.
`definitionStatus` is `pending`, `available`, or `missing`; full definitions and
parameter schemas are available through `client.feed.get({ feedId })`.
`content` contains `kind`, `items`, normalized `params`, `feedVersion`, and `fetchedAt`,
or is `null` before a compatible successful load. Missing definitions
can retain compatible saved content. Compare daemon `revision` values to reject
out-of-order updates; `inputKey` describes the stored inputs, not normalized content
parameters.

For `liveCard.load`, `liveCard.readSnapshot` and `feed.load`, read
`content.items` when content is available. Each entry has `{ position, value }`. Access
news fields through `entry.value`. Positions start at one and may have gaps
after blocking. Only `kind === "ranking"` describes source ranks. The other
kinds are `list` and `timeline`. Use `content.kind` directly.
Timelines show the newest posts first, with undated entries last. A timeline
card merges up to 50 posts across refreshes by stable ID or URL. Lists and
rankings keep the latest collection in source order. `blockedCount` is present
when the host hid entries.

`status.browsers` lists saved connections, including offline profiles. Each
entry has a stable `id`, a browser, a `connected` flag and an optional `name`.
Use the entry ID for `browserConnectionId` on a LiveCard or LiveWidget.
`status.defaultBrowserConnectionId` identifies the default connection.
Radar uses the connection that opened the panel. Omission during creation
follows the default. Omission during configuration keeps the current choice.
Use `client.liveCard.configure({ cardId, browserConnectionId })` or
`client.liveWidget.configure({ liveWidgetId, browserConnectionId })`.
Set `browserConnectionId` to `null` to follow the default again. Switching keeps the
card's history. An offline connection stays bound. After reinstalling the
extension, relink it in desktop Settings to keep its original connection ID.
Only extension-backed operations use this choice. Direct HTTP remains direct.

LiveCard `defaultMetadata` stores defaults from Radar or OPML. Explicit edits
belong in `metadata`. Each field resolves from explicit edits, loader facts,
card defaults, then Feed defaults for the current parameters. Resetting
edits preserves defaults. Changing or resetting parameters clears card
defaults tied to the previous selection.

For a saved LiveWidget, the daemon resolves the current Board, parameter
overrides and defaults. Use the definition methods for a preview, a data-only
Widget or a test with explicit inputs. Both return `{ data, refreshed, refreshedAt }`.
`readSnapshot` returns `null` if nothing has been saved. A saved `{ data: null, … }`
is a successful loader result. If a background refresh fails, the snapshot
keeps its data and timestamp and includes `refreshError: "WIDGET_REFRESH_FAILED"`
until the next success. Without a saved result the read throws that code.
Running a Widget leaves its Feeds unchanged. See the
[Widget workflow](widget-authoring.md#custom-callbacks) for the result shape,
input scope and reuse rules.

## Cache

The daemon retains JSON values by `namespace` and `key`. Omit `ttlMs` to keep
entries until overwritten; `getMany` omits expired entries.

```js
const values = await client.cache.getOrComputeMany({
  namespace: "widget:example:translations",
  keys: ["content-hash"],
  ttlMs: 86_400_000,
  compute: async missingKeys => Object.fromEntries(missingKeys.map(key => [key, { title: "Translated" }])),
})
return values["content-hash"]
```

Use `getMany` and `putMany` for explicit reads and writes. Include content and
processing version in a key when either should invalidate the result.
`getOrComputeMany` reads, computes missing keys, then writes them. Separate
concurrent callers can compute the same cold key.

## OPML import

Read the file outside eval and serialize its text as a JavaScript string.
For example, with Node.js installed, pipe the generated script through stdin
to keep subscription URLs out of the command line.

```sh
node -e 'const xml = require("node:fs").readFileSync(0, "utf8")
console.log("return await client.board.importOpml(" + JSON.stringify({xml}) + ")")' < subscriptions.opml | newsnext eval
```

For XML already in the script, pass it directly.

```js
const xml = '<opml><body><outline text="News" xmlUrl="https://example.com/rss"/></body></opml>'
return await client.board.importOpml({ xml })
```

The daemon validates OPML, deduplicates feed URLs, and atomically creates a Board
with the [built-in RSS Feed](source-authoring.md#rss-subscriptions). The result is the
created Board with its own `id`. Invalid input or a read-only workspace leaves existing Boards unchanged.
