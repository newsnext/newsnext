# Performance Guideline

Canonical reference for Solid 2 rendering performance in the daemon-hosted Web
app. Preserve the same visible behavior while keeping updates local.

## Measurement

Use the same build mode, browser, board data, viewport, loaded card count and
interaction sequence for comparisons. Warm up each case, repeat it, and report
medians and tail latency with raw samples. Development diagnostics and production
timings are separate evidence. Bundle size and component mount counts alone do
not prove interaction performance.

Use the existing user-started Vite/daemon services. Solid's development plugin
keeps runtime checks enabled; full performance tracks are opt-in as described in
`AGENTS.md`. Separate their recording overhead from ordinary UI timings. The installed
`solid-js/skills/reactivity-diagnostics/SKILL.md` explains their repair. Inspect
browser performance traces for scripting, layout, paint, long tasks and dropped
frames. Remove temporary probes after an audit. Browser automation and native
launches require the explicit authorization described in `AGENTS.md`.

Exercise affected paths: initial load, board navigation, Now/Next transitions,
scrolling, search, settings, front/back flips, metadata and parameter editing,
single/global refresh, minute changes, Actions, reorder/drop and Widget resizing.
Restore data changed by an audit. Measure desktop WKWebView separately from
Chromium; browser results do not establish native playback behavior.

## Reactive ownership

- Components initialize once. Read changing values in JSX, memos or an effect's
  compute function. Pass accessor inputs to hooks; use stable context objects
  with getters. Store writes belong in event handlers or effect application.
- Derive values with memos instead of effects that relay state one flush later.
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
- Mounted card headers and virtualized news rows load their small inline images
  eagerly. Their owners already defer mounting; browser image lazy loading adds
  another visibility-dependent wait during card entrance. Full preview pictures
  and unbounded icon lists retain lazy loading.
- Inline images reserve both dimensions before loading and contain their pixels
  within that slot. Entity labels and information allocation do not depend on
  image load events; network completion must not rewrap titles or resize rows.
- Custom Widget iframe identity changes on a view revision, while geometry/data
  changes retain the frame. Host messages capture a complete reactive payload;
  custom content remains sandboxed and never receives native session credentials.

## Data and requests

The revisioned application-state client owns authoritative state and optimistic
patches with rollback. The Solid store mirrors cloned snapshots and reconciles
records; never let adoption mutate the server or rollback snapshot. Reject older
revisions, including during SSE reconnection.

TanStack Solid Query owns remote data. Cache one full result at `["card", cardId]`,
read the saved snapshot before fresh content, retain it on refresh failure, and
merge late responses without replacing newer state. Keep descriptor, metadata
and items consistent. Missing definitions retain compatible saved content and
pause refresh. Bound full card reads to six concurrent requests and cancel queued
work when its query is aborted. Search uses batched summaries rather than full
content reads. Do not introduce global identity caches to influence rendering.

Panels use `displayQuery` for explicit loading, retained content and error UI.
Native async `.data` reads on disabled queries have no value to resolve; keep
them outside grid readiness so visible Widgets can mount before their data
queries activate. Read reactive inputs before parse-only exception handling.
Capture scalar effect dependencies directly, and snapshot mutable records only
where the imperative consumer needs them.

## Validation

Run `bun run lint`, `bun run typecheck`, `bun run test` and relevant production
builds. Verify node/focus and draft retention with DOM tests, then inspect actual
interaction and layout in the requested target. Static checks and happy-dom do
not prove browser layout, frame time, drag behavior or native WebView playback.
