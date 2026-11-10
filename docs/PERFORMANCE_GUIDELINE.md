# Performance Guideline

Rendering and measurement rules for the Solid Web UI. Keep updates local while
preserving visible behavior.

## Measurement

Use the same build mode, browser, board data, viewport, loaded card count and
interaction sequence for comparisons. Warm up each case, repeat it, and report
medians and tail latency with raw samples. Development diagnostics and production
timings are separate evidence. Bundle size and component mount counts alone do
not prove interaction performance.

Use existing services and the authorization/diagnostic settings in
[AGENTS.md](../AGENTS.md). Separate diagnostic recording overhead from UI timings.
Inspect scripting, layout, paint, long tasks and dropped frames; remove temporary
probes after the audit. Installed `solid-js/skills/reactivity-diagnostics/SKILL.md`
maps diagnostic codes to repairs.

Exercise affected paths: initial load, board navigation, Now/Next transitions,
scrolling, search, settings, front/back flips, metadata and parameter editing,
single/global refresh, minute changes, Actions, reorder/drop and Widget resizing.
Restore data changed by an audit. Measure desktop WKWebView separately from
Chromium; browser results do not establish native playback behavior.

## Reactive ownership

- Components initialize once. Read changing values in JSX, memos or an effect's
  compute function. Pass accessor inputs to hooks; use stable context objects
  with getters. Store writes belong in event handlers or effect application.
- Derive values with memos to avoid relaying state one flush later through effects.
  Use writable derived signals for drafts that reset on a changed external input.
  Explicit one-time initialization reads use `untrack`.
- Keep each card's result and presentation below its stable keyed identity.
  Board appearance, drag motion, scroll progress and layout changes must retain
  card content, its DOM nodes, and unfinished edits.
- Use keyed `For` for replacement/reordered records. Read keyed item accessors in
  JSX or memos. Virtual rows preserve DOM identity by item key, including focus.
  Pass the committed scroll element, and measure against the real container.
- Deliver virtual-list resize updates through animation frames. Writing row
  positions and list height inside ResizeObserver delivery can feed WebKit's
  resize loop and defer notifications to later paints.
- The shared minute clock only changes at a minute boundary. Subscribe in leaf
  text components; focus/visibility events within a minute must not invalidate
  every timeline.
- Refs run before insertion. Defer geometry, scrollbar detection and subscriptions
  until the settled/effect phase, and return cleanup for observers and handlers.
- Board cards observe resting list slots for viewport deferral. Animated entrance
  positions must not delay content mounting. Hidden details and preview dialogs
  mount on first use and retain their scope for the content's lifetime.
- LiveCard snapshots appear at full opacity as soon as they arrive. Board
  entrance already animates the card; do not add a second content fade that
  delays readable news while WebKit is compositing the entrance.
- Mounted card headers and virtualized rows load small inline images eagerly;
  their owners already defer mounting. Unbounded icon lists retain lazy loading.
  Follow [image geometry and visibility rules](DESIGN_GUIDELINE.md#images-and-inline-content);
  inline and identity icons retain their reserved geometry. Marks resolve intrinsic
  width once, then retain it through proxy retries and failures; keep row heights
  bounded by the shared title clamp.
- Custom Widget iframe identity changes on a view revision, while geometry/data
  changes retain the frame. Host messages capture a complete reactive payload;
  custom content remains sandboxed and never receives native session credentials.

## Data and requests

The daemon publishes full snapshots for Board changes and smaller updates for
settings-only changes. Reconcile only the changed data in the Solid store.
Apply settings updates in revision order and fetch a full snapshot if a revision
was missed. After reconnecting, refresh again if a pending read started before
the stream connected.

TanStack Solid Query owns remote data. Cache one full result at `["card", cardId]`,
read the saved snapshot before fresh content, retain it on refresh failure, and
merge late responses without replacing newer state. Keep descriptor, metadata
and items consistent. Missing definitions retain compatible saved content and
pause refresh. Bound full card reads to six concurrent requests and cancel queued
work when its query is aborted. Search uses batched summaries. Keep rendering
identity within keyed owners, not global identity caches.

Panels use `displayQuery` for explicit loading, retained content and error UI.
Async `.data` reads on disabled queries have no value to resolve; keep
them outside grid readiness so visible Widgets can mount before their data
queries activate. Read reactive inputs before parse-only exception handling.
Capture scalar effect dependencies directly, and snapshot mutable records only
where the imperative consumer needs them.

## Validation

Follow [project validation](../AGENTS.md#commands-and-validation). DOM tests cover
node/focus and draft retention; target-browser or native checks establish layout,
frame time, drag behavior and WebView playback.
