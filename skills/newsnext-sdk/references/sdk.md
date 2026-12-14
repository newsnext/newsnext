# SDK

The SDK is built into NewsNext. Run scripts with `newsnext eval` or use it in
Sources, Actions and Widgets; no standalone Node or Cloudflare Worker SDK is provided.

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

The injected `client` inherits the current daemon connection. Batch independent
requests in one script and return only the required fields. `status()` reports
Server health, connections, paths, and Source count. Read business data through
Board, LiveCard, and Source Actions:

```js
const status = await client.status()
return { paths: status.paths, selectedBrowserId: status.selectedBrowserId, browsers: status.browsers }
```

RPC methods accept a final `{ timeoutMs?, signal? }` argument. `timeoutMs`
is 1–600000, default 60000, per request; time spent processing a yielded
observation is excluded. Use an AbortSignal for a total export deadline.
Clients need no close call. Abort or early iterator return cancels the request,
but does not undo an Action already executed.

`client.fetch` is a ky instance using the selected browser's fetch implementation:

```js
const items = await client.fetch.get("https://example.com/items", {
  searchParams: { page: 1 },
  signal: AbortSignal.timeout(30_000),
}).json()
const result = await client.fetch.post("https://example.com/items", {
  json: { title: "News" },
}).json()
```

It shares HTTP defaults with `context.fetch`: 10 seconds per attempt, three
retries for eligible GET failures, and HTTP errors reject. Use standard ky
options (`timeout`, `retry`, `signal`, hooks and `.extend()`); each attempt sends
one browser request. Responses are standard `Response` objects, including binary
bodies. `@newsnext/sdk/fetch` exports `createFetch` for native/custom fetch
implementations, plus ky's HTTP and timeout error helpers.

NewsNext routes SDK, Source and native script requests through the same daemon
hostname scheduler across clients and VMs. Defaults are one active request and
one start per rolling 500 ms window per hostname; different hostnames proceed
independently. Retries rejoin the queue, and abort cancels queued or active work.
Read or cancel response bodies to release concurrency. These limits are
owned by the daemon, not independent SDK instances. Built-in `rss:feed` uses
its own native HTTP client without hostname throttling.

## Actions

Call `client.actions.<domain>.<method>(input, options)`. Common reads:

| Need                            | Call                                              |
| ------------------------------- | ------------------------------------------------- |
| List Boards                     | `client.actions.board.list()`                     |
| List a Board's LiveCards        | `client.actions.board.listLiveCards({ boardId })` |
| Read a LiveCard's configuration | `client.actions.liveCard.get({ cardId })`         |
| Find available Feeds            | `client.actions.feed.list()`                      |

Known Actions can be called directly. For other operations, filter discovery by
Action name prefix before returning schemas:

```js
return (await client.actions.list({ prefix: "liveCard." })).map(({ name, description, kind }) => ({ name, description, kind }))
```

Then inspect only the selected Action's `inputSchema` and `outputSchema`:

```js
return (await client.actions.list({ name: "liveCard.configure" }))[0]
```

Omit filters to discover all Actions; unmatched filters return an empty list.
Empty-input Actions may omit input. `actions.execute(name, input, options)` uses
the same contracts. Local Actions and plugins have their own
[discovery methods](plugins.md#run-installed-actions).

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
| Refresh a LiveCard                                | `client.liveCards.data({ cardId })`                          |
| Run a Widget without installing it                | `client.widgets.data({ widgetId, cardIds, params })`         |
| Read a Widget's saved result without executing it | `client.widgets.readSnapshot({ widgetId, cardIds, params })` |

LiveCard data returns the same presentation as `readSummaries`, plus `content`.
Presentation contains `cardId`, `inputKey`, `revision`, `definitionStatus`, a small
`feed` identity (`id`, `version`, `source`), and daemon-resolved automatic `metadata`.
`definitionStatus` is `pending`, `available`, or `missing`; full definitions and
parameter schemas are obtained through `client.actions.feed.list()` / `feed.get()`.
`content` contains `items`, normalized `params`, `feedVersion`, and `fetchedAt`,
or is `null` before a compatible successful load. Missing definitions
can retain compatible saved content. Compare daemon `revision` values to reject
out-of-order updates; `inputKey` describes the stored inputs, not normalized content
parameters. Refreshing uses the selected browser for browser capabilities.

`initialMetadata` holds automatic creation defaults, such as Radar discoveries
or OPML titles. Explicit user settings belong in `patch.metadata`. Display
fields resolve from overrides, loader metadata, initial metadata, then Feed
defaults. Resetting metadata preserves parameters; changing or resetting
parameters clears initial metadata tied to the previous parameter values.

LiveWidget data returns `{ queries, refreshedAt, errors }`; named queries may
hold arbitrary JSON. `cardIds` explicitly selects input LiveCards. No Board
placement or view is required, and running a Widget does not refresh its
Feeds. `readSnapshot` returns the latest matching result, including stale data,
or `null`. See the [Widget workflow](widget-authoring.md#data) for its reuse rules.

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
`getOrComputeMany` reads, computes missing keys, then writes them; separate
concurrent callers can compute the same cold key.

## OPML import

```js
return await client.actions.board.importOpml({
  xml: await (await import("node:fs/promises")).readFile("/absolute/path/subscriptions.opml", "utf8"),
})
```

The daemon validates OPML, deduplicates feed URLs, and atomically creates a Board
with RSS LiveCards. The result includes `boardId` and `board`; the configuration
must provide `rss:feed`. Invalid input, a missing Feed, or a read-only workspace
leaves existing Boards unchanged.

## Browser page access and diagnostics

`client.browser.openLogin(url)` opens a login tab in the selected browser profile.
`client.browser.readPage({ url, selectors: [{ select: "article h2", all: true }] })`
reads bounded text/attributes/HTML from one already open exact-URL tab, returning
`{ url, title, values, truncated }`. Missing, duplicate or navigated tabs fail;
this API does not navigate or accept executable code.

`client.run({ feedId: "example:feed", debug: true })` returns `fetches` with stage,
browser ID, queue/header/total durations, status and consumed bytes. Failed runs
expose `error.diagnostics`. Bodies, credentials and query values are omitted.
The local browser HTTP transport carries binary bodies directly; Native Messaging
only authenticates its session.
