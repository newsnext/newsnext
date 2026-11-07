# Design Guideline

Canonical design spec. Keep aligned with implemented Solid components and
Tailwind utilities. Values here are normative; code comments point back here.

## Shared foundations

- `@newsnext/shared/theme` owns the theme palette and its color type. SDK models
  re-export that foundation; public Feed and item models belong to the SDK.
  Shared foundations never depend on SDK or application runtimes.
- NewsNext feels like tactile LiveCards, not a dashboard. Dialogs and controls
  reuse the LiveCard language, never generic overlays.
- Shared content images remain hidden until they load successfully. Try the
  original URL first, then the daemon proxy for failed remote images; keep
  native lazy loading and reserved layout space. Neither loading nor failed
  images show the browser's broken-image icon or fallback alt text.
- Page chrome and blank areas are non-selectable and use the default arrow
  cursor. Reading content and editable fields retain text selection.
- Navigation pills, color choices and form labels use the default arrow cursor;
  keep specialized cursors for resizing, dragging and image zoom. Suppress context
  menus outside editable fields in the desktop main window. Keep context menus
  available in editable fields, desktop Peek and LAN Web. News links explicitly
  use `tabIndex={0}` so Tab/Shift+Tab reach them in macOS WebView, and show an
  inset theme focus ring during keyboard navigation.
- The configured layer shortcut has priority over news previews, controls and
  open dialogs/menus, regardless of its configured key combination. Space on a
  focused news link opens its preview only when Space is not assigned to layer
  navigation; Enter opens the original. Preserve text entry, IME composition and
  shortcut recording.
- General → Open links offers In NewsNext and In default browser for desktop
  website links. Peek is the initial default; failures use the existing header
  notification. Show a hint below the title, above the options: Shift-click
  temporarily switches between them without changing the saved preference.
  Cmd/Ctrl/Alt-modified clicks, middle clicks and mail links retain OS handling
  even with Shift. LAN Web retains
  normal browser navigation.
- Interactive island panels accept Escape and restore keyboard focus;
  notifications never take focus. Editable metadata/parameters expose field
  names and selection state to assistive technology.
- Follow system appearance changes immediately when theme mode is System;
  explicit Light/Dark choices stay fixed. Direct WAAPI and CSS motion must honor
  reduced motion as well as shared motion helpers.
- Feed images share `ProxiedImage`, including icons, badges, image fields,
  previews, and Markdown. CSS status patterns share its `useProxiedImage`
  loader without hidden DOM images. Consumer fallbacks run only after both
  the original remote image and its proxy fail.
- News item summaries fill the remaining row width and may shrink below their
  intrinsic content width. Reserve fixed square slots for inline icons and marks
  before requests start; contain each image within its slot without changing its
  aspect ratio. Loading, success and failure keep the same inline geometry.
  Short titles and marks must not wrap while row space is available. Apply the
  title typography to the summary container and cap it at three of its own line
  heights as well as line clamping, so virtual rows stay bounded during card motion.
  Keep the legacy line clamp in an inner box. WebKit uses its inline form to keep
  short-summary baselines stable; other engines retain the block form to avoid
  adding a baseline gap below short summaries.
- Mark size calibration reads image pixels through the daemon image proxy so
  transparent padding can be measured under the app's CSP and across origins. Keep
  marks hidden in their reserved slots until calibration settles, then reveal them
  at their final scale; a failed analysis uses the original size. One provider per
  Feed owns calibration and shares it with list items and previews.
- Virtual row gaps depend on the item index, never on which row is currently the
  last mounted child.
- Daemon image requests do not require extension request rules. Compatible
  domain-scoped image header overrides remain optional for protected images.
- Prefer CSS transitions/keyframes or WAAPI for independently timed UI motion.
  Use Motion Mini when an imperative DOM animation helper is needed; prefer
  complete `transform` strings with declarative Motion. Keep JS where gesture
  tracking, derived values, or layout coordination require it. Preserve
  interruption behavior; keep display animation parameters consistent without
  component-level reduced-motion branches. Keep the shared reduced-motion helpers and
  CSS `motion-reduce` rules. Verify native playback in the target browser;
  layout and paint costs still apply.

### Desktop shell

- With In NewsNext selected, website links open in a centered native Peek matching
  the Web item preview:
  a 75% black backdrop without blur, 24px corners and vertical margins, and a
  maximum width of 1152px. At desktop widths, use the same viewport width minus
  176px; narrower windows keep 24px side margins. Follow the shared appearance
  and dialog background colors. An 8px opaque frame surrounds the inset webpage,
  with 24px outer and 16px inner corners. A compact toolbar sits inside the frame
  above the page: back, forward, reload, an editable address bar, Reader, open in
  browser and close. Use 30px circular icon buttons. The address bar fills the
  remaining width and normally shows a 16px website icon, semibold hostname and
  muted page title on one line. Truncate the title at the right edge and show
  the full URL in its tooltip. Clicking switches to a complete URL editor with
  its text selected; Enter navigates, while blur or Escape cancels the edit.
  Native title updates preserve an active address edit. Missing icons use a
  globe in the same reserved slot. Omitted URL schemes default to HTTPS. While
  loading, reload shows a spinner; hover or keyboard focus reveals
  its reload icon. The close icon stays available. Reload retries the requested
  URL after a load failure; Open in browser uses that same navigation URL.
  Escape outside address editing or a click on the backdrop dismisses Peek;
  the Board stays mounted at its current scroll. Website content uses an
  independent WebView rather than an iframe.
  MyGo clips the webpage to its 16px corners inside the opaque frame. Prepare
  the first frame before fading the window and scaling the panel from
  95% to 100% over 150ms with CSS `ease`; reverse this on exit. Keep the backdrop
  unscaled and the webpage's layout size fixed. Interrupted motion resumes
  from its current opacity and scale.
  Honor reduced motion and keep the WebView alive until the exit finishes.
  Reader toggles Off ↔ Always for this website on each click, with muted and
  softly filled button styles for the two states. Use the same 30px circle and
  18px icon in both states. Remember enabled website hostnames across restarts;
  other hosts keep their own defaults. Preserve the live page beneath a reading
  surface that follows the app's theme, uses the system font,
  and centers its article column. Inspired by iOS
  Safari Reader, fade the surface and gently raise its text over 260ms; exit over
  180ms. Keep the Peek shell and controls still, support interrupted transitions,
  and skip motion when reduced motion is enabled.

- macOS uses a transparent inset title bar with system traffic lights,
  spelling, text editing, application, File, Edit, View and Window menus.
  Mark the header's existing top padding as a mygo drag region without adding
  height. Restrict the top-level window to the trusted bundled UI or development
  origin; custom Insight documents remain sandboxed without native bindings.
- Windows also uses an inset title bar with native minimize, maximize and close
  buttons over the shared page. Keep title text and the menu bar out of the page;
  native menu shortcuts remain active, and Alt/F10 opens the menus as a popup.
  Linux keeps its default system title bar and window controls.
  Settings use the shared Solid dialog in the main window, opened from the native
  application menu and the standard platform modifier + comma shortcut. Internal
  shortcut navigation stays in the same window. Cmd/Ctrl/Alt-modified or middle
  clicks, mail links and Feed login actions open in the default browser through
  the desktop bridge; preserve cancelled actions and downloads.
- Keep a native menu bar icon visible while the desktop-managed daemon runs.
  Its mygo system menu groups the app icon/header, server status and restart
  action together, then browser access, Settings and update checks, then Quit.
  Keep the app version in About and the icon's tooltip, not a separate menu row.
  Use standard system menu items for fonts, spacing, highlighting, keyboard
  navigation, accessibility and dismissal. Choosing the header opens the main
  window. Do not recreate the tray menu as a self-drawn Go UI flyout.
  A failed backend keeps the native icon and control endpoint alive. The menu
  shows a separate server status row: Starting, Running, Restarting or Stopped.
  Use concise localized Server and Restart Server labels within the tray;
  the header already identifies NewsNext. Restart Server is always present,
  disabled during startup/restart.
  It drains and replaces the Go server process, retains the Go shell and window, and
  reloads the page with its new session. Retain the last error in the icon's
  tooltip until recovery succeeds.
  Opening the app or choosing the menu header shows the window and Dock;
  closing the window returns to the menu bar. Command-Q stops the daemon and app.
- Restore normal window geometry and page zoom. Clamp restored geometry to a
  connected display's work area so disconnected displays cannot strand windows.
  Full-screen and maximized frames must not replace the normal saved frame.
- Desktop settings use the existing Web settings dialog in the main window,
  with the same sidebar, `ConfigSection`, `Button`, `Switch` and shared panels.
  App menus and the tray open this dialog. Do not create a separate settings
  window or HTML document. Keep five categories: General, Appearance, Sources,
  Connections and Data. Fold shortcuts and updates into General, CLI installation
  into Connections and folder shortcuts into Data. Put theme mode, app icon and
  Feed icon preferences in Appearance. Show the URL template only for a custom
  icon provider. Keep window zoom in the View menu and omit static permission or
  background-lifecycle explanations from settings.
  Use the same semantic CSS colors, board accent, language and appearance.
  Reset panel scroll when changing tabs and show installation
  feedback inline. Appearance shows a six-column grid of the canonical
  brand icon in the twelve-color palette, accessible radio labels and a matching
  selection dot. Keep the local icon independent of board colors; show operation
  errors inline and restore the previous icon when applying or saving it fails.
  Tray menus and window chrome remain system-owned. The macOS tray is a template
  icon, while Windows/Linux tray icons are colored. Updates use mygo's WebView
  updater, follow the shared language and default to manual checking.
- Native chrome belongs to the desktop shell; the Web UI remains shared with
  browser and LAN clients. Main-window buttons stay native; Radar has the
  explicit frameless close-dot treatment described below. Expose only explicit
  desktop actions through native bindings; shared business requests stay on the existing HTTP/SSE API.

### Landing page

- Layout in component Tailwind utilities; global stylesheet holds only theme
  tokens, background imports, base rules. Mobile-first, default breakpoints,
  standard scales (no legacy arbitrary pixels).
- One centered intro, no illustrations/animation/feature sections/repeated
  CTAs. Icon `w-24 sm:w-32` + wordmark `w-32`, `gap-5`, intro after `mt-8`,
  intro `max-w-lg`, main `max-w-3xl`.
- Heading "Your personal dashboard", medium neutral `text-2xl sm:text-3xl`
  `tracking-tight`. Three columns (`mt-5`, `gap-2 sm:gap-5`) for "Live
  updates" / "Track changes" / "Spot trends": muted medium `text-xs sm:text-sm`,
  small static accent symbols (decorative, `aria-hidden`), above phrases by
  default, beside from `sm` up, always one row.
- GitHub action after `mt-7`, `min-h-12 px-6 py-3`, solid neutral pill, no
  glass. Icon shadow uses `drop-shadow-brand` (`0 8px 12px rgb(0 0 0 / 8%)`,
  `dark:drop-shadow-black/20`) — intentional exception to the shadow scale.
- Optical centering (more space below intro); short viewports scroll. Footer:
  two compact rows, `gap-1`, `max-w-sm` balanced attribution (softer,
  underlined repo link) + Privacy/Support separated by middle dot, links
  `min-h-8 px-2`, no brand header, no footer divider.
- Dark mode + reduced motion throughout. Background: extension gradient SVG
  icon, shared light/dark tokens, `zenith-theme-400/60` wash from above,
  `page-background.css` masked grid below, fixed to viewport on long pages.
- Supporting pages: `max-w-2xl` column, plain headings, home link, own
  title/description/canonical URL. Shared landing footer holds Privacy +
  Support. 404 shares layout and action treatment.
- Icon: reuse `apps/extension/public/icon/icon.svg`; interface layers use
  `currentColor`, rasters stay in `public/icon/`. sRGB fallback + basic
  opacity for standalone renderers; no CSS vars / `oklch()` / `color-mix()`
  in the asset; no dark or themed variants.

### Feed information allocation

- Source identity describes the platform; collection `id/icon/url` describes
  the stream being followed. Item relationships use the same entity structure.
  Keep entities, entity arrays, plain values and formatted values complete in data.
  Annotation is a display slot, never another collected array.
- LiveCard and item titles are ordered arrays of text and entity segments. Titles
  directly declare their text and entities; no name/label composition or public
  text-part model. Entities participate in information deduplication; array order sets reading order
  only. Collection identity comes directly from automatic Feed metadata, including
  when the user renames a card. Plain-text labels are derived at their consumers.
- Keep collection identity, home URL and icon once in metadata. Collection title
  segments use plain text; a title entity is needed only for distinct entity facts.
  Never copy metadata id/url/icon into its own title segments.
- Reserve the current header, then allocate remaining relationships in Feed order
  to the inline image and annotation. No relationship key such as author/artist/album
  receives special rendering behavior. Detail headers may use the first related
  entity, independently of the enclosing card; keep the item title in the article.
- Match entities by explicit namespaced ID, or URL when ID is absent. Names and
  pictures never establish identity. Without reliable identity retain the fact.
- Entity annotation labels stay visible alongside their images. Image loading,
  success and failure never add or remove text or change row wrapping. Deduplicate
  identical picture URLs without hiding names of different entities sharing a
  cover or placeholder. Scalar values are independent of entity images. Never
  duplicate an entity image in body pictures for placement.
- Explicit personal title/image overrides do not claim entity identity or modify
  automatic collection facts. Resetting overrides restores automatic values.

### Shared tokens and surfaces

- Theme color signals context/ownership, never decoration.
- Light `background` `#F7F7F7` (zenith gradient separate). Light `border`:
  `neutral-700` at 20% (`border-border/60`, `divide-border/50`); dark: white 10%.
- Light foreground `neutral-700`, muted `neutral-600`; emphasis via weight and
  semantic color, never near-black on pastel. Focus borders/rings use active
  `theme-400`, never neutral.
- Header Dynamic Island is the raised focal point; nav/search/refresh/time/user
  recede. `island-pill`: light `bg-background/50` with top 1%-black-over-9px
  and bottom 18%-white-over-12px shading; dark `bg-black/10`, no gradient.
  Rest `shadow-sm` + `shadow-theme-400/15` (light) / `/5` (dark); hover adds
  blur + `shadow-theme-400/30` both modes, 200ms ease, disabled on reduced
  motion. Buttons: `background-clip` + `background-origin` = `border-box`.
- Search and settings flank the Header Dynamic Island, with search on the left
  and settings on the right before the clock. Both use the same ghost Button
  with `island-pill`, a 40px control and a 20px icon. The settings gear directly
  lists General, Appearance, Sources, Connections and Data; each opens its
  matching settings tab.
- Depth via layered translucency, never opaque panels/heavy borders. No
  hairline rings on LiveCards/modals/nested modal surfaces. No close buttons
  (Escape + backdrop; explicit Cancel only for consequential confirms).
- Squircles for major/nested containers. Quiet decoration. Phosphor Bold
  everywhere; LiveCard header actions keep Duotone.
- Page breathing room 24px top/bottom. `xs` = 30rem; 24px card/board gutter
  at/above `xs`, 8px below. Name 1–2 animated properties; `transition-all`
  only for 3+.

### Scrollbars

- Native when both axes overlay; else shared `overlayScrollbarsRef` (or
  `useOverlayScrollbars` over an existing ref). Never touch native scrollbar
  CSS. See `PERFORMANCE_GUIDELINE.md` for init rules.
- Custom: overlay (no layout), 8px track / 6px thumb / 1px inset, transparent
  track, rounded `foreground` thumbs 24% rest / 40% hover / 56% pressed.
  Reveal on scroll/pointer, hide after 800ms idle; stay visible during
  interaction and viewport keyboard focus. Reduced motion + forced-colors
  (`ButtonText`/`Highlight`) respected.
- Board viewport, board nav, Widget grid, both LiveCard faces, and embedded
  Widget docs use `scrollbar-hidden` — never custom instances there. Keep
  keyboard scroll, scroll refs, virtual lists. Widget docs never scroll; host
  panel owns scrolling (`INSIGHT_GUIDELINE.md`).
- Tracks sit on the surface's outer edge. Settings/Board dialogs: move shell's
  10px right padding into the scroller so text keeps inset, scrollbar reaches
  edge.

### App background

- `zenith-theme-400` wash from active board theme on main + related surfaces.
- `zenith-*` precomposes its stops against `--background` in sRGB to reduce
  Safari banding. Translucent surfaces use `zenith-base-background/70` instead
  of `bg-background/70` so the gradient includes the base exactly once.
- Blocking head script resolves light/dark/system + theme color before entry;
  mode + color classes on `<html>`, `html`/`body` on `var(--background)`.
- App entry syncs themed SVG favicon (`theme-500`) before Solid mount, reusing
  geometry with `currentColor` (shared with theme selector). Independent of
  head bootstrap and source composition.

## LiveCard Surface Language

LiveCards are the primary surface.

- Outer `3xl` squircle `bg-theme-400/45`; content panel nested `2xl`
  `bg-background/70` + matching `zenith-theme-400`. Scope source color class
  at card boundary; consume inherited `--color-theme-*` via static `theme-*`
  utilities, never runtime-built palette classes. Shades 100–900 available.
- `primary` = app accent (never raw `theme-500`); explicit `theme-*` only for
  local palettes (source cards, theme choices, tonal gradients).
- `Card`/`Alert` stay on semantic background/foreground — no LiveCard color
  pair; hierarchy via translucent/theme-mixed treatments. Semantic surfaces
  from Tailwind palette vars, never raw OKLCH/hex copies. `muted` =
  LiveCard `neutral-400/10`; explicit shades only where tokens can't preserve
  card light/dark states.
- Theme palette (12, intentional): red, pink, fuchsia, purple, indigo, blue,
  cyan, teal, green, amber, orange, slate.
- Shell/content gap `p-2.5` (10px) where shell must show. Desktop card height
  `h-125` (500px); Radar-type surfaces may define their own.
- Outer shell: identity + actions. Inner panel: editable fields + content.
- `FeedIcon`, always circular (no local radius overrides), size varies by
  context. Source icon + source badge = one identity, pass both when
  available. Missing/failed icons: Boring `bauhaus` avatar via `FeedIcon`
  (geometric, no faces), inline SVG inheriting `--color-theme-*` (follows card
  palette incl. Color previews). Seed fixes geometry/palette; theme changes
  update shades. LiveWidget avatars seed on stable Insight ID (rename/palette/
  refresh/move/flip keep identity). Circular + Badge overlay retained.
- Headers: single title line beside icon + actions, 8px gap to inner panel
  both faces. No refresh times/subtitles; refresh shown via action animation.
- Actions: content-sized, background-free, shared `CardHeaderActionButton`;
  hover raises icon opacity only — no filled surface, no spacing growth.
- Refresh feedback: fade + pulse on explicit refresh or auto-fetch without
  current/placeholder data; keep renderable old data stable on background
  refreshes. Minimum 500ms visibility (incl. one-minute-guard instant reuse).
- Feed refresh failures remain visible even when previous data is available.
  Keep previous items readable with an inline error and retry/login action;
  reserve space for the message instead of covering items. Retain the failure
  through retries and clear it when a load succeeds.
- A missing selected browser shows a connection/settings action. Settings lists
  the automatically selected browser; only show a selector with multiple connected
  browsers. New connections do not replace the current browser. Disconnect uses
  the earliest remaining connected browser. Changes apply to every card; cards
  have no takeover or browser ownership.
- Default buttons use the app theme as their background with white text; inside
  source cards use `tone="theme"` to follow the source color. Secondary buttons
  stay neutral. Both share a top highlight, without resting outlines or
  color-context variant names.
- Header island expands to 270×110 board-color panel; only control is the
  six-column theme palette, 232×72 grid centered (19px clearance/side).
  Collapsed: active board SVG icon via `currentColor` (no legacy logo).
  `ThemeSelector` stays six columns through animation; mode lives in
  Appearance settings. Edits the same persisted board preference as its editor.
- Widgets: separate inline `CardColorSelector` (swatch at rest, compact
  six-column menu when editing, shared Select surface, circular hover/rings;
  never the board icon palette). LiveCards: no color editing (palette always
  from source).
- Drag: island expands into Board navigation and a separate trash target,
  sharing the normal navigation's Board pills in a vertical menu. Each destination
  fills a 56px row across the 256px panel, with matching typography and centered
  labels. Anchor the trash icon separately so its label shares the Board labels'
  centerline. Height follows the destination count without extra instruction
  space. Keep the original Board navigation visible
  during dragging. Omit the source Board from drop destinations and highlight
  only a valid destination.
  Long menus scroll vertically near their edges; the trash stays visible in its
  own full-width row and turns red on drag-enter.
  Release on a Board moves the LiveCard or LiveWidget to that Board's matching
  layer, retaining the current view for continued sorting. Report success or
  failure through the island notification. Only the trash target deletes.
  Leaving the list for the island cancels its order preview. Escape/outside
  drops do not move, delete or save order. Drag end restores the title state.
- Expanded Title Island states are composable `TitleIslandFeature`s (content,
  size, dismissal, blocking, priority); shell owns collapsed
  progress, shape transitions, resolution. Priority: direct manipulation >
  notifications > user panels. New states via contract, never shell branches.
- Reference: `CardSurface` in
  `apps/web/src/components/card-shell/card-surface.tsx`.
- Markers: shared column width stable across presentations. Timelines: shared
  rail + grouped relative labels. Rankings: numbered circular markers, brief
  post-refresh movement allowed. Unordered: quiet dot, item times as muted
  inline metadata, never rank movement.

### News item preview

- Anchored popover after 300ms hover, incl. items without extended content.
  Keep it inside the viewport with a 16px margin, including the fixed Radar
  window. Allow overlap with the trigger when neither side has enough room;
  constrain content width/height to the available space and scroll long content.
  Moving onto another item closes the previous preview. Safe pointer areas cover
  the gap to the preview, never neighboring items.
  Pending previews cancel when the trigger becomes disabled or the page loses
  pointer/window visibility.
  Trigger limited to item's left half (pointer path to left-positioned
  preview). Whole item is the link target; press never opens preview.
  Shared composition renders text/Markdown/pictures. Multiple
  pictures = one stable carousel (wrapping prev/next, active picture kept
  into full-size viewer). Picture + text both enter viewer; title used when no
  actionable content.
- Expanded: media + text side-by-side wide, stacked narrow. Bound every grid
  column and flex reading region with a zero minimum width, including text-only
  previews. Titles and long URLs wrap within the reading column; code and tables
  keep their own horizontal scrollers. Below 640px, use 16px dialog margins and
  content insets with a compact header/footer; wider layouts retain 24px
  document insets. Footer navigation and the original link stay within view.
  Media region
  neutral: light `bg-neutral-200/50`, dark `bg-neutral-800/25` over dialog
  `neutral-900` (≈`#1B1B1B`), covering letterbox gutters. Text region
  `bg-background`; text-only items take full surface (no empty media column).
  Footer actions anchored right so layout shifts never move them. Detail
  column + title stay visible for media previews without body. Expanded media
  flush with region; symmetric inset only for overlay-control clearance.
- Text-only: centered reading column, footer anchored to edge. Justified
  multi-line titles/body, natural last lines; titles 18px/500, body 16px/400.
  Footer left inline text gets small optical inset; right controls unmoved.
- Detail column: fixed identity header, independently scrolling title/body,
  fixed footer (inline presentation + original link). Identity: `author` icon
  + name, shared `beam` avatar (seeded by author name) on missing/failed icon,
  else shared Feed icon/badge + card name. Wide ≈60/40 media/detail. Card
  color carried through identity context (generated avatars keep palette in
  portal).
- Inline metadata vertically centered in items + preview footers: 14px box for
  compact 12px, 20px box for expanded 14px; stat icons sized to text box,
  never baseline/edge aligned.
- Multi-item lists: prev/next controls immediately before original-link
  control; disabled at boundaries; carousel resets to first picture on item
  navigation.
- No second inner radius on inset media: 16px popover padding already consumes
  `rounded-2xl`; expanded media likewise un-radiused — fullscreen surface is
  the only clip.
- Compact rows `select-none` (predictable drag/click); both previews allow
  selection; post-selection-drag clicks never open expanded surface.
- Same wrapping controls + Left/Right navigation in both surfaces.
- Expanded images support wheel/trackpad and two-finger pinch zoom (1×
  minimum, no upper limit), anchored at the pointer or pinch center. Drag to
  pan with mouse or touch; constrain panning to image edges. Double-click
  toggles 2×/fit. Changing
  pictures resets zoom; carousel controls stay fixed outside image transforms.

### Shared Card behavior

- Card/Widget share one interaction model; Widget varies only in dimensions,
  renderers, data adapters. Headers, metadata, params, board switching, removal
  confirm, flip/focus, refresh feedback reuse the same components.
  `CardMetadataSettings`: Title/Description/Home/Badge both, + Color for
  Widgets only. Display overrides never change source identity; permissions
  and data diagnostics belong to adapter content.

### Next Layer surfaces

- Shared Pragmatic Drag and Drop + one pure ordered packing fn (layout, drag
  previews, resize previews, reflow). Persist order + dimensions, never x/y
  (stored `x`/`y` ignored, order wins). Widget vs LiveCard drag data isolated
  (widgets can't move cards). Header trash dispatches by kind, requires
  originating Board + LiveWidget IDs.
- Footprints in half-card units (`2×2` = 400×500 LiveCard; see
  `INSIGHT_GUIDELINE.md`). Widths 2–4 units → visible 400/612/824px at
  24px gutter, every viewport. Center complete columns up to 4 cards;
  horizontal scroll when widest widget can't fit. Cells 212×262 incl. gutter;
  `2×1` = 400×238 after gutter. Width ≥2 and height ≥1; never backfill gaps.
- Drag: snapshot order + grab offset at start; precompute packed result per
  insertion, others keep relative order. Follow nearest dragged-card position;
  switch only when another candidate is >12px closer; ties keep current
  preview (else smallest change from original). Leaving grid (incl. trash)
  restores original immediately, unsaved; re-entry resolves fresh preview.
  Dragged slot = subdued placeholder. Valid drop commits preview; outside
  cancels. Resize reflows without saving.
- Resize: right/bottom/corner handles, pointer capture, edges track cursor at
  pixel precision without slot transition (never lags). Clamp to manifest
  minimums, two-card width, grid right edge, max rows; neighbors still until
  release; grid grows so edge stays reachable. Release snaps to cell boundary,
  animates with 180ms ease (same as slot movement). Arrow keys resize one cell
  immediately. Transitions off only for navigation/pointer-resize/reduced
  motion. Dimensions change, order doesn't. Escape/cancel restores sizes.
  Honor the shared two-unit minimum width and manifest minimums.
- Iframes stay mounted in stable keyed Solid scopes across geometry changes; disable
  iframe pointer events during drag/resize, restore after. Scatter animations
  on inner `data-widget-transition` wrapper follow the Board transition rules
  below. Slot transitions stay off while scatter is pending, entering, or
  exiting; initial measurement settles motion-free.
  Overflow visible during navigation; horizontal scroll after only if needed.
- Insight definitions/views/documents/shell: `INSIGHT_GUIDELINE.md`. Here: grid +
  shared layer behavior only.
- Now Layer keeps intrinsic centered card layout inside Next Layer's max width
  (≤ four-column row). Shared board container owns responsive insets; both
  layers fill below responsive header. Shared root viewport; no own vertical
  scroll or page padding (Next may scroll horizontally for fixed widgets).
  Header progress + scroll restoration stay consistent across layer switches.
- Scroll recorded per Board+Layer; restored only after target board+layer
  replaced outgoing transition content (route completion is too early — outgoing
  stays mounted during scatter). Board/Layer/combined changes share the
  post-mount path. Board+Layer navigation transitions directly between complete
  views; departing board never briefly shows destination layer.
- Outgoing and incoming rows both proceed top-to-bottom, with 15ms stagger/card
  left-to-right within each row. Entrance follows departure by 180ms on the
  shared timeline, while departure is still moving. At most one outgoing view
  (rapid switch replaces older only when current ready).
  Prepare and pin outgoing before restoring incoming scroll; start both from
  one document-timeline timestamp once restoration settles. Empty layers fade
  their placeholder over the same duration instead of completing immediately.
  Pre-settle skips keep existing exit running, never blank screen. Outgoing
  pinned at viewport position, inert until unmount; incoming inert until scroll
  settles. Cards and widgets on the left exit left and reenter from the left;
  right cards exit right and reenter from the right, no vertical displacement.
  Long distance reaches 80px beyond viewport; short distance is 30% of that
  offset. Across visible row positions, departure scales from short at the top
  to long at the bottom; entrance scales from long at the top to short at the
  bottom. A single visible row exits short and enters long. Exit and entrance
  both 480ms `cubic-bezier(0.4, 0, 0.2, 1)`.
  Never scale/blur full page.
- Detail flips: front/back rotate independently, 600ms
  `cubic-bezier(0.4, 0, 0.2, 1)`, inactive face non-interactive + backface
  hidden. No shared 3D wrapper around scrollable content. Stationary container
  gets centered 1200px perspective; each face translates away by half its
  extent × |sin(angle)| so nearest edge stays at/behind plane (container-
  relative, resize-safe). Reduced motion: instant.
- Entrance on page load and every Board/Layer mount (including revisits)
  uses the same scatter timing and row order. Initial page entrance starts
  immediately; navigation follows the entrance phase offset. Empty placeholders
  fade without that offset.
  Interrupted entrances exit from current position, no added stagger.
- Board View restores root scroll the frame after incoming mounts (no idle
  wait). Next Layer signals readiness after manifest list loads + grid mounts
  (empty/error also ready). Starting positions applied pre-reveal; sortable
  measurements resume post-animation. Interrupted entrances exit from current
  animated styles. Animation perf constraints:
  `PERFORMANCE_GUIDELINE.md#keep-animation-work-above-livecard-content`.
- Snapshot board + layer per departing view; never swap in target content
  during exit. Distinct widget grid + unique visit key per view (incl. rapid
  returns); never share cards/layouts between boards.
- Blank space never switches layers on click. Layers switch only via shared
  control/shortcut; Escape never leaves Next Layer.

### Keyboard shortcut settings

- Dedicated Settings tab; rows show purpose + platform-aware binding + reset.
  Recording starts from binding, preserves current, theme-ring capture state.
  Cancellation/clearing instructions stay in section description. Portable
  storage renders native modifier labels per platform. Cleared = disabled, kept
  in editor. Outside text entry, single-action commands own their key over
  focused buttons; single-key defers to text entry, modified globals (Search)
  stay active there. Users may remap/clear for native behavior.
- Rows size from panel container: narrow stacks details above controls;
  binding buttons equal width, centered labels; reset = compact labeled icon.
  Binding + reset 40px tall (reset 40px square). `island-pill` on both. `kbd`
  quiet text, never monospace.
- Hints read from saved bindings, never duplicated defaults; cleared bindings
  hide their hints. Prev/next board wrap the ordered list; default arrows work
  from page + focused tabs, directional keys preserved inside other controls.
- Board ID in route; active layer from board's persisted `layer`. Now/Next
  share root scroller, separate session positions per Board+Layer. Restore
  post-mount without animation; Dynamic Island progress follows container.
- Board layer = persisted active layer. Layer shortcut + board settings write
  the same preference, no history entries. Opening a board (incl. Back/Forward)
  uses latest persisted layer, never history snapshots.

### LiveCard reordering

- All boards share ordering modes + full-header manual drag. No drag buttons.
  Nested header controls stay clickable; draggable header gets accessible name
  identifying the card. Both layers share exclusion rules + `card-drag-placeholder`.
- Live order preview; neighbors animate via native 180ms ease translations on
  outer items; navigation animation stays on the nested wrapper.
  Commit on valid drop only. List itself is the drop target (valid release
  dismisses native preview instead of animating back). Snapshot slots at drag
  start; resolve pointer to nearest row + slot midpoint; always derive from
  original order/geometry so animated cards can't shift destinations.
- Auto-scroll root Now Layer container vertically near viewport edges (fast PDD
  profile, perceptible beside full-height cards); horizontal off.
- Leaving list / entering trash restores original immediately, unsaved; clears
  preview destination so re-entry resolves fresh from snapshot. Cancellation
  preserves original. Commit requires active list target + in-bounds pointer —
  Escape is never a drop. In-board gaps may keep most recent valid placement.
- Dragged card stays in layout at reduced opacity (original position readable).
- Drag preview stays in source theme scope: native previews mount outside
  card tree, so clone a compact header with pre-composed translucent surfaces
  over opaque app background (before browser drag-image treatment). Offset so
  pointer stays at corresponding clone position.

## Dialog Patterns

Search, Settings, or single-column — all share the modal foundation.

### Shared modal foundation

- Create/Edit Board + Settings: `min(70vh, 640px)`; Search: 516px. Max widths:
  board dialogs 520px, Settings `2xl`, Search 816px. 16px horizontal viewport
  margins below `sm`. Inner content scrolls; shell + header fixed.
  Confirmations fit content.
- All modal UI reuses shared components — no local backdrop/motion values.
  `ModalOverlay`: `bg-black/75`, no blur, 150ms opacity fade. `ModalPopup`:
  centered motion. `ModalTitle`/`ModalDescription`: shared treatments. Centered
  surfaces: `3xl` outer squircle, opaque `bg-background` (same as item preview
  dialog), 10px shell inset. Content containers + scrollers transparent both
  modes (one dialog background; section Cards directly on it).
  `zenith-theme-400/60` wash directly on shell only — never another layer,
  never on scroller/sections. Stronger accents stay on controls/selection/focus.
- Primitives compose `ModalOverlay/Popup/Title/Description` from
  `@newsnext/ui/components/modal`; styling encapsulated there, no parallel
  utilities.
- Task modals with visible title: compact header in exposed top shell (title
  never in nested content); descriptions/fields/content below. Board create/edit:
  submit upper-right, title centered; destructive edit actions in content.
  `DialogContent` = shell; callers compose `DialogHeader` + transparent
  `SquircleBox` scroller; sections use shared subtle Card. Command dialogs
  (Search) may skip visible header (hidden accessible title/description kept).
- Overlay opacity, shell color, primary radii, motion consistent; layouts vary
  by task. Popovers/anchored transients: no modal overlay.
- Closing floating surfaces release pointer interception immediately, including
  backdrops. Exits retain animation DOM only, with bounded cleanup if playback
  completion stalls. Reopening cancels stale exit and focus-restoration work.
  Submenus own their exits and close with their parent; unopened siblings stay
  unmounted. Explicit close-focus prevention is respected.
- Dropdowns/selects: compact translucent + blur, faint neutral outline,
  restrained shadow. 6px trigger gap, 32px rows, regular labels, uncontained
  theme checkmark for selection, subtle neutral wash for focus. Size to content.
- Destructive = shared inline two-step confirm, never another modal. Idle:
  never `destructive` variant/text/background — red is the default theme, so
  resting red competes with accents. Neutral first; armed = destructive text
  + restrained fill + concise label + confirmation icon (never color/text alone).
  Second activation executes; focus-away cancels. Constrained header variant:
  icon-only idle → compact labeled button armed, 150ms reveal, 3s reset.

### Single-column dialogs

- Shared modal shell + transparent `2xl` scroller; subtle section Cards on it:
  `p-6`; 24px between sections, 8px title/label-to-control (via `ConfigSection`,
  never per-call-site spacing); theme grid centered, equal 8px gaps, never
  stretched; theme edits draft until save (selection never pre-applies);
  async actions disable controls, close/commit only on success, inline
  `role="alert"` on failure; no generic copy between title and first field
  when labels suffice.
- Unified Board dialog for create/edit: same name/theme/order/layer fields;
  deletion edit-only; title + primary action reflect mode
  (`Create board` / `Save changes`, upper-right header). Deletion needs ≥1
  remaining board. `Delete board and contents` removes all owned content;
  `Transfer contents and delete board` requires a target board and merges both
  layers into it. Default layer = compact
  `Now`/`Next` segmented control, decides opening view.

### LiveCard Board ownership

- Card back moves card between boards: single-choice radio, exactly one board.
  Compact trigger shows the board name and a muted caret on a transparent surface,
  with small rounded corners and a neutral wash on hover or while open. Keep its
  theme focus ring for keyboard navigation, without a resting outline.
  Selecting another performs one atomic move.
  Rows disabled while move action pending.

### Settings dialog

- Two columns, no visible title: vertical tab list in exposed left shell,
  active panel right. One continuous `bg-background` + `zenith-theme-400/60`
  wash, no nested panel bg. Subtle neutral section backgrounds; headings +
  spacing separate sections, quiet dividers for repeated rows. Hidden
  accessible title. Tabs: vertical semantics, Up/Down + Enter/Space; forward
  `orientation` to the local Tabs root, match `data-orientation` (no
  `data-vertical`/`data-horizontal`). Sidebar `w-24` below `sm`, `w-32` above,
  8px gap to flexible panel. `1px border-border/60` left divider on scroller,
  full dialog height. No shell vertical padding for Settings: 10px inset moves
  into column padding so divider reaches edges. Sidebar kept narrow, long tabs
  truncated. Columns scroll independently when constrained. Shared `sidebar`
  tab variant on transparent list. 40px rows, 4px gaps, `rounded-xl`, left
  labels. Active: `bg-foreground/10` neutral, full contrast, semibold both
  modes; inactive muted + subtle `bg-muted` hover; selected fill persists on
  hover. Never theme fill/underline/shadow/sliding pill. Tab text `text-xs`
  below `sm`. No active-tab subtitle above panel.
- Content scroller `pl-4 pr-6.5 py-6.5 sm:pl-6 sm:pr-8.5 sm:py-8.5`, shell no
  right padding; sidebar `py-4.5`. Fills belong to sections/selected
  nav/controls/records, never stacked wrappers.
- Opens on General, with Language first. Appearance contains theme mode,
  font and font size, desktop app icon, and LiveCard icons. Desktop fonts come
  from the installed system families, with System default first and keyboard
  typeahead in the picker. Base font size is 16px, adjustable from 12–24px;
  scale typography while preserving card and layout dimensions. Font choices
  and sizes are shared settings. Configure them in the desktop App; LAN Web
  follows immediately through the existing state synchronization, without
  separate controls or font permissions. A client lacking the selected font
  uses its system fallback.
- Controls compact + consistent: 6px slider track (visible themed range), 14px
  thumb (light theme shade), legible on neutral surface. 32px ordinary buttons,
  adjacent same height/size; text-only tertiary = `ghost` (never card-action
  composition). Removals grouped with their buttons, neutral until armed (only
  armed uses destructive fill/text); never detached text. Theme-colored buttons
  use white text on a theme-colored background. Related controls in columns when
  width permits; labels/values/recovery adjacent to control. No helper text when
  label + control suffice.
- `ConfigSection` for panel headings + vertical fields (shared 8px rhythm);
  semantic variants share weight/inset/placement/spacing, differ in HTML only.
  Default subtle `2xl` Card + inset; `surface={false}` for nested/specialized
  lists (never stacked section bgs). Light subtle Card `bg-white/60` (no dark
  gray washes); dark `bg-foreground/3`. Tab change resets scroller to top
  without remounting or discarding unsaved state.
- Connections settings show the current service and server switch only in Web
  clients. Both Web and desktop show connected browser extensions, refreshed on
  connection changes. Loading, failure, and no connected browsers are distinct
  states.
- Web access has a master switch and LAN/password controls. Disabling Web access
  hides those controls while retaining their values; explain that browser access
  closes and the desktop app can re-enable it. Localhost access is password-free
  while Web access is enabled. Show the local address below the master switch and
  LAN addresses below the LAN switch. Clicking an address copies it, with brief
  success/failure feedback and support for LAN HTTP contexts.
- Access switches apply immediately. Initial password protection starts after
  submitting Set password; subsequent password changes use Change password. No
  shared Save action or echoed passwords. Explain Web sign-out and remote
  disconnection consequences.
- A port field uses a separate Apply port action (also on Enter), accepts 1–65535,
  and reflects environment ownership. Debounce availability checks while editing,
  show checking/available/occupied feedback, and enable Apply only after the
  current candidate passes. Binding at application time remains authoritative.
  Occupied ports keep the original service; successful changes update copyable
  addresses.
- Settings → Connections selects the browser used by Feed fetch, request rules
  and automatic credentials. Radar page inspection uses its issuing extension;
  previews and saved cards use the application selection. Local callbacks may
  explicitly use native fetch. Selection changes invalidate browser-dependent
  results; stable history scopes preserve retained data. Disconnect falls back to
  an available browser, and ordinary Actions remain available without a browser.
  Browser options use compact single rows; show a muted short ID only to distinguish
  same-named browsers. Omit connected labels and the repeated inner field heading;
  retain disconnected status and space for the selection check.
  Web clients identify their own extension with a temporary document challenge;
  label that connection This browser in the option list, independently of the
  application's selection. Closed selectors show only the selected name and ID.

### Search dialog

- Two-pane locator: search + results left, selected card right. No visible
  title/header; both panes in one nested `2xl` neutral squircle flush with
  shell (no outer inset). One quiet divider between panes. Preview at normal
  `400×500` (`w-100 h-125`) in 8px padding; left pane same 400px width. SR-only
  title/description. Saved Search binding applies; no shortcut hints inside.
  Results grouped by board in saved order, empty groups omitted. Rows: card
  title + source (board context from group heading); `12px` horizontal /
  `10px` vertical padding; title + source one row, title truncates first,
  source omitted when duplicating card title.
- Search input = top row of nested panel, not a pill: no independent radius/
  fill, quiet bottom divider strengthening on focus, no outer ring. Autofocused,
  visible search icon.
- Shell inherits board theme, stable across selection. Active rows: shared
  neutral muted bg, never board/source theme, no source `zenith-*` classes.
  Quiet dividers/selection. Selection color updates instantly, no transition
  (keyboard never feels behind). Keyboard selection updates right card
  immediately. Hover never selects/previews (neutral muted hover bg only);
  click commits. Preview renders the real card (presentation, cached data,
  loading, interactions) — no search-only approximation. Clicking selects for
  preview only: never closes dialog, changes boards, or scrolls card into view.
  Preview draggable from same header surface, shared drag preview; while
  dragging, clear modal + backdrop visual/pointer obstruction so board + trash
  are available. Trash drop deletes (board behavior); current-board drop
  atomically transfers result from source board (quiet dashed board-wide
  indicator). No decorative illustration or helper copy.

### Radar dialog

- Radar is a main-App dialog focused on card review. The card stands alone;
  use a transparent shell over the shared dark backdrop, with a visually hidden
  title and description. Give each preview its own opaque background so the
  Board cannot show through it. Place Board selection and creation in a neutral
  floating capsule below it. Source color stays on the card and primary action.
  Board selection keeps a rounded pill trigger with a faint neutral background,
  strengthening on hover or while open, without a resting outline or caret.
  Keep its visible keyboard focus ring. The compact trigger belongs to card-back
  settings.
  Opening Radar or changing its destination navigates the main Board to its Now
  layer, updating Board Nav while keeping Radar open for creation.
  Hide previous/next controls for a single suggestion.
- Use a 400px-wide preview, up to 500px tall, fitting within the viewport. Show
  the dialog after discovery completes; empty results open home, and failures
  show retry controls. Extension matches and RSS subscription deeplinks use the
  same dialog. Fan suggestions to both sides of the selected, upright card.
  Side cards remain heavily overlapped, slightly smaller and tilted, showing
  enough content to distinguish them. Click an exposed card to bring it forward;
  only the front card's contents are interactive. Arrows and swipes cycle through
  suggestions. Keep the fan unclipped with no backing surface or hover expansion.
  Only card content scrolls, with no outer dialog scrollbars.
- Creating a LiveCard immediately hides the dialog and backdrop. Its preview
  flies into the actual saved card in the destination Board's Now layer over
  750ms, with the target scrolled into view. Keep the clone above the dialog,
  restore the target and remove the clone when finished or interrupted. Reduced
  motion skips the flight. Creation errors keep the dialog open for retry.

## Copy

- English sentence case in typed catalog → en + zh-Hans + zh-Hant aligned.
  Brand/source content/user data/technical IDs untranslated.
- Language follows system by default; explicit choice is synced settings,
  applies immediately, updates document language for AT.
- Manifest/browser copy in `apps/extension/public/_locales/`; switchable Web copy in
  typed i18next resources via i18next and Solid context. Browser copy always follows
  browser locale, never in-app override.
- Labels name exactly what users control. Drop helpers repeating
  title/labels/controls. Keep validation + consequence text for recovery and
  destructive decisions.

## Shared controls

- The development Playground page groups previews into Basics, Patterns and
  LiveCards. Use real shared controls and local sample data, with one registration
  per preview. Global appearance controls affect the whole page, including portals;
  Reset preview remounts only the active example. The sidebar searches preview
  names and descriptions. Cover shared control variants and composed reading,
  settings and card-editing flows, including disabled, empty and recovery states.
  State labels use the same 12px muted heading above a shared preview surface
  (16px radius/inset, faint neutral border). Group headings stay separate. Preview
  frames share that surface and stay transparent, without page gradients or grids;
  the showcased component keeps its own backdrop and surface treatments.
- The Island pills preview isolates `island-pill` resting, hover and focus
  treatments, alongside board selections, search and settings controls, the live
  clock, title states and full/narrow header compositions. Keep open menus in
  isolated frames and sample interactions local. Global theme controls also
  update title icons and framed examples.
- The Radar preview reuses the application deck with local sample cards and
  Boards. Support 1–12 cards, quick count presets, fan navigation, card editing
  and local creation feedback. Changing the count or resetting the example
  starts a fresh deck without connecting to the daemon or persisting changes.
- Shared Button variants = `default`, `secondary`, `ghost`; sizes = `xs`, `sm`,
  `default`, `icon`. Contextual treatments compose (`CardHeaderActionButton`,
  `island-pill` on ghost Button). Link appearance, destructive confirmation and
  special icon dimensions stay with their owning components. Never re-add
  business-context variant names or aliases. Disabled keeps
  variant colors + not-allowed cursor, suppresses hover/active, never opacity.
- Buttons and text fields have no resting outline or surrounding inset rim.
  Filled buttons use a glass surface without an outer shadow, plus a small press
  compression. Default uses a theme-colored background with white text and a
  stronger top light (65% white in light appearance, 38% in dark), a short inner
  glow and a 22% top wash fading to transparent. Secondary preserves its quiet
  neutral surface: 10%-3% white wash and a single top light (45% white in light
  appearance, 14% in dark). Strengthening default must not alter secondary.
  Do not replace the default background with a faint tint or add a surrounding rim.
  Fields keep a neutral 5% foreground wash without inner shadows or gloss.
  Select triggers and input groups share that field treatment; inline editors
  remain transparent. Buttons use 2px focus/validation rings; fields retain 3px.
- Checkbox and Switch hit-area expansion belongs to the interactive Control;
  root decorations must not intercept pointer input.
- Segmented radio groups speak board-nav-pill language: 4px gaps in shared
  island surface, muted inactive labels (contrast on hover only, no scale/bg),
  theme active pill, theme focus ring. The active pill reuses the default Button's
  `primary-surface` top highlight and inner glow, without an outer shadow.
  Active pill moves
  via shared-layout spring of Board Nav; isolated layout identity per group.
  `PillGroup`/`pillGroupItemClassName`/`PillGroupIndicator` own
  container/item/background; semantics stay in owners. Theme selector is a
  separate palette control (color grid, logo choices, hover scale, moving
  marker; local RadioGroup semantics).

## Dynamic Islands

- Compact centered controls expanding in place for one focused interaction.
  Shared component owns the same translucent glass in both forms: 82% semantic
  background + 4% theme wash in light appearance, 78% + 5% in dark, with a short
  vertical highlight and one inset top light (65% white light / 24% dark).
  Use 32px backdrop blur in both forms. Collapsed has a neutral contact shadow;
  expanded adds a wider ambient shadow. Hover strengthens only neutral contact
  shading. Shadow in CSS (200ms ease-out hover/state; Motion owns size/radius);
  reduced motion off. Real light/dark surfaces, never forced dark colors.
  Keep the top light directional, without a surrounding rim, uniform borders,
  noise, directional refraction or animated specular. Expanded keeps the same
  material and faint theme identity, without caller washes. Collapsed = round
  pill; expanded = progressive squircle (`corner-shape` → `clip-path: shape()`
  → `border-radius`). Animated island shadow on unclipped Motion shell,
  squircle on inner surface (fallback clipping never cuts elevation). Static
  surfaces use `SquircleBox` (same capability layer). Callers provide layout +
  theme-aware content only — never `island-pill`, extra bg, competing radius,
  or independent width/height transitions.
- Fallback chain runs fully through `clip-path` first; `fallback="border-radius"`
  only when fallback browsers must skip clipping (outset shadows, filters,
  complex compositing). Native `corner-shape` first when available.
- Search dialog shell uses `nativeCorners={false}` to retain the `clip-path`
  squircle without native corner clipping dropping preview content during mount.
- Native integration states (attempts / unavailable / startup failure) stay
  distinct. Concrete connection errors inline with alert semantics, wrapping
  for long paths. Latest error retained through retries; cleared on success or
  disable.
- Header island doubles as non-blocking notification surface (e.g. OPML import
  failure): takes priority, expands automatically — never dialogs or toasts.
  Page stays interactive, no focus moves, alert-semantics announcements. No
  dedicated dismiss (outside-click/scroll + 8s auto-dismiss); restores prior
  board panel if one was open, else collapses.
- Collapsed: short, full pill, denser than surrounding header controls.
- Scroll progress: completed outline tinted active theme + restrained matching
  outer glow on unclipped shell (beyond edge), tied to path visibility — never
  whole-island illumination at rest.
- Surface animates as one shape; remounted content enters with brief
  scale/opacity/blur inside clipped surface.
- Keep shell opacity out of expand/collapse animations: even a constant `1 → 1`
  animation creates a backdrop root and interrupts the inner surface blur.
  Shell fading is reserved for the optional initial entrance.
- Expanded content = one task; outside click/scroll closes.
- Visible keyboard focus.

## Implementation Checklist

1. Existing LiveCard/dialog/control/surface already provides it? Reuse.
2. Theme vars + shared utilities intact; no literal color copies.
3. Verify hierarchy, squircle clipping, padding, dismissal, focus, light + dark.
4. Browser check per `AGENTS.md` (ego-lite only on request).
5. Update this spec when the change creates, removes, or revises a rule.

## Stream diagnostics

- Vocabulary: **Streams** (continuous data), **Collection interval** + **Next
  collection** (scheduling), **Observations** (retained snapshots),
  **Automatic collection** (in card details).
- Overview leads with accumulation + collection problems. Stream rows open
  details directly, emphasize observation count. Latest collection/activity/
  interval on one line. Errors always visible; never infer failure from quiet
  content or present estimates as measured freshness. Incomplete totals are
  lower bounds with missing counts disclosed.
- Disambiguate cards/streams via Feed identity, card names, explicit
  `key=value` param overrides. Show every sharing card's overrides, history
  scope, short Stream ID. Param summaries wrap, stay visible in details;
  missing info ≠ default params.
- Default stable identity order; toolbar **Stream order** explicitly opts into
  **Attention first**. No persistent header/footer explanations for sorting,
  interval bounds, snapshot times. Restoration/storage problems only when
  applicable.
- Details prioritize retained observations, results, content changes, waiting
  reasons, next/retry. Model diagnostics, full IDs, sharing metadata, raw
  config behind native disclosures.
- Card + LiveWidget share `components/card-shell` frame/header/refresh/drag
  preview. Product content + settings stay in adapters; shell never branches on
  entity type or fetches data.

### Workspace connection decisions

- Joining browser differing from shared Workspace gets inline choice: local +
  shared board/card/widget counts, explicit directions (Overwrite shared data /
  Merge both / Discard local data), separate Apply + sync button. Default Merge
  both, unsubmitted. Shared-ID conflict precedence + cross-browser overwrite
  effects explained pre-confirm. Sync paused while pending; toggling
  integration off stays available.
