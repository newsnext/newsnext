# Widget host

For [Widget authoring](../skills/newsnext-sdk/references/widget-authoring.md), see the SDK skill.
The host follows the [Board design](DESIGN_GUIDELINE.md),
[mounting rules](PERFORMANCE_GUIDELINE.md#reactive-ownership) and
[snapshot rules](PERFORMANCE_GUIDELINE.md#data-and-requests).

## Definition and instance ownership

- A Widget owns its backend modules, optional private `source.json` and
  instance Actions. Reserve `assets/` for public view files. Serve the
  declared icon and HTML entry directly. Do not serve backend files.
- Only backend calls can resolve bare Feed IDs. Use the Widget directory
  selected by the host. Keep private Feed permissions, credentials and
  cache identity separate from the Widget and all other Sources.
- Identify shared computations by inputs, including the extension binding
  and dependencies of loaded Feeds. Use the same extension for scheduled runs,
  frame data requests, instance Actions and nested Feed calls. Instance
  metadata overrides (including icon and live-card presentation) have no
  effect on data identity or scheduled runs.
  Instance storage is keyed by `liveWidgetId`.
- Use `liveWidget.readSnapshot` and `liveWidget.load` for saved placements.
  Resolve the Widget, Board, card scope and overrides from one Workspace read.
  Use `widgets.readSnapshot` and `widgets.data` for explicit definition inputs.
  Both paths share the loader, in-flight work and persisted results.
- Gallery previews have no `liveWidgetId`. Use the normal visibility and
  snapshot rules, return empty instance reads and reject storage changes and
  instance Actions until the placement exists.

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

Serve custom frames from `/widgets/<id>/...` without native credentials. Follow
the [view protocol](../skills/newsnext-sdk/references/widget-authoring.md#custom-html-views).
Keep the layout measurable until the first non-loading render, then reveal it
and keep it visible through later refreshes. Render status once in the shared
bottom layer. A fill request follows the panel height across resizes.

The injected bridge sends `newsnext.widget.theme.ready`. Reply with
`newsnext.widget.theme` (version 1) and the container's theme name. Resend on
frame load and container color changes, including edit previews. Theme updates
must preserve the frame and avoid resending data. Validate the name and change
only the theme classes on the document root. Generate `/widgets/themes.css`
from the shared UI palette, spacing and corner tokens with `assets:generate`
and verify it with `assets:check`.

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
