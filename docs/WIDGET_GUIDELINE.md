# Widget guideline

A Widget combines optional `data` and `view`. `on` declares when its Data refreshes.
At least one of `data` and `view` is required. `on` describes Data refresh only
and requires `data`; view-only Widgets must omit `on`. Data runs in the daemon;
views run in the Web host. A LiveWidget places a renderable Widget on a Board with its own
parameters, data scope and layout. Data-only Widgets need no Board placement.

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
  "data": {
    "queries": { "news": { "type": "latest", "window": "24h" } },
    "run": "data.mjs"
  },
  "view": { "preset": "word-cloud", "query": "words" }
}
```

Capabilities are explicit. A custom view uses `view: { "entry": "index.html" }`;
a script uses `data.run`. Files alone never enable capabilities. View-only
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
  a running task result in one subsequent execution.
- `manual: {}` documents manual support. Manual execution is always available,
  including when `on` is `{}`. It bypasses completed-result reuse.

Intervals use positive integer `s`, `m`, `h` or `d`, from ten seconds to 365 days.
Unplaced background Widgets use parameter defaults and the trigger's explicit
card scope; history queries may also declare explicit scopes. Placed Widgets use
their saved parameters and scope. Identical targets share execution. Background
work is bounded to four active targets and drains before database shutdown.

Queries materialize first; an optional `data.run` function then receives
`{ client, signal, queries, params, cardIds, widgetId, event: { name } }` and returns
a JSON object replacing the named query results. Execution has a 55-second budget
and a 16 MiB result limit. Entry paths and symlinks must remain inside the definition.

The daemon saves successful results and publishes `widget.changed`. Views read
saved snapshots on entry and after update/reconnect. Keep existing results readable
through pending or failed refreshes, and prefer the newest result for the current
inputs. Never carry data across Widget definitions. Visible requests reuse results
for up to 60 seconds (bounded by the configured interval), provided script and file
dependencies are unchanged. Manual, schedule and data-change events recompute.
Cancellation of one caller must not stop shared work needed by another caller.

## View and shell

The host owns title, refresh button/state, drag, layout, parameter editing,
connection/error treatment and scrolling. Views must not repeat this shell.
Widget sizes use half-LiveCard grid units; default footprint is `2×2`.
Each Widget serves one primary function; larger sizes show more of that function.

Custom views use `/widgets/newsnext.js` and `/widgets/newsnext.css`. Their HTML
and assets are served from `/widgets/<id>/...` in sandboxed frames without native
credentials. Custom frames mount on first active visibility and retain identity
through later exits; only a view revision remounts them. Documents use transparent
backgrounds, natural heights, no viewport heights and no internal scrolling.

- Views send `newsnext.widget.ready` after installing listeners.
- The host sends `newsnext.widget.data` with status, stale flag, queries, params,
  layout, widgetId and liveWidgetId; it resends the latest payload after load.
- Views send `newsnext.widget.status` (`message: null` clears) for empty/malformed
  results. The host renders status once in its shared bottom layer.
- Views send `newsnext.widget.size` for natural content height.
- `@newsnext/sdk/widget` forwards supported SDK calls through `/api/widget`.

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

### Source-link previews

Custom views opt an original-item link into LiveCard previews with
`<a href="https://example.com/article" data-newsnext-preview="Original item title">Source</a>`.
The shared view runtime delegates pointer and keyboard focus intent, sending only
an HTTP(S) URL, original title and link rectangle to the host. Ordinary navigation
is preserved. The host validates the issuing iframe and bounded geometry, reads
an exact URL match from history within the placement's card scope, and renders
the existing LiveCard hover preview and expanded dialog in the main document.
Hover does not mark an item read; opening the expanded dialog does. Leaving a
link cancels pending intent, and scroll, frame reload, visibility changes and
unmount dismiss the host preview. Frames never receive native capabilities.
