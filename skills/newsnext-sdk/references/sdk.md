# SDK

The SDK is built into NewsNext. Run scripts with `newsnext eval` or use it in
Sources, Widgets and [Plugins](plugins.md). The host supplies the SDK.

History has its own [reference](history.md); Feed requests belong to the
[Feed workflow](source-authoring.md#test-requests).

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
transport. Importing `createFetch` does not grant network access. To test
website requests, [run a Feed](source-authoring.md#test-requests) with
`client.run()`. Filesystem access, local module imports, and arbitrary daemon RPC are unavailable.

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

## Actions

Call `client.actions.<domain>.<method>(input, options)`. Common reads:

| Need                            | Call                                              |
| ------------------------------- | ------------------------------------------------- |
| List Boards                     | `client.actions.board.list()`                     |
| List a Board's LiveCards        | `client.actions.board.listLiveCards({ boardId })` |
| Read a LiveCard's configuration | `client.actions.liveCard.get({ cardId })`         |
| Find available Feeds            | `client.actions.feed.list()`                      |

Call known Actions directly. To check an optional dependency, use
`await client.actions.has("words.count")`. The client builds method proxies
on demand, so checking for a property cannot tell you whether it is installed.
Filter discovery by Action name prefix before returning schemas:

```js
return (await client.actions.list({ prefix: "liveCard." })).map(({ name, description, kind }) => ({ name, description, kind }))
```

Then inspect only the selected Action's `inputSchema` and `outputSchema`:

```js
return (await client.actions.list({ name: "liveCard.configure" }))[0]
```

Discovery returns built-in and [Plugin Actions](plugins.md) available to the caller.
Plugin descriptors include `pluginId`. Filter by
`name` or `prefix`. Unmatched filters return an empty list.
`client.actions.board.list()` calls the same operation as
`client.actions.execute("board.list")`. Custom Widget views can also call
[instance Actions](widget-authoring.md#livewidget-state-and-actions) through
`widget.actions.execute()`.

For example, update one Board field and verify the returned entity:

```js
const matches = (await client.actions.board.list()).filter(board => board.name === "AI")
if (matches.length !== 1) throw new Error("Select a unique Board ID")
const updated = await client.actions.board.update({ boardId: matches[0].id, color: "blue" })
if (updated.color !== "blue") throw new Error("Board color verification failed")
return { id: updated.id, name: updated.name, color: updated.color }
```

Deletes and removals return `{}`. `widgetId` identifies a Widget definition;
`liveWidgetId` identifies one installed instance.

Inspect `NewsNextError.code` before retrying. `FEED_LOGIN_REQUIRED` carries
`loginUrl`; `FEED_NOT_FOUND` indicates an unavailable Feed. Transport failures
can also be process or stream errors.

## LiveCard and LiveWidget data

Choose a read that matches the task:

| Need                                              | Call                                                         |
| ------------------------------------------------- | ------------------------------------------------------------ |
| Saved LiveCard data without a refresh             | `client.actions.liveCard.readSnapshot({ cardId })`           |
| Refresh a LiveCard                                | `client.actions.liveCard.load({ cardId })`                   |
| Read a saved LiveWidget's snapshot                | `client.actions.liveWidget.readSnapshot({ liveWidgetId })`   |
| Refresh a saved LiveWidget                        | `client.actions.liveWidget.load({ liveWidgetId })`           |
| Run a Widget without installing it                | `client.widgets.data({ widgetId, cardIds, params })`         |
| Read a Widget's saved result without executing it | `client.widgets.readSnapshot({ widgetId, cardIds, params })` |

LiveCard data returns the same presentation as `readSummaries`, plus `content`.
Presentation contains `cardId`, `inputKey`, `revision`, `definitionStatus`, a small
`feed` identity (`id`, `version`, `source`), and daemon-resolved automatic `metadata`.
`definitionStatus` is `pending`, `available`, or `missing`; full definitions and
parameter schemas are obtained through `client.actions.feed.list()` / `feed.get()`.
`content` contains `kind`, `items`, normalized `params`, `feedVersion`, and `fetchedAt`,
or is `null` before a compatible successful load. Missing definitions
can retain compatible saved content. Compare daemon `revision` values to reject
out-of-order updates; `inputKey` describes the stored inputs, not normalized content
parameters.

For `liveCard.load` and `liveCard.readSnapshot`, read `content.items`. For
`feed.load`, read `result.items`. Each entry has `{ position, value }`. Access
news fields through `entry.value`. Positions start at one and may have gaps
after blocking. Only `kind === "ranking"` describes source ranks. The other
kinds are `list` and `timeline`. Use `content.kind` or `result.kind` directly.
Timelines show the newest posts first, with undated entries last. A timeline
card merges up to 50 posts across refreshes by stable ID or URL. Lists and
rankings keep the latest collection in source order. `blockedCount` is present
when the host hid entries.
`client.run()` inspects normalized Source output, so `data` contains NewsItems
directly.

`status.browsers` lists saved connections, including offline profiles. Each
entry has a stable `id`, a browser, a `connected` flag and an optional `name`.
Use the entry ID for `browserConnectionId` on a LiveCard or LiveWidget.
`status.defaultBrowserConnectionId` identifies the default connection.
Radar uses the connection that opened the panel. Omission during creation
follows the default. Omission during configuration keeps the current choice.
Use `client.actions.liveCard.configure({ cardId, browserConnectionId, patch: {} })` or
`client.actions.liveWidget.configure({ liveWidgetId, browserConnectionId, patch: {} })`.
Set `browserConnectionId` to `null` to follow the default again. Switching keeps the
card's history. An offline connection stays bound. After reinstalling the
extension, relink it in desktop Settings to keep its original connection ID.
Only extension-backed operations use this choice. Direct HTTP remains direct.

LiveCard `metadata` stores defaults from Radar or OPML. Explicit edits belong
in `patch.metadata`. Each field resolves from explicit edits, loader facts,
card defaults, then Feed defaults for the current parameters. Resetting
edits preserves defaults. Changing or resetting parameters clears card
defaults tied to the previous selection.

For a saved LiveWidget, the daemon resolves the current Board, parameter
overrides and defaults. Use the definition methods for a preview, a data-only
Widget or a test with explicit inputs. Both return `{ data, refreshedAt, errors }`.
`readSnapshot` includes stale data and returns `null` when no matching result
exists. A background failure without a saved result raises `WIDGET_REFRESH_FAILED`.
Running a Widget leaves its Feeds unchanged. See the
[Widget workflow](widget-authoring.md#custom-callbacks) for the result shape,
input scope and reuse rules.

## Cache

The daemon retains JSON values by `namespace` and `key`. Omit `ttlMs` to keep
entries until overwritten; `getMany` omits expired entries.

```js
const values = await client.cache.getOrComputeMany(
  { namespace: "widget:example:translations", keys: ["content-hash"], ttlMs: 86_400_000 },
  async missingKeys => Object.fromEntries(missingKeys.map(key => [key, { title: "Translated" }])),
)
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
console.log("return await client.actions.board.importOpml(" + JSON.stringify({xml}) + ")")' < subscriptions.opml | newsnext eval
```

For XML already in the script, pass it directly.

```js
const xml = '<opml><body><outline text="News" xmlUrl="https://example.com/rss"/></body></opml>'
return await client.actions.board.importOpml({ xml })
```

The daemon validates OPML, deduplicates feed URLs, and atomically creates a Board
with the [built-in RSS Feed](source-authoring.md#rss-subscriptions). The result includes
`boardId` and `board`. Invalid input or a read-only workspace leaves existing Boards unchanged.

## Request diagnostics

`client.run({ feedId: "example:feed", debug: true })` returns `fetches` with stage,
browser ID, queue/header/total durations, status and consumed bytes. Failed runs
expose `error.diagnostics`. Bodies, credentials and query values are omitted.
The local browser HTTP transport carries binary bodies directly; Native Messaging
only authenticates its session.
