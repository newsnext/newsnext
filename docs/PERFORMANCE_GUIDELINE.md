# Performance Guideline

Canonical reference for React rendering performance in the daemon-hosted Web app.
Per-component ownership and memo notes live as comments at the component;
this file keeps only the measurement workflow and cross-cutting render
invariants.

## Scope

Primary target: the Web app (`index.html`) showing many independently
updating LiveCards inside an animated, sortable board.

Cross-cutting invariants:

- Keep an update local to the smallest subtree owning the changed data.
- A board-level interaction must not render LiveCard content unless that
  content or its visible state changed.

Network latency, Feed execution, daemon performance, and
persisted cache policy are separate concerns.

## Measurement Workflow

Measure before and after a change with the same board, viewport, loaded
LiveCard count, and interaction sequence.

- React Scan is opt-in via dynamic import; see
  `apps/web/src/bootstrap.ts`. Initialize it before importing React or any
  renderer, including the connection screen and Radar popup.
- Browser profiling uses the existing dev server with
  `VITE_ENABLE_REACT_SCAN=true`; do not start a second server.
  The Vite proxy discovers the running development daemon's port over IPC.
- Desktop profiling uses `VITE_ENABLE_REACT_SCAN=true bun run dev` for Vite
  and the desktop. For bundled-asset comparisons, use a development-identity
  static build with the same flag through `mygo://localhost/index.html`. Both
  paths exercise the system WebView and the daemon's authenticated HTTP/SSE API.
- Keep the toolbar enabled; use temporary `onRender` sampling only while
  auditing and remove probes before completing the change.
- Use render events as a diagnostic signal: valid when updating visible
  data, animation, loading, or component-owned interaction; investigate
  unchanged-input or far-spreading renders.

Profile at least the scenarios affected by a change: initial load, board
navigation, Now/Next transitions, scrolling, search, settings, card
front/back flips, metadata/parameter editing, single and global refresh,
minute-boundary updates, Application Actions, and reorder/drop.
Restore any data mutated by an audit.

## Cross-Cutting Render Invariants

- Isolate frequently changing state below stable structure; split context
  values by update frequency so action callers never subscribe to dynamic
  values. See `ScrollProgressSource` and `use-header-progress.ts`.
- Each LiveCard subscribes to its own item atom; see `store/board.ts`
  (`splitAtom` keyed by `cardId`). Board-only appearance resolves at the
  `DraggableLiveCard` boundary; see
  `components/live-card/draggable-live-card.tsx`.
- Read the daemon LiveCard snapshot before requesting fresh Feed data.
  A loaded snapshot is one
  render unit, including its Feed descriptor and items.
- `DraggableLiveCard` is the manual board/item memo boundary; other
  components rely on React Compiler inference. See the component file.
- Subscribe to the shared minute clock only in leaf text components
  (`RelativeTime`, `Timeline`); see `hooks/useRelativeTime.ts`.
- Focus and page visibility resync the minute clock only when the minute changes;
  writing a new timestamp within the same minute rerenders every visible timeline.
- Pass the committed scroll element (not a bare ref) to `VirtualList`;
  observe against the real scroll container with the preload margin. See
  `packages/ui/src/components/virtual-list.tsx`.
- Keep overlay-scrollbar detection independent of the library and cleanup
  safe on unmount; see
  `packages/ui/src/hooks/use-overlay-scrollbars.ts`.
- Keep animation, drag preview, and scroll-restoration work above LiveCard
  content; optimize the content boundary instead of removing renders that
  update Motion props or measured vectors.
- Board cards observe their resting list slots for viewport deferral, not the
  animated inner card. Offscreen entrance positions must not postpone content
  mounting until halfway through navigation.
- LiveCard details mount on the first flip, then remain mounted for the
  lifetime of that card's content to preserve unfinished edits. Scrolling a
  new card into view must not mount its hidden settings form.
- News item popover content and preview dialogs mount on first use, then
  remain mounted for their row's lifetime so closing animations can finish.
  A newly visible row must not initialize an unopened preview dialog or its
  keyboard handlers.
- Keep the frontend Application Data mirror read-only with no optimistic
  writes; suppress mirrored-storage echoes against each adapter's own
  snapshot only. See `lib/application` storage subscription.
- Do not add module-global identity caches to make `memo` pass; Next Layer
  must not observe the Now Layer cache or trigger Feed execution.

## Initialization Boundary

Use `useAtomValueRawSync` for synchronous persisted state that determines
initial navigation, source configuration, or selection defaults (e.g.
`pages/__root.tsx`, `pages/index.tsx`, `components/common/board-select.tsx`,
`components/i18n-source.tsx`); keep `useAtomValue` for ordinary
concurrent subscriptions. Jotai 3 details are in `AGENTS.md`.

## Regression Checklist

Before completing React performance work:

- Review changed state owners and sources; confirm unchanged atoms and
  memo-boundary props preserve reference identity.
- Check both sides of a flipped LiveCard; cross a real minute boundary;
  let refreshes complete; confirm editing one card skips unrelated cards.
- Remove all temporary profiling globals and callbacks.
- Run `bun run lint`, `bun run typecheck`, and `bun run test`.
- Build the Chrome MV3 production extension and confirm React Scan is absent.

## Known Limitations

- `splitAtom` migration and reorder paths received static checks but no
  React Scan sampling on a real drag; re-baseline before treating counts
  as measured.
- React Scan adds dev overhead; compare relative results under the same
  instrumentation, never as production durations.
- Measure Safari and the desktop WKWebView independently on the same display.
  The macOS host disables WebKit's private
  `PreferPageRenderingUpdatesNear60FPSEnabled` preference after creating the
  WebView, with selector checks and a system-default fallback. Safari's own
  feature flags do not configure the desktop WebView. This is a private API
  integration intended for direct distribution, not Mac App Store submission.
