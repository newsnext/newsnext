# NewsNext CLI SDK

Run JavaScript with `newsnext eval`. The script is an async function body with
a preconfigured `client` variable. Return a value to print it as JSON; an
undefined return prints nothing:

```sh
newsnext eval '
const status = await client.status()
return status.browsers.length
'
```

Load modules with `await import(...)`.

See `newsnext eval --help` for input and timeout options.
Use `newsnext eval --pretty` when reading a nested return value in a terminal;
the default return format is compact JSON.

## Installation

Install the CLI from **Settings → Connections** in NewsNext, then check the
connection:

```sh
newsnext status
```

Install the agent skill with `newsnext install-skill`. It links `newsnext-sdk`
into both `~/.agents/skills` and `~/.claude/skills`.
Pass a skills directory to link only there.

Use `newsnext install-skill --force` to replace conflicting links.
Read `newsnext skill` for the agent guide. In this repository, use
`bun run cli <args>` from `app` for development and verification.

## Client

Clients hold no persistent process and need no close call. Each request owns
its process; early iterator return or an AbortSignal terminates it. Unix
cancellation also terminates its process group. Each `eval` starts a fresh
runtime: JavaScript variables do not persist between invocations.

`timeoutMs` is 1–600000, default 60000, per daemon request. Time spent
processing a yielded observation is excluded. Exports have no fixed total timeout;
use AbortSignal for a total deadline. Killing a request does not undo an Action
already sent to the daemon.

## OPML import

Import an OPML file through the same Action used by the UI:

```ts
return await client.actions.board.importOpml({
  xml: await Bun.file("/absolute/path/subscriptions.opml").text(),
})
```

The daemon parses and validates the XML, deduplicates feed URLs, and creates one
Board with RSS LiveCards atomically. The result includes `boardId` and `board`.
The configuration must provide the `rss:feed` Feed. An invalid document, missing
Feed, or read-only workspace leaves existing Boards unchanged.

## Local capabilities and plugins

Each capability can be installed without a plugin. Place Actions in
`~/.config/newsnext/actions/<action-id>/`, Insights in
`~/.config/newsnext/insights/<insight-id>/`, and Sources in
`~/.config/newsnext/sources/`. Sources accept `<source-id>.json`, `.js`, `.mjs`,
or `<source-id>/index.js` / `index.mjs`. JavaScript requires Bun 1.4.4+;
modules load directly without a build step. Relative imports and installed npm
dependencies use Bun resolution; `@newsnext/sdk/source` imports resolve to
the host's built-in library. Insight and Action modules can import
`@newsnext/sdk/analytics` from the bundled host without installing the SDK. Author-owned `.js` files are ES modules.
The development CLI uses
`newsnext.dev` instead. `NEWSNEXT_ACTIONS_PATH` and `NEWSNEXT_SOURCES_PATH`
override their respective directories.

An independent Action directory contains `action.json` and `index.mjs` in the
same format used inside a plugin. Use the generated
[Action manifest schema](schemas/action.json) for its accepted fields. Run it
by ID through the SDK, or by path:

```ts
const actions = await client.localActions.list()
const result = await client.localActions.execute("greet", { name: "Ada" })
```

```sh
newsnext eval 'return await client.localActions.list()'
newsnext eval 'return await client.localActions.runDirectory("/absolute/path/actions/greet", { name: "Ada" })'
```

### Plugin bundles

Place each plugin in `~/.config/newsnext/plugins/<plugin-id>/` (or
`~/.config/newsnext.dev/plugins/<plugin-id>/` with the development CLI).
`NEWSNEXT_PLUGINS_PATH` overrides the plugins directory. A plugin needs a
`plugin.json` matching the generated [Plugin manifest schema](schemas/plugin.json):

```json
{
  "name": "Example"
}
```

The loader discovers capabilities by convention. A plugin can contain any
nonempty combination of `actions/<action-name>/`, `insights/<insight-id>/`, and
`sources/` using the same JSON/JavaScript Source formats. Adding one does not
require editing `plugin.json`.
Each Action owns its metadata and module. For `greet`, add
`actions/greet/action.json`:

```json
{
  "description": "Return a greeting",
  "inputSchema": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"], "additionalProperties": false },
  "outputSchema": { "type": "object", "properties": { "message": { "type": "string" } }, "required": ["message"], "additionalProperties": false }
}
```

Insight files use their existing format under `insights/<insight-id>/`. A plugin
bundles the same formats used by standalone capabilities. Feed priority is
standalone local Source, then plugin Source. A higher
priority Source replaces the whole lower priority Source; removing it
restores the next available definition. Local Feed changes reload live.

`actions/greet/index.mjs`:

```js
export default async function greet({ name }, { client, signal }) {
  return { message: `Hello, ${name}` }
}
```

The local daemon supplies the SDK client to Actions that use it. Input and
output are checked against the Action's own schemas.

The SDK lists and invokes plugins through the local daemon:

```ts
const packages = await client.plugins.list()
const actions = await client.plugins.actions()
const result = await client.plugins.execute("example.greet", { name: "Ada" })
```

Plugin IDs and Action names use letters, digits, underscores, and hyphens.
Action names are qualified as `<plugin-id>.<action-name>`. Inputs and outputs
must match their JSON schemas. The plugin module is trusted local code; it
receives the SDK client and an AbortSignal as its second argument. The manifest
and module are loaded on each call, so edits to `plugin.json` or Action modules
take effect without restarting the daemon. Invalid plugins are omitted from
`plugins.list()` and `plugins.actions()`; execution errors are returned with code `PLUGIN_FAILED`.

## Work efficiently

- Batch independent awaits in one `eval` and return IDs needed by later calls.
  Each invocation starts a Go CLI process; JavaScript executes in the daemon's Worker runtime.
- Keep the action sequence and its verification in one script: resolve IDs,
  mutate, assert on the returned entity, then return the final state.
- Query the smallest scope needed: one `liveCard.get` instead of `board.get`,
  or `liveWidget.list` instead of one `board.listLiveWidgets` per Board.
- If an Action fails, inspect `NewsNextError.code` before retrying.
- Quote `eval` scripts with single quotes and use double quotes inside
  the JavaScript. Prefer stdin (`newsnext eval < script.js`) for long scripts.

## LiveCard and LiveWidget data

LiveCards may have optional `initialMetadata`: automatic defaults generated at
creation, such as Radar discoveries or OPML titles. Pass it to `liveCard.create`
or each card in `board.create`. Keep explicit user settings in `patch.metadata`.
Presentation resolves each field from user overrides, then loader metadata,
then initial metadata, then Feed defaults. Initial metadata is persisted with
the card independently of result caches. Resetting metadata removes only user
overrides; changing or resetting query parameters clears initial metadata tied
to the old query.

```ts
const card = await client.liveCards.data({ cardId: "saved-card-id" })
const widget = await client.liveWidgets.data({
  insightId: "digest",
  cardIds: ["saved-card-id"],
  params: { limit: 20 },
})
const cachedWidget = await client.liveWidgets.readSnapshot({
  insightId: "digest",
  cardIds: ["saved-card-id"],
  params: { limit: 20 },
})
return {
  cardItemCount: card.snapshot?.result.items.length ?? 0,
  widgetQueries: Object.keys(widget.queries),
  cached: cachedWidget !== null,
}
```

LiveCard data loads the saved Feed in the daemon through the application-selected
browser when browser capabilities are needed. Both `liveCards.data` and
`actions.liveCard.readSnapshot` return `{ definition, snapshot, checkedAt }`, matching
the state in `liveCard.changed` events. The snapshot contains `result`, `params`,
`fetchedAt`, `loadedAt`, and `fetchProtected`, or is `null` before a successful load.
If the Source is unavailable, `definition` is `null` and a compatible snapshot
remains readable. The first successful browser connection is used automatically; Settings →
Connections can switch it. `client.status().selectedBrowserId` reports the choice.
Cards have no browser binding or takeover Action. Their `historyScopeId` preserves
history across browser changes. Configuration is available through
`client.actions.liveCard.get`; snapshot/history reads do not require a browser.
LiveWidget data returns `{ queries, refreshedAt, errors }`, supports arbitrary
named JSON results, and needs neither a Board placement nor a view. `cardIds` is
an explicit input scope; refreshing a LiveWidget does not refresh its Feeds.
`liveWidgets.readSnapshot` returns the latest matching result or `null` without
running the Insight data pipeline.

## Cache

The daemon stores reusable JSON values in a separate SQLite cache database.
Entries are scoped by `namespace` and `key`. Omit `ttlMs` to keep an entry until
it is overwritten; expired entries are omitted by `getMany` and pruned on later
writes. Insight result snapshots use the same store with a 60-second freshness
window, while `liveWidgets.readSnapshot` can still read a stale result.

```ts
const values = await client.cache.getOrComputeMany(
  { namespace: "widget:example:translations", keys: ["content-hash"], ttlMs: 86_400_000 },
  async missingKeys => Object.fromEntries(missingKeys.map(key => [key, { title: "Translated" }])),
)
const entries = await client.cache.getMany({ namespace: "widget:example:translations", keys: ["content-hash"] })
return { value: values["content-hash"], expiresAt: entries["content-hash"]?.expiresAt }
```

`getOrComputeMany` performs a read, computes missing keys, then writes them;
separate concurrent callers can compute the same cold key. Insight data requests
for the same resolved scope are coalesced before the script runs.

## History

Search the latest retained value for each URL without reconstructing observations:

```ts
const latest = await client.history.latest({
  keyword: "agent", // Optional title substring.
  boardIds: ["saved-board-id"],
  limit: 50,
})

const page = await client.history.search({
  keyword: "Jev",
  searchIn: "fullText",
  boardIds: ["saved-board-id"],
  cardIds: ["additional-card-id"],
  from: "2026-09-01T00:00:00Z",
  to: "2026-09-30T23:59:59.999Z",
  limit: 50,
})
return {
  latestCount: latest.items.length,
  searchCount: page.items.length,
  nextCursor: page.nextCursor ?? null,
}
```

`history.latest()` returns newest retained items and accepts an optional title keyword.
It supports the same Board/LiveCard scopes, time bounds, ordering, deduplication, and
pagination as search. Use `history.search()` when the keyword is required or
`searchIn: "fullText"` is needed.

`boardIds` select the Boards' current Now Layer LiveCards and `cardIds` add explicit
LiveCards; duplicate cards are searched once. Omitting both searches every configured
LiveCard. Both time bounds are inclusive and filter item `publishedAt`; items without a
publication time do not match a bounded search. `searchIn` defaults to `title`; use
`fullText` to search every textual value in the retained item, including its title,
summary, and body fields. Results default to newest first and URL deduplication. Pass
`nextCursor` back as `cursor` while `hasMore` is true.

```ts
const datasets = await client.history.datasets({ feedId: "weibo:hot-search" })
const candidates = datasets.filter(dataset => dataset.params.type === "search")
const dataset = candidates.length === 1 ? candidates[0] : undefined
if (!dataset) throw new Error("Select a dataset by history scope and Feed version")

const titles = new Set()
for await (const snapshot of client.history.export({
  datasetId: dataset.id,
  from: "2026-09-08T00:00:00+08:00",
  to: "2026-09-08T23:59:59.999+08:00",
})) {
  for (const item of snapshot.items) {
    if (typeof item.value.title === "string") titles.add(item.value.title)
  }
}
return { datasetId: dataset.id, uniqueTitleCount: titles.size }
```

- Metadata: `datasets(filter)` collects all pages; `datasetPage(query)`
  exposes explicit `cursor` / `limit` pagination. Filters are `historyScopeId`,
  `sourceId`, `feedId` (full qualified ID), and `feedVersion`.
- Observations: `observations(query)` returns one metadata page with
  completeness diagnostics; `get(datasetId, observedAt)` returns one exact
  reconstructed observation; `compare(query)` returns additions, missing items,
  edits and movements, together with completeness diagnostics.
- `export(query)` yields full observations in ascending order through one CLI
  process. It throws on incomplete/missing data; any records yielded before an
  error are only a partial export. Finish iteration successfully before treating
  an analysis as complete.

All methods accept a final `{ timeoutMs?, signal? }` argument. Times accept safe,
nonnegative Unix milliseconds, Date objects, YYYY-MM-DD (midnight UTC), or RFC 3339
with an explicit timezone. Both range bounds are inclusive. Page limits are 1–250.
An omitted export upper bound is fixed from the dataset's latest timestamp on the
first page. Exports are not transactional snapshots: late/backfilled observations
can still change earlier intervals. Dataset discovery is also a live listing.

Observation items contain `identity: { sourceId, url }`, `position` and `value`.
Positions represent retained list order. Do not treat ranking as a numeric heat
score, or count repeated appearances as distinct topics.

## Feed execution, fetch and Actions

```ts
const result = await client.run({
  feedId: "weibo:hot-search",
  params: { type: "search" },
})
return { execution: result.execution, itemCount: result.data.length }
```

Feed callbacks and Actions execute in the daemon. `ctx.fetch`, request rules and
automatic secrets use the browser chosen in Settings → Connections. All callers,
including Radar previews, use that choice. Radar page inspection runs in the
issuing extension. New connections do not replace a connected choice. Disconnect
falls back to the earliest remaining connected browser. Local callbacks may
replace `ctx.fetch` with native Bun fetch. Ordinary Actions do not require browser
connections. Workspace data is owned by the daemon and shared by Web clients.
`run` accepts a registered Feed, or `{ sourceId, source, feedId, params?,
debug?, useSourceSecrets? }` for an in-memory source. Source JSON is not read
from a path by the SDK. `fetch` accepts the Feed `context.fetch` request shape
(URL, method, header pairs, string body or JSON, search params, retry limit,
redirect, credentials, and per-attempt timeout) and shares its timeout, GET retry
policy, and hostname queue. HTTP errors reject and the response carries the final
URL. The daemon validates requests; the browser owns cookies for browser-backed requests.

All Action contracts live in `@newsnext/sdk/actions`; the daemon binds its
handlers to these same schemas. Use `client.actions.<domain>.<method>(input, options)`
for statically typed names, inputs, and results. Empty-input Actions can omit input
when no per-call options are needed. `actions.execute(name, input, options)` also
uses the static contract. `actions.list()` remains available for runtime diagnostics;
it is not required before calling an Action. Actions are callable through both the
CLI and Web UI. Mutating Actions require the same user authorization as terminal
commands. `NewsNextError.code` preserves structured daemon/browser errors.
`FEED_LOGIN_REQUIRED` errors also carry `loginUrl`; Feed lookup errors retain
`FEED_NOT_FOUND`, `PROVIDER_NOT_FOUND`, or `INVALID_FORMAT`.
Other transport failures may also be native process or stream errors.

### Updating an existing Board

Resolve the name (names are not unique), update only the requested field, and
verify it. The example changes the AI Board to blue:

```ts
const matches = (await client.actions.board.list()).filter(board => board.name === "AI")
const board = matches.length === 1 ? matches[0] : undefined
if (!board) throw new Error("Expected one AI Board; select a Board ID")
const boardId = board.id

const updated = await client.actions.board.update({ boardId, color: "blue" })
if (updated.color !== "blue") throw new Error("Board color verification failed")
return { boardId, name: updated.name, color: updated.color }
```

The same typed client exposes `card`, `source`, `nowLayer`, `nextLayer`,
`application`, `developer`, and daemon status and log Actions. `ActionName`,
`ActionInput<Name>`, and `ActionResult<Name>` are also exported by the SDK root.
All Actions are exposed, though dynamic data such as Insight snapshots may still
have an `unknown` result type. Browser-dependent operations require a connected
extension; Feed resolution and execution run in the daemon; only browser environment operations are delegated to the extension.

## Web and widget clients

The Web application calls the daemon over HTTP. LiveWidget iframes use
`@newsnext/sdk/widget` through the Web host's SDK bridge. The extension only
provides browser environment operations and renders the daemon's popup iframe.

## Insight authoring

When authoring an Insight rather than only querying its data, read
[insight-authoring.md](insight-authoring.md): it covers the manifest, views, data
producers, parameters, and validation without additional files.

## Package boundaries

Public SDK entrypoints are the root client, `/runtime` (injected transport),
`/widget` (Insight iframe client), `/actions`, `/actions/client`, `/models`,
`/schemas`, `/source`, and `/analytics`. Use `/widget` explicitly in custom
Insight pages. Feed authors import `SourceConfig`, `FeedConfig` and Loader
types from `@newsnext/sdk/source`.

The SDK does not expose Source compilation, executable catalogs, local Worker
bridges, Native Messaging or internal UI events. Those belong to the private
Feed engine, internal contracts and daemon. Public clients request execution
through Actions; they do not embed the execution engine.
