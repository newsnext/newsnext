# Widget host

For [Widget authoring](../skills/newsnext-sdk/references/widget-authoring.md), see the SDK skill.
The host follows the [Board design](DESIGN_GUIDELINE.md),
[mounting rules](PERFORMANCE_GUIDELINE.md#reactive-ownership) and
[snapshot rules](PERFORMANCE_GUIDELINE.md#data-and-requests).

## Definition and instance ownership

- A Widget owns its backend modules, optional private `source.json` and
  instance Actions. Reserve `assets/` for public view files. Serve the
  declared icon and public `view.js` module directly. Keep backend files private.
- Only backend calls can resolve bare Feed IDs. Use the Widget directory
  selected by the host. Keep private Feed permissions, credentials and
  cache identity separate from the Widget and all other Sources.
- Identify shared computations by inputs, including the extension binding
  and dependencies of loaded Feeds. Use the same extension for scheduled runs,
  frame data requests, instance Actions and nested Feed calls. Instance
  metadata overrides such as title and icon have no effect on data identity
  or scheduled runs.
  Instance storage is keyed by `liveWidgetId`.
- Use `liveWidget.readSnapshot` and `liveWidget.load` for saved placements.
  Resolve the Widget, Board, card scope and overrides from one Workspace read.
  Use `widgets.readSnapshot` and `widgets.data` for explicit definition inputs.
  Both paths share the loader, in-flight work and persisted results.
- Resolve Board rules from the placement's current Board and fixed selections
  from the Workspace's LiveCard IDs. Use the resolved `cards` parameter for
  implicit History queries, snapshot keys and notifications, falling back to
  the Board when that parameter is absent. Keep other selections independent
  and watch their resolved IDs for data changes. Standalone requests supply
  the available card IDs explicitly.
- Read the catalog with `daemon.getWidgets`. Custom entries return the same
  root-relative path over HTTP and the SDK. Validate the path against the
  Widget ID and resolve it using the selected daemon origin. Retain the last
  valid catalog on disconnect or a failed refresh.
- Gallery previews have no `liveWidgetId`. Use the normal visibility and
  snapshot rules, return empty instance reads and reject storage changes and
  instance Actions until the placement exists.
- `widgets.preview` returns the local Web URL for a definition with a view.
  Lazy-load the workbench at `/widget-preview/<widgetId>` on the daemon Web
  entrypoint. Keep it outside the Board layout and its navigation effects.
  Serve the app document for direct visits and reloads. Reserve `/widgets/`
  for sandbox documents and assets.
  Reuse the gallery card, including its sandbox and LiveCard renderer. Disable
  the live query while a sample is selected and keep sample results outside
  the query cache. For custom views, measure mount to frame readiness and
  readiness to the first layout message. These intervals exclude later
  refreshes and do not measure browser paint.

## Scheduling and snapshots

- Resolve each scheduled occurrence in its configured timezone, including DST
  transitions. Coalesce card changes on the one-second scheduler tick. A change
  during execution queues one follow-up run. At startup compare the watched
  cards with the [stored revision](../AGENTS.md#runtime-and-data-boundaries).
- Limit background work to four active targets and drain it before closing
  the database. Share the Feed loader's input processing and network policy
  while keeping Widget credentials separate.
- Save one raw result per input set. Publish `widget.changed` after a successful
  write. Send the definition ID and an opaque hint for the sorted card IDs,
  resolved parameters and browser binding. Never use the hint for cache lookup
  or authorization.
  Views read snapshots on entry, matching updates and reconnect. The host selects
  `view.query` or passes the complete result to the preset.
- A failed scheduled or data-change run also publishes `widget.changed`. Retain
  `WIDGET_REFRESH_FAILED` until the next success. Show the failure alongside
  saved content and offer manual refresh. Without a saved result, return the
  error from the snapshot read.

## Sandbox and state

Custom views declare `view.entry` as `view.js`. Serve the host's static
`widgets/element.html` at `/widgets/<id>/index.html`. Fingerprint the view module
and public asset paths, sizes and modification times for remounts. Keep view
revisions independent of loader results. Bundle Lit and the frame bridge in
`/widgets/lit.js`, outside the Board entry graph. Keep the optional `ui.js`,
`state.js`, `word-cloud.js` and `line-chart.js` modules linked to that runtime and their public types in
`/widgets/newsnext.d.ts`. Use [Light DOM](../skills/newsnext-sdk/references/widget-authoring.md#lit-views)
inside each sandbox without native credentials.

The only host-rendered Widget preset is `live-card`. Its `view.type` applies to
every placement and defaults to `list`. Sort the current items by publication
time only for `timeline`. Keep the Widget snapshot and entry positions intact.

Treat a word cloud as a regular custom view. Let its loader choose the rows and
its view supply localized labels. The `nn-word-cloud` element owns measurement,
layout, cancellation, caching and accessible output within its document.

Keep reusable Lit elements independent of host components, SDK data models and
the Widget bridge. The item preview's lazy ranking adapter selects the last
24 hours and supplies points and labels to `nn-line-chart`. Custom Widgets can
import the same chart without loading the preview or ranking logic.

Once the Widget root connects, it registers its listeners and posts
`newsnext.widget.ready` (version 1). The host verifies the sender and sends the
current theme and data. Subsequent theme changes send only
`newsnext.widget.theme`. Keep the document mounted, validate the theme name and
change only theme classes on the root. Generate `/widgets/themes.css` from the
shared UI palette, spacing and corner tokens with `assets:generate` and verify
it with `assets:check`.

Use the Lit `FrameController` for host messages, link previews and size reporting.
Bind frame listeners on connection and release them on disconnect. Deliver the
inactive transition once so the view can pause its work. Keep the layout
measurable until the first active, non-loading render, then keep it visible
through refreshes. Reveal content from `hostUpdated()` because `updateComplete`
also resolves for skipped updates. Measure on mount and resume, then observe
changes. Filling views report zero so the iframe follows the panel height.

The host owns scrolling and the shared status layer. Catch synchronous Lit
update failures at the Widget root, including updates caused by local state.
Report the failure to the host and clear it on a successful active render.

Bind `/api/widget` calls to the mounted frame. Derive iframe Action types and
daemon permissions from `widgetQueryActions`. Keep other placements' loader calls
out of Widget views and backends. For
[instance Actions](../skills/newsnext-sdk/references/widget-authoring.md#livewidget-state-and-actions),
verify the placement and declared function. Commit storage changes only on success
with a matching revision. Include SQLite state keyed by `liveWidgetId` in Board
backups and delete it in the same transaction as the placement.

## Preview dispatch

Register each frame's source window with the [shared preview host](PERFORMANCE_GUIDELINE.md#data-and-requests).
For [item preview links](../skills/newsnext-sdk/references/widget-authoring.md#standard-item-preview-links),
validate the sender, link bounds, displayed snapshot revision, reference and
canonical HTTP(S) URL before resolving the entry. Reject stale or malformed
messages without showing a placeholder.

Cancel pending intent when the pointer leaves. Scroll, frame reload, visibility
changes and unmount dismiss previews. Frame blur alone can mean focus moved to
the host preview for an expansion click. Preserve that focus on late link-leave
messages and let the shared host handle window blur.
