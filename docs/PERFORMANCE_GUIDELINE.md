# Performance Guideline

Rendering and measurement rules for the Solid Web UI. Keep updates local while
preserving visible behavior.

## Measurement

For animation jank, use the [Web animation guide](WEB_ANIMATION_GUIDELINE.md)
to isolate the first interaction, compare cold and warm runs, and check
the visible motion alongside frame timings. Record cold runs before warming up.

Use the same build mode, browser, board data, viewport, loaded card count and
interaction sequence for comparisons. For warm runs, exercise each case once
before recording. Repeat each comparison and report medians and tail latency
with raw samples. Development diagnostics and production timings are separate
evidence. Bundle size and component mount counts alone do not prove interaction
performance.

Use existing services and the authorization/diagnostic settings in
[AGENTS.md](../AGENTS.md). Separate diagnostic recording overhead from UI timings.
Inspect scripting, layout, paint, long tasks and dropped frames; remove temporary
probes after the audit. Installed `solid-js/skills/reactivity-diagnostics/SKILL.md`
maps diagnostic codes to repairs.

An opt-in diagnostic build (`VITE_NEWSNEXT_DEVTOOLS=1 bun run dev`) exposes Query
Devtools at the bottom-right; normal builds exclude them. Inspect the
existing QueryClient's card, Widget and summary keys, fetching/disabled states and
retained data without enabling inactive queries. The tools are lazy-loaded only
in development and excluded from production. Close the panel before recording
interaction timings.
After changing Devtools dependencies, also run
`bun run --bun apps/web/node_modules/vite/bin/vite.js optimize apps/web --force`.
This checks dependency pre-bundling without starting a service; production builds
exclude the tools and cannot expose their runtime-resolution failures.

Exercise affected paths: initial load, board navigation, Now/Next transitions,
scrolling, search, settings, front/back flips, metadata and parameter editing,
single/global refresh, minute changes, Actions, reorder/drop and Widget resizing.
Restore data changed by an audit. Measure in the browsers affected by the change.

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
- Board cards observe resting list slots for viewport deferral. Cards already
  in the preload range on the first observation reserve their slot until the
  snapshot settles. Cards entering the range later mount their frame immediately
  so fast scrolling keeps the card grid visible. Board readiness and entrance
  animations remain independent of snapshot reads. Hidden details and preview
  dialogs mount on first use and retain their scope for the content's lifetime.
- Keep viewport presence separate from offscreen DOM retention. Retained cards
  keep their content but disable new query work immediately on exit; hidden
  documents disable card refreshes too. Cancel pending image proxy/mark analysis
  transport on exit; keep completed blobs and calibration. Re-entry resumes
  unfinished requests and the normal freshness policy. Cards and Widgets share
  the native IntersectionObserver hook; `retainForMs` controls DOM retention only.
  Both layers activate visible content after scroll restoration and disable
  requests on departure while mounted content finishes the exit animation.
  Entrance never waits for Feed or Widget snapshots. Custom Widget documents
  own their message handlers and SDK bindings for the lifetime of the view
  revision. Host-rendered presets need no iframe bridge.
- Now and Search resolve each LiveCard from its Board placement and a summary
  indexed by instance ID. Build search results within each Board and preserve
  the saved order when sorting the results.
- Measure Now rows once per drag and read the container offset as it scrolls.
  For Widgets, probe each insertion before placing the next item. Retain only
  its index and coordinates. Both layers build a new order when the target changes.
- Read the current Board's placement order and sizes directly for the Widget
  grid. Resolve the Board's LiveCards on demand for Widgets that use them.
  Display metadata changes preserve the active document and query identity.
- LiveCard and LiveWidget snapshots remain at full opacity during refresh. Board
  entrance already animates the card; do not add a second content fade that
  delays readable news while WebKit is compositing the entrance.
- Mounted card headers and virtualized rows load small inline images eagerly.
  Give header and inline entity icons high fetch priority so even cached icons
  can load during slow Feed refreshes. Keep thumbnails and item marks at low
  priority. Unbounded icon lists retain lazy loading.
  Follow [image geometry and visibility rules](DESIGN_GUIDELINE.md#images-and-inline-content);
  inline and identity icons retain their reserved geometry. Marks resolve intrinsic
  width once, then retain it through proxy retries and failures; keep row heights
  bounded by the shared title clamp.
- Custom Widget iframe identity changes on a view revision, while geometry/data
  changes retain the frame. Host messages capture a complete reactive payload;
  custom content remains sandboxed and never receives native session credentials.
  Defer custom document mounting until the Widget first becomes active and visible;
  observe the stationary grid slot so the entrance transform cannot delay loading.
  Retain the frame on later exits. Widgets without a data pipeline send an empty
  ready payload and do not request snapshots or evaluations.

## Data and requests

The daemon publishes full snapshots for Board changes and smaller updates for
settings-only changes. Successful Web Workspace Actions also carry the committed
snapshot in their HTTP response so the caller can apply it before continuing.
Use the same revision checks for responses and events. Reconcile only the
changed data in the Solid store. Apply settings updates in revision order and
fetch a full snapshot if a revision was missed. Each event stream starts with a
snapshot read after subscribing, followed by queued events. An event stream that
stops delivering heartbeats reconnects and receives a new snapshot.

Start the daemon identity request alongside Web module loading. Give startup
and visible LiveCard and LiveWidget snapshot reads high fetch priority. If the first event
stream opens late, reuse in-flight refreshes while revalidating existing data.
After an interruption or page restoration, resync from the new stream.

Each same-origin Web tab uses one WebSocket for daemon events, LiveCard
summaries, snapshots, refreshes and read-status lookups. Use its initial state
for startup. Start an HTTP `app.state` read after 120 ms if the handshake is
slow. Cancel that read if the stream delivers the initial state first.
Cross-origin pages and failed upgrades keep HTTP and SSE. Each read has its own
ID and cancellation signal. Resolve completed reads independently and reject
outstanding calls on disconnect. Fall back to HTTP only before sending a
request. A cancelled request keeps its slot until the daemon acknowledges it.
Reconnect with the current active card IDs and revalidate queries.

Read mounted items independently across Feeds. Batch up to 200 IDs per Feed.
Cancel a batch once all its rows leave or receive committed marks. Cache both
confirmed read and unread item IDs in the bounded client cache. Committed marks
supersede lookups, and reconnection clears both kinds of entries. Give HTTP
fallback lookups low priority to leave room for visible content.

Derive watches from active card queries, including shared previews. Send full
updates for watched cards and presentation summaries for other cards. A newer
summary marks a retained view stale so it can hydrate again on entry. Skip
echoes of a load to its own stream. When the caller supplies a matching
SHA-256 digest, omit the items array and return all remaining fields together.
Associate the digest with the original array by weak reference.

WebSocket messages negotiate per-message deflate without context takeover.
Web RPC and Widget responses negotiate gzip. Both compress JSON from 4 KiB.
Keep SSE frames independently flushable. A Web SSE stream has an ephemeral
`X-NewsNext-Stream` ID that the caller echoes on HTTP `liveCard.load` requests
to suppress its own duplicate events. The stream ID never grants access.
Native Settings streams skip card contents.

For a Board drag, send the moved ID and its destination anchor. For a Widget
resize, send only the dimensions the gesture changed. The daemon applies both
to the latest Board inside the workspace transaction. Discard a local preview
when another update changes the order or dimensions used to measure it.
For a full order or batch of Widget layouts, validate the IDs once against
the saved layer before writing. Each ID must occur exactly once.

TanStack Solid Query owns remote data. Cache one full result at `["card", cardId]`,
read the saved snapshot before fresh content, retain it on refresh failure, and
reject late responses using the daemon-issued view revision. Keep presentation
and content consistent; do not merge individual fields from different revisions.
Missing definitions retain compatible saved content and pause refresh. Snapshot reads and summaries may display expired saved content;
Feed identity, version and normalized parameters must still match. Feed request
reuse retains its freshness checks. The existing viewport lifecycle gates full
card reads; do not add a shared frontend queue that makes snapshots wait behind
refreshes. Board titles and search share one batched read-only summary cache for
all saved cards, without loading full items or executing Sources. Pin each SQLite
read snapshot with its view revision. All summary batches share one such snapshot.
Keep writes and WAL checkpoints outside the lock that orders view revisions.
Background card events update summaries and existing full queries. They must not create
full content queries for cards that have never been opened. Full reads and summaries
use the same daemon presentation. Read full Feed definitions only when card
details first mount, sharing the definition query by Feed identity. Keep definition
queries and parameter drafts inside the retained details owner; closed cards must
not create disabled definition entries. Draft previews use their supplied schema
without a definition query. Board/search must
not resolve every Source for their initial presentation. Catalog changes invalidate
that shared summary query; do not keep a second partial-refresh path.
Item-only revision changes must not recompute search presentation. Query owns
request deduplication and cancellation; pass its AbortSignal through Actions to HTTP. The daemon owns database, script and
network scheduling. Shared Feed/Widget execution survives individual caller
cancellation and stops when its final caller leaves. Keep rendering
identity within keyed owners, not global identity caches.

Item previews use one `ItemPreviewProvider` per application root (and per isolated
playground root). LiveCard links and sandboxed Widget links submit an existing
entry and anchor to that host. The host owns one hover surface, one expanded
dialog, image activation, carousel/navigation state, read marking and ranking
requests. It also owns one Widget message dispatcher and one set of document
dismissal listeners. Native rows pass existing entries to the host. A custom
Widget builds an object-to-path index once per displayed snapshot, on the
first call to `previewLink`. Hover sends only the reference and link geometry.
The Web host validates the selected item once and caches it by object identity.
At display time, read the optional source title and icon independently.
History rows can carry LiveCard overrides alongside the title.
Selecting a link does not enumerate queries or load article data. Open previews switch entries
and anchor geometry in place, retaining their DOM without replaying presence.
Replacing a pending trigger while closed retains the exiting surface's content
until the next hover actually opens.
The host retains a 300ms instant-reopen deadline after normal hover closure,
without a timer or another owner. Explicit dismissal and lifecycle invalidation
clear it, including while the hover is already closed.
Switching sources aborts ranking work and invalidates late results. Source
disposal releases its geometry, callbacks and item references. Preserve focus
restoration, source theme, IME handling and explicit-open read semantics.

Panels use `displayQuery` with accessor options for explicit loading, retained
content and error UI. It subscribes to TanStack's synchronous QueryObserver
results in the existing QueryClient, preserving field-level updates and request
deduplication, polling, focus and cancellation policy. Do not route panel rendering
through a suspending async `.data` read. A changed query key must not reuse the
previous request's completion or error state before observer options apply.
Disabling, switching or removing the final enabled observer aborts pending HTTP,
even while disabled observers retain their cached content. An active preview still
sharing the query prevents cancellation. Test with actual constrained HTTP
connections: independent mocked Actions cannot expose abandoned refreshes or image
requests blocking a newly visible card's snapshot.

LiveCards and Widgets use `useLiveData` with one active query per execution key.
Read the snapshot and refresh under the same cancellation signal. Keep the
Widget display cache passive across code revisions. Match `widget.changed` by
definition ID and resolved inputs before requesting a snapshot. Equivalent
placements share that read. If a refresh is in flight, let it finish and share
one follow-up read among the active views. A Widget without a visible trigger
still reads saved results and supports manual refresh.

Widgets retain displayed results through parameter/scope/revision changes and
failed refreshes, but never carry data to another Widget definition. Prefer the
newer result when memory and persisted snapshots describe the current inputs.
Keep the display snapshot key stable across data-code revisions, scoped by Widget,
card scope and parameters. Execution keys still include the revision. Successful
executions update the snapshot cache, so remounts retain the latest result while
saved data is revalidated. Delayed, missing or failed snapshot reads must not
erase that result. A cold snapshot read remains loading until it settles; only
a confirmed absence may render an empty state.
Transient catalog/connection failures retain mounted content and report their
error locally; successful catalog updates still remove deleted definitions.
Keep widget data outside grid readiness so visible Widgets can mount before their
data queries activate. Read reactive inputs before parse-only exception handling.
Capture scalar effect dependencies directly, and snapshot mutable records only
where the imperative consumer needs them.

## Validation

Follow [project validation](../AGENTS.md#commands-and-validation). DOM tests cover
node/focus and draft retention. Check layout, frame time and drag behavior in
the target browser.
