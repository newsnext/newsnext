# Widget guideline

A Widget combines optional `loader` and `view`. `on` declares when its Data refreshes.
At least one of `loader` and `view` is required. `on` describes Data refresh only
and requires `loader`; view-only Widgets must omit `on`. Data runs in the daemon;
views run in the Web host. A LiveWidget places a renderable Widget on a Board with its own
parameters, local state and layout. Data-only Widgets need no Board placement.

## Definition

Definitions live in `widgets/<id>/widget.json`, either in runtime configuration
or a local plugin. The directory name is `widgetId`; a placed view has a separate
`liveWidgetId`. Authoring fields are defined by the SDK's generated Widget schema.

```json
{
  "title": "News keywords",
  "on": {
    "visible": { "interval": "5m" },
    "data_changed": {},
    "manual": {}
  },
  "loader": {
    "type": "custom",
    "queries": { "news": { "type": "latest", "window": "24h" } },
    "load": "./data.mjs#load"
  },
  "view": { "preset": "word-cloud", "query": "words" }
}
```

Capabilities are explicit. A custom view uses `view: { "entry": "index.html" }`;
a script uses `loader.load`. Files alone never enable capabilities. View-only
Widgets skip snapshot and evaluation requests, and manage their own local clocks,
animations and interactions. Data-only Widgets are listed in the full daemon
catalog but excluded from Board view selection.

## Events and execution

The flow is **event → data execution → persisted result → view update**.
`on` may combine these triggers:

- `visible: { interval?: "5m" }`: execute on visible entry/focus when stale,
  then at the requested interval. Leaving the viewport or hiding the document
  pauses requests. For Widgets with Data, omitted `on` defaults to visible refresh and manual execution.
- `schedule: [{ cron: "0 * * * *", timezone: "Asia/Shanghai" }]`: run at the
  start of every local hour. Use standard five-field cron (minute, hour, day of
  month, month, weekday), including ranges, lists and steps. Timezone is required.
  Seconds, inline timezone prefixes and `@every`/other aliases are not accepted.
  The daemon computes the next wall-clock occurrence, including timezone/DST
  transitions; it does not replay missed runs after shutdown.
- `data_changed: { cards?: ["card-id"] }`: run after retained LiveCard data changes.
  Omitted cards follow the placement's scope and explicit manifest history-query
  scopes. Events are coalesced on the scheduler's one-second tick; changes during
  a running task result in one subsequent execution. At daemon startup, a watched
  card with a committed change newer than the Widget's last successful run
  schedules a refresh. Multiple missed changes need only one run.
- `manual: {}` documents manual support. Manual execution is always available,
  including when `on` is `{}`. It bypasses completed-result reuse.

Intervals use positive integer `s`, `m`, `h` or `d`, from ten seconds to 365 days.
Unplaced background Widgets use parameter defaults and the trigger's explicit
card scope; history queries may also declare explicit scopes. Placed Widgets use
their saved parameters and scope. Identical targets share execution. Background
work is bounded to four active targets and drains before database shutdown.

A Widget declares one loader using the [Source authoring contract](SOURCE_GUIDELINE.md).
The daemon shares parameter normalization, template compilation, named module
exports, network enforcement and browser credentials with Feed execution.
Credentials have a separate Widget scope. Use `network: []` (the default) for
local computation. Use `ctx.fetch(ctx.resolveUrl("/path"))` for a declared host.
Loader references stay inside the Widget. Plugin Widgets may import helpers
from their owning plugin.

JSON, HTML and RSS loaders share the [Feed input options](SOURCE_GUIDELINE.md#structured-loaders)
and can select [local commands](SOURCE_GUIDELINE.md#local-commands)
with `loader.exec: [command, ...args]` in place of `loader.url`. The same parser reads stdout or the HTTP body.
All three formats also accept `request(params, ctx)` returning a `Response`.
Choose one of `url`, `exec` and `request`. Only `url` accepts `query` and `fetchOptions`.
Custom loaders can call `ctx.exec`. Both use root-level `exec` rules. Views cannot execute commands directly. Automatic
refreshes and instance actions use the same declared permissions.

- `history` materializes `loader.queries` into named results without a script.
- `custom` materializes optional queries before calling `load(params, ctx)`.
  The context adds `client`, `queries`, `widgetId` and `event.name`
  to the Source context. The return value becomes `data`.
- `json` and `html` project arbitrary named fields. An `items` selector
  produces `data.items`. Standard Feed extraction works with any view.
- `rss` returns a Feed result. LiveCard presets accept bare NewsItems
  or History envelopes and validate them before rendering.

Execution has a 55-second budget
and a 16 MiB result limit. Entry paths and symlinks must remain inside the definition.

The daemon saves successful results and publishes `widget.changed`. Views read
saved snapshots on entry and after update/reconnect. Keep existing results readable
through pending or failed refreshes, and prefer the newest result for the current
inputs. Never carry data across Widget definitions. Visible requests reuse results
for up to 60 seconds (bounded by the configured interval), provided script and file
dependencies are unchanged. Manual, schedule and data-change events recompute.
A failed scheduled or data-change run publishes `widget.changed` and marks the
affected snapshot with `WIDGET_REFRESH_FAILED` until the next successful run.
The host shows the failure alongside any saved content and offers manual refresh
for Widgets with Data. Without saved content the snapshot read reports the error.
Cancellation of one caller must not stop shared work needed by another caller.

## View and shell

The host owns title, refresh button/state, drag, layout, parameter editing,
connection/error treatment and scrolling. Views must not repeat this shell.
`view.width` and `view.height` use half-LiveCard grid units; default footprint is `2×2`.
Each Widget serves one primary function; larger sizes show more of that function.

Custom views use `/widgets/newsnext.js` and `/widgets/newsnext.css`. Their HTML
and assets are served from `/widgets/<id>/...` in sandboxed frames without native
credentials. Custom frames mount on first active visibility and retain identity
through later exits; only a view revision remounts them. Documents use transparent
backgrounds, natural heights, no viewport heights and no internal scrolling.
The host scroll container owns the 16px custom-view content padding. Custom iframes are block
elements with zero margin; documents and their content roots must not add outer
margin or padding. Spacing within content belongs to the view.
An injected theme bridge announces `newsnext.widget.theme.ready`. The host replies
with `newsnext.widget.theme` (version 1, `theme: "purple"`), using the same theme
name as the container. It resends on frame load and container color changes,
including edit previews. Theme updates never
resend data or remount the frame. The bridge validates the theme name and replaces
only theme classes on the document root. `/widgets/themes.css` provides all nine
`--color-theme-100` through `--color-theme-900` shades from the shared UI class
definitions and the UI package's Tailwind palette, generated and checked by
`assets:generate` / `assets:check`. `newsnext.css` derives `--accent`, `--accent-wash`
and chart colors. Use these tokens
for primary colors; never hardcode a separate view theme. Semantic status colors
may remain distinct. The embedding element's `color-scheme` supplies the frame's
light/dark preference; the bridge does not maintain another appearance setting.

- Views send `newsnext.widget.ready` after installing listeners.
- The host sends `newsnext.widget.data` with status, stale flag, active flag, data, params,
  layout, widgetId and liveWidgetId; it resends the latest payload after load.
  When `active` is false, pause local timers and animation and release held notes.
  Resume on activation while preserving any user pause.
  Layout is required and uses integer half-card spans (width ≥2, height ≥1).
  Managed views reject missing or invalid layouts instead of estimating spans.
- Views send `newsnext.widget.status` (`message: null` clears) for empty/malformed
  results. The host renders status once in its shared bottom layer.
- Views send `newsnext.widget.size` for natural content height. With `fill: true`,
  height zero keeps the iframe at 100% of the host panel. The view follows
  panel resizes without storing a pixel height from the initial layout.
- Managed views keep their layout measurable but reveal content only after
  the first non-loading render. Later refreshes stay visible.
- On narrow screens the board scrolls horizontally at fixed Widget widths
  (400, 612 or 824 CSS pixels). For browser emulation, use the display’s native
  pixel ratio to check sandbox rendering and touch targets.
- `@newsnext/sdk/widget` forwards supported SDK calls through `/api/widget`.

## LiveWidget state and Actions

The daemon stores raw loader results once per input set. The host selects a
named field with `view.query` or passes the whole value to the preset.
Placement settings use `patch.params` and `patch.metadata`. Interactive
state lives in SQLite, keyed by `liveWidgetId`, and travels with Board
backups. Removing an instance deletes its storage in the same transaction.

The host binds calls to the mounted iframe. The daemon checks the placement,
resolves the declared Action and commits its storage changes only on success
with a matching revision. See the [authoring reference](../skills/newsnext-sdk/references/widget-authoring.md#livewidget-state-and-actions)
for the view API, permissions and an example.

## Authoring and validation

Run checkout commands from the app:

```sh
bun run cli widget create news-keywords --preset word-cloud
bun run cli widget validate news-keywords
bun run cli eval 'return await client.widgets.data({ widgetId: "news-keywords", cardIds: [] })'
```

Presets are `live-card`, `data-only`, `word-cloud`, `custom`, and `view-only`.
Validation checks files and declarations without executing data. Use the SDK
[authoring reference](../skills/newsnext-sdk/references/widget-authoring.md) for
query/output formats and explicit Board installation. UI and lifecycle rules live
in [design](DESIGN_GUIDELINE.md) and [performance](PERFORMANCE_GUIDELINE.md).

### Standard item preview links

Custom views use the shared `previewLink(query, index, label?)` component supplied
by `createView`. It returns a normal anchor backed by the existing LiveCard hover
preview and expanded dialog; views do not implement overlays or fetch preview data.
LiveCard and Widget entries share one app-wide preview host and the same entry
normalizer. Each Widget registers only its iframe adapter; it owns no hover or
modal instance. The host routes sandbox messages by the registered source window.

```js
import { createView } from "/widgets/newsnext.js"

createView({
  root: document.getElementById("root"),
  render({ root, data, previewLink }) {
    const list = document.createElement("ul")
    for (const [index] of (data?.feed?.items ?? []).entries()) {
      const row = document.createElement("li")
      row.append(previewLink("feed", index)) // optional third argument: source label
      list.append(row)
    }
    root.replaceChildren(list)
  },
})
```

The reference addresses `data[query].items[index]` in the **current displayed
snapshot**. Each entry is `{ value: NewsItem, metadata?: FeedMetadata, feedId?: string }`.
History query results already use this envelope. Data scripts may return bare
NewsItems or preserve these envelopes; the daemon materializes each item exactly
once, retaining envelope metadata. Custom data scripts preserve the
original item, including its content, in an ordinary named query. The query name
is authored, not reserved. Aggregate reports can emit a separate `previews` query
and reuse each entry from many citations; never copy bodies into DOM attributes
or every citation. Keep the existing 16 MiB Widget result limit.

The equivalent declarative contract is
`<a href="https://example.com/article" data-newsnext-preview="feed:0">Source</a>`.
Query names are nonblank and at most 128 characters; indices are zero-based
integers from 0 to 9999. The final colon separates query and index. The exported
`createPreviewLink(query, index, entry, label?)` and `bindLinkPreviews(root, getRevision)` support
manual runtimes; managed views should use `previewLink`. `createView` returns
`dispose()` to remove its listeners and resize observer on explicit teardown.

The view runtime delegates pointer and keyboard focus intent through one listener
set per root. Messages carry the reference, snapshot `refreshedAt` as `revision`,
HTTP(S) URL and link rectangle only. Manual bindings supply
`() => currentPayload.refreshedAt ?? 0` as `getRevision`.
The host validates the issuing iframe, bounds, revision, reference and canonical URL, then
normalizes the selected entry once and reuses it with weak caching. Item lookup
is direct: no enumeration, History search, pagination, Feed execution or website
fetch occurs during hover. Preview DOM mounts on first use; images activate only
while the preview or expanded dialog is open. Normal click navigation is preserved.

Missing, malformed or stale references do not open a preview. There is no temporary
title or loading indicator. Replacing the data snapshot dismisses pending and open
previews, preventing old indices from displaying another article. Hover does not
mark read; opening the expanded dialog does. Leaving a link cancels pending intent;
scroll, frame reload, visibility changes and unmount dismiss the host preview.
Frame blur alone does not dismiss it: clicking the host preview transfers focus
out of the iframe before the expansion click. The shared host handles window
blur and document visibility; late link-leave messages preserve a focused preview.
Frames never receive native capabilities.
