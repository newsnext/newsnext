# Design Guideline

Canonical visual and interaction rules for the shared Solid UI and desktop shell.
Use [AGENTS.md](../AGENTS.md) for development and validation,
[Performance Guideline](PERFORMANCE_GUIDELINE.md) for rendering and lifecycle,
and [Widget host](WIDGET_GUIDELINE.md) for sandbox and execution contracts.

## Shared foundations

- Reuse the LiveCard surface language and shared components for dialogs and controls.
  Theme color identifies context or ownership; use shared semantic tokens and
  the palette from `@newsnext/shared/theme`.
- Chrome, blank areas, navigation pills, color choices and labels use the default
  cursor and are non-selectable. Reading content and fields allow selection;
  resize, drag and zoom controls use their corresponding cursors.
- Retain browser context menus and link behavior. News links use `tabIndex={0}`
  and an inset focus ring for keyboard navigation.
- The layer shortcut takes priority over previews, controls and open surfaces,
  while preserving text entry, IME composition and shortcut recording. Space on
  a focused news link opens its preview unless assigned to layer navigation;
  Enter opens the original.
- Interactive panels support Escape and focus restoration. Notifications never
  take focus. Metadata and parameter editors expose names and selection state
  to assistive technology.
- System appearance follows OS changes immediately; explicit Light/Dark stays
  fixed. All motion honors reduced motion through shared helpers and CSS rules.
- Do not use `backdrop-filter` or Tailwind `backdrop-*` filters in the Web UI.
  Use opaque fills for controls and menus over moving content. Preserve
  highlights, shadows and motion on the elements themselves.
- Prefer CSS or WAAPI for independent motion, Motion Mini for imperative DOM
  animation, and JS for gestures or layout coordination. Preserve interruption
  behavior; declarative Motion uses complete `transform` strings.
- List the properties each CSS transition owns. Avoid `transition-all` so changes
  to layout, clipping or shadows only animate when explicitly requested.

### Design tokens and nested surfaces

- Define palette names, the 4px unit, insets, Board gaps and base radii in
  `packages/shared/src/theme.ts`. Run `bun run assets:generate` to update
  `spacing.css`, Widget `themes.css` and native `spacing.gen.go`. The same command
  generates `squircle-path.css` from `packages/ui/src/lib/squircle-path.ts`.
  Check generated files with `bun run assets:check`.
- Under `packages/ui/src/styles`, `foundations.css` supplies the shared page
  palette and grid. `tokens.css` maps light and dark roles, text and materials.
  `geometry.css` derives control heights and nested corners. Widget documents
  receive the same geometry without Tailwind. Native settings use the generated
  constants in `settings_layout.go` for both layout and painting.
- Use integer spacing steps for padding, margin and gaps. Keep the grid fixed
  when type scales. Use the same inset on every edge of a nested surface.
  One wrapper owns each inset, including at scroll boundaries. Use
  `p-(--inset-shell)` or `p-(--inset-panel)` for a matching four-sided inset.
  A flush scroller uses `curve-inherit`. Strokes, icon artwork, responsive
  centering and minimum hit targets have independent dimensions.
- Derive logical inner radii with `max(0px, outer radius - inset)`. Apply the
  same conversion to all levels after subtraction. Native CSS and the path
  fallback share `--squircle-scale` and the fourth-power curve defined by
  [CSS squircle](https://drafts.csswg.org/css-borders-4/#corner-shape).
  Use the two mirrored cubic segments from
  [Blink's path builder](https://github.com/chromium/chromium/blob/main/third_party/blink/renderer/platform/geometry/path_builder.cc#L31-L57)
  for each fallback corner. `SquircleBox` caps the extent at half the shorter
  side. Only the path fallback needs a shared resize observer. Circles and
  capsules keep round ends.

| Outer surface        | Inset | Nested surface | Logical radii |
| -------------------- | ----: | -------------- | ------------- |
| Card or dialog shell |   8px | Panel          | 24 → 16px     |
| Panel                |   8px | Row or field   | 16 → 8px      |
| Menu or select popup |   4px | Option         | 12 → 8px      |
| Radar and card drag  |  12px | Folder / trash | 32 → 20px     |
| Search dialog        |   4px | Preview shell  | 28 → 24px     |

- Compose `CardShell`, `CardPanel` and `CardBackContent` from
  `@newsnext/ui/components/card-shell` for both LiveCards and Widgets. Keep
  input, popup and row treatments in shared controls. Use `SquircleBox` for a
  clipped surface. It prefers native continuous corners, then a CSS shape path,
  then a regular radius. Use `curve-*` on an unclipped parent for elevation.
  Inspect the spacing scale and nested examples in Playground under Basics.
- Pair `curve-*` with `clip-squircle` on flat fills, `clip-highlight` on
  interactive rows or `clip-control` on fields. These use the shared CSS path
  without observing every row. Set `--curve-limit` to half the short side on
  compact controls. Focused and invalid fields keep a regular radius in the
  fallback so the full ring remains visible.

### Images and inline content

- Icons, badges, fields, previews and Markdown share `ProxiedImage`. Reuse a fresh
  proxy image from the page cache for the same daemon, Feed, browser binding and URL. On a miss,
  load the original URL first and call the daemon image proxy on failure.
  Feed-owned images pass their Feed ID and browser binding so the daemon can apply matching network
  rules. The proxy defaults to `direct` and uses the selected extension when a
  matching rule requests it. Direct proxy loading works without an extension and
  keeps loaded images visible across browser changes; browser-backed images are
  invalidated when their browser or rules change. Hide loading/failed images and
  broken-image alt text; reveal loaded/cached images without an opacity fade.
  Consumer fallbacks run after proxy loading fails. CSS status patterns use
  `useProxiedImage` with a preloaded image. Proxy requests use the image queue.
- Only item marks may derive their slot width from image dimensions. All other
  inline and identity icons reserve fixed width and height through loading,
  success, failure and proxy retries. Marks keep a fixed height and use their
  intrinsic aspect ratio for width, bounded between one and three square slots.
  Start with a square placeholder until dimensions are known, then retain the
  resolved width through proxy retries and failures. Mounted row/header images
  load eagerly; unbounded image lists retain native lazy loading.
- Summaries fill the remaining row width and may shrink. Short titles and marks
  stay inline when space permits. Cap summaries at three lines using their own
  title typography; keep line clamping in an inner box, inline in WebKit and
  block elsewhere. Virtual row gaps follow item index, not mounted-child order.
- One provider per Feed calibrates mark padding through the daemon image proxy
  and shares the result with rows and previews. Normalize visible height to 14px
  within the default 16px-high slot, shrinking full-bleed images as well as
  enlarging padded ones; calibrate vertical padding independently of image width
  and bound enlargement to 2×. Cache calibration by image URL and Feed scope.
  Hide marks in their reserved slots until the final scale is ready; analysis
  failure uses the original size.

### Desktop shell

- Opening NewsNext from the tray or Dock focuses a single main window showing
  the daemon's Web UI. Closing hides the window and preserves the current Board.
  Start at 1300×840 with a 720×480 minimum and restore saved geometry.
  Use the hidden-inset title bar for the main window, Settings and Console on
  all desktop platforms. Reserve the Header's top 24px for window dragging and
  reveal the window once ready.
  Open external links in the default browser. Keep Open in Browser in File.
- Use a native mygo tray menu: Open NewsNext with the app icon; a separator;
  background-service status with Restart Server in its submenu;
  browser-extension connection status with a checked browser-selection submenu;
  a Web access submenu whose title includes the current port, ordered as Allow
  Web Access, local address, Allow Local Network Access, LAN address, then a
  separator and Settings. Both addresses are
  clickable. Show host and port without the URL scheme; open the full URL directly
  in the browser. Keep
  the local link available when LAN access is off, and disable LAN controls while
  Web access is off. Keep port editing in native settings.
  Console, Settings and About; Quit. Keep version and update controls in About.
  Status is Starting, Running, Restarting or Stopped; Restart Server stays visible
  but disabled during startup/restart. Update status labels and the restart
  action in place while the menu is open. On macOS, keep the menu open when
  restarting. Backend failure preserves the tray and last error tooltip until
  recovery. Closing browser tabs or Settings leaves the tray and daemon running.
  Keep browser status current while all windows are closed. Identify duplicate
  browser installations by a short ID; disconnected entries and read-only
  selection cannot be chosen. Confirm selection through daemon events.
- Menus and the platform modifier + comma open the independent native
  [Settings window](#settings). Updates use MyGo's updater,
  follow the app language and default to manual checks. macOS tray uses a template
  icon; Windows/Linux use colored icons.

### Landing page

- Layout in component Tailwind utilities; global stylesheet holds only theme
  tokens, background imports, base rules. Mobile-first, default breakpoints,
  standard scales.
- One centered static intro. Icon `w-24 sm:w-32` + wordmark `w-32`, `gap-5`, intro after `mt-8`,
  intro `max-w-lg`, main `max-w-3xl`.
- Heading "Your personal dashboard", medium neutral `text-2xl sm:text-3xl`
  `tracking-tight`. Three columns (`mt-5`, `gap-2 sm:gap-5`) for "Live
  updates" / "Track changes" / "Spot trends": muted medium `text-xs sm:text-sm`,
  small static accent symbols (decorative, `aria-hidden`), above phrases by
  default, beside from `sm` up, always one row.
- GitHub action after `mt-7`, then the themed waitlist action after `mt-5`;
  both use `w-56 min-h-12 px-6 py-3` pills. GitHub stays solid neutral.
  Waitlist success replaces its action with status, clears the redirect query
  and plays a brief celebration unless reduced motion is enabled.
  Icon shadow uses `drop-shadow-brand` (`0 8px 12px rgb(0 0 0 / 8%)`,
  `dark:drop-shadow-black/20`) — intentional exception to the shadow scale.
- Optical centering (more space below intro); short viewports scroll. Footer:
  two compact rows, `gap-1`, `max-w-sm` balanced attribution (softer,
  underlined repo link) + Privacy/Support separated by middle dot, links
  `min-h-8 px-2`, no brand header, no footer divider.
- Background uses shared light/dark tokens, an sRGB theme wash from above and
  the `page-background.css` masked grid, fixed to the viewport on long pages.
- Supporting pages: `max-w-2xl` column, plain headings, home link, own
  title/description/canonical URL. Shared landing footer holds Privacy +
  Support. 404 shares layout and action treatment.
- Icon: reuse `@newsnext/ui/assets/brand/icon.svg`; interface layers use
  `currentColor`, rasters stay in `public/icon/`. sRGB fallback + basic
  opacity for standalone renderers; no CSS vars / `oklch()` / `color-mix()`
  in the asset; no dark or themed variants.

### Feed information allocation

- Render [title segments](../skills/newsnext-sdk/references/source-authoring.md#fields-and-metadata)
  in authored order. Derive the annotation separately from the remaining facts.
- Reserve the current header, then allocate remaining facts in Feed order to the
  inline image and annotation. Relationship names such as author/artist/album have
  no special behavior. Details may use the first related entity as their header,
  independently of the card, while retaining the item title in the article.
- Deduplicate entities by namespaced ID, then URL; never by name or picture.
  Retain facts without reliable identity. Deduplicate picture URLs without hiding
  different entities' names; scalar values remain independent of images.
- Entity labels stay visible beside images through loading and failure, without
  rewrapping rows. Do not repeat entity images in body pictures for placement.
  Personal title/image overrides do not alter identity or automatic facts;
  resetting them restores automatic values.

### Shared tokens and surfaces

- Light `background` `#F7F7F7` (zenith gradient separate). Light `border`:
  `neutral-700` at 20% (`border-border/60`, `divide-border/50`); dark: white 10%.
- Light foreground `neutral-700`, muted `neutral-600`; emphasis via weight and
  semantic color, never near-black on pastel. Focus borders/rings use active
  `theme-400`, never neutral.
- Header Dynamic Island is the raised focal point; nav/search/refresh/time/user
  recede. The Board header uses opaque fills tinted with 8% of the Board
  theme, with a plain background on the expanded picker. Keep the highlights,
  gradients and shadows.
  Header pills use `shadow-sm` with `shadow-theme-400/15` in light mode and
  `/5` in dark mode. Hover strengthens the shadow to `/30` over 200ms unless
  reduced motion is enabled. Use border-box background clipping and origin.
- Search and settings flank the Header Dynamic Island, with search on the left
  and settings on the right before the clock. Both use a ghost Button with
  `island-pill`, a 40px control and a 20px icon. While the daemon reconnects, show
  the status inside the compact island and keep the Board visible.
- Depth comes from layered translucency. LiveCards,
  modals and nested modal surfaces have no hairline rings.
- Squircles for major/nested containers. Quiet decoration.
- Use Phosphor Bold for controls. Reserve Duotone for actions in the top-right
  corner of LiveCard and LiveWidget headers on both faces. Use a clockwise
  arrow for refresh and a counterclockwise arrow for reset. Keep the SVG paths
  in `packages/ui/src/components/icons.tsx` for Web and
  `apps/desktop/internal/app/icons.go` for native controls.
- Page spacing is 24px above the Header and 72px below Board content. `xs` = 30rem; Board horizontal insets
  are 24px at/above `xs`, 8px below. Below `sm`, the entire Board viewport
  scrolls horizontally without snapping, including empty space behind the Header
  and below the cards. Keep LiveCards 400px wide with 12px gaps and at least 20px at each end.
  Wider layouts wrap and follow the Layout gap setting.

### Scrollbars

- Use native scrollbars when both axes overlay. Otherwise use
  `overlayScrollbarsRef()` and combine it with existing refs in a ref array.
  Keep native scrollbar CSS intact. See `PERFORMANCE_GUIDELINE.md` for init rules.
- Custom: overlay (no layout), 8px track / 6px thumb / 1px inset, transparent
  track, rounded `foreground` thumbs 24% rest / 40% hover / 56% pressed.
  Reveal on scroll/pointer, hide after 800ms idle; stay visible during
  interaction and viewport keyboard focus. Reduced motion + forced-colors
  (`ButtonText`/`Highlight`) respected.
- Board viewport, board nav, Widget grid, both LiveCard faces, and embedded
  Widget docs use `scrollbar-hidden` — never custom instances there. Keep
  keyboard scroll, scroll refs, virtual lists. Widget docs never scroll; host
  panel owns scrolling.
- Tracks sit on the surface's outer edge. In Board dialogs, keep the
  horizontal inset inside the scroller so the track reaches the edge.

### App background

- `zenith-theme-400` wash from active board theme on main + related surfaces.
- `zenith-*` precomposes its stops against `--background` in sRGB to reduce
  Safari banding. Translucent surfaces use `zenith-base-background/70` instead
  of `bg-background/70` so the gradient includes the base exactly once.
- The blocking head script sets mode and color classes on `<html>` before entry.
  Keep `--background` on `<html>`. Set the body's background color to
  `--zenith-top-color` so browsers that read the solid fill under the gradient
  pick up the visible top-center color. The gradient derives this color from
  its stops and offscreen origin.
- Bootstrap loads global styles and copies the body's computed background color
  to `<meta name="theme-color">` before connecting to the daemon. Repeat this
  when the Board theme, appearance preference or system appearance changes.
- App icon color is a shared Workspace appearance preference. Browser and desktop
  favicons use the same canonical brand SVG variant, updated from confirmed daemon
  snapshots before Solid mounts and through SSE. Keep one static red 96×96 PNG
  favicon for Google Search; dynamic updates target only the SVG link. Board themes
  never change either icon.
- Extension toolbar icons follow the same shared App icon color over the existing
  browser HTTP event stream, including initial connection and reconnect. Bundle one
  32px PNG per color and let the browser scale it. Installation and
  extension-management icons stay red. Badge backgrounds use the same App icon
  color with white text; badge counts never override these global colors.

## LiveCard Surface Language

- Use a `shell` squircle with `bg-theme-400/45` and a nested `panel` squircle.
  Use `zenith-base-background/82 zenith-theme-400/70` in light mode and
  `zenith-base-background/70 zenith-theme-400` in dark mode. Scope source color class
  at card boundary; consume inherited `--color-theme-*` via static `theme-*`
  utilities, never runtime-built palette classes. Shades 100–900 available.
- LiveCards and Widgets share a soft upper reflection, a shaded lower edge
  and a shallow inset content panel on each rotating face. Keep the space
  behind the card clear during flips. Add a close shadow on the home Board
  only. Radar shadows each deck item and embedded previews stay flush.
- Keep `dialog-elevation` and `popup-elevation` on the unclipped outer shell.
  Put `dialog-surface` on the inner dialog. Use `flush` for edge-to-edge
  previews and `bare` when the content paints its own shell.
  Menus, selects and hover previews
  share `PopupViewport` for the highlight, padding, clipping and scrolling.
  Use `popup-surface` for capsules that can paint both effects directly.
- `primary` = app accent (never raw `theme-500`); explicit `theme-*` only for
  local palettes (source cards, theme choices, tonal gradients).
- `Card`/`Alert` stay on semantic background/foreground — no LiveCard color
  pair; hierarchy via translucent/theme-mixed treatments. Semantic surfaces
  from Tailwind palette vars, never raw OKLCH/hex copies. `muted` =
  LiveCard `neutral-400/10`; explicit shades only where tokens can't preserve
  card light/dark states.
- Theme palette (12, intentional): red, pink, fuchsia, purple, indigo, blue,
  cyan, teal, green, amber, orange, slate.
- LiveCard and LiveWidget shell/content padding is `p-2` (8px),
  including both faces, preset content, status bars and drag previews.
  Custom iframe scroll containers use `p-4` (16px); their HTML adds no outer spacing.
  Desktop card height
  `h-125` (500px); Radar-type surfaces may define their own.
- LiveCards and LiveWidgets share `CardFrame`, `CardFrontFace` and
  `CardBackFace`. Mount details on the first flip, retain edits across flips
  and give the drag handle to the visible face. The `live-card` Widget preset
  and LiveCards share `CardNewsList` for scrolling and item presentation.
- Use the same kind, Board ID and instance ID for moving and deleting a saved
  item from its back or the Island. Keep these actions out of drafts and picker
  previews. Edit parameters and display settings separately. Keep edited
  fields local while untouched values follow incoming changes. Preserve
  unfinished numeric input and validate its bounds without clamping.
  Reset previews the defaults. Undo restores the draft, Cancel discards
  the edit and Save applies it. Dim Save for unchanged or invalid fields.
  A Widget's card selection is independent of its ordinary parameter edits
  and resets.
  Show one row per selection with “Follow board” or the selected count.
  Open the shared Search dialog directly from this row. Highlighting a
  result previews the card front without drag or editing. Click or Enter
  toggles a draft selection without clearing the search. Confirm saves
  the field once. Cancel and dismissal discard the draft. Keep failed
  saves open for retry and leave the saved summary on the card back.
  Reserve a check indicator at the right of every picker row. A filled check
  shows membership independently of the neutral preview highlight. List
  checked cards as removable tags across the full width below the results,
  including cards hidden by the query. Announce the count to screen readers
  and collapse the row when empty. Reveal new tags without moving focus.
  Keep two rows at most on desktop and one horizontally scrolling row on
  narrow screens. Distinguish matching titles by Board or RSS hostname.
  Include RSS hostnames alongside the usual search terms.
  Keep the Board rule until the first card is chosen. Clearing the final
  check keeps the fixed selection empty. Restore “Follow board” in the footer.
- Outer shell: identity + actions. Inner panel: editable fields + content.
- When the feed scroller fills the panel, inherit the panel radius on the
  scroller itself. Keep its edge straight where it meets an inline status row.
- `FeedIcon` is circular, sized for context, and receives both icon and badge.
  Missing/failed icons use the shared geometric `bauhaus` SVG avatar, inheriting
  the card palette. Stable seeds preserve geometry across edits; LiveWidgets use
  Widget ID. Theme changes update shades without changing identity.
- Keep a single title line beside the icon and actions on both faces, with
  an 8px gap to the inner panel. Omit refresh times and subtitles from headers.
- On saved card backs, place the last successful update above the ID. Use the
  same full-width row for refresh and copy, with text on the left and an icon
  on the right. Offer refresh for available Feeds and Widgets with data, even
  before the first successful load. Disable the row while fetching and spin
  the icon when motion is enabled. Keep the back open after refresh and show
  failures alongside the previous update time.
- Actions: content-sized, background-free, shared `CardHeaderActionButton`;
  hover raises icon opacity only — no filled surface, no spacing growth.
- Show loading feedback while content is unavailable. Keep renderable data stable
  during background refreshes.
- Feed refresh failures remain visible even when previous data is available.
  Keep previous items readable with an inline error and retry/login action;
  reserve space for the message instead of covering items. Retain the failure
  through retries and clear it when a load succeeds.
- When a pinned extension disconnects, offer to flip the card to its picker.
  For an unavailable default, open Browser integration on loopback or direct
  remote users to Settings on the host. For saved cards and Widgets that use
  an extension, put the picker on the right of the Network heading inside
  expanded Permissions. Keep the collapsed summary text-only. Check the
  matching subscription rule for RSS. Allow following the default or pinning
  a saved connection. Show its name, falling back to a short ID for unnamed
  profiles of the same browser. Keep offline bindings visible until changed.
- The collapsed island shows the Board icon in `currentColor`. In the Board
  dialog, preview the draft color with `ThemeIcon` beside the name.
- Widgets: separate inline `CardColorSelector` (swatch at rest, compact
  six-column menu when editing, shared Select surface, circular hover/rings;
  never the board icon palette). LiveCards: no color editing (palette always
  from source).
- During drag, the island shows Board destinations and a separate trash target.
  Use the same Board folders as Radar in a horizontal strip. Preview the
  matching layer and reserve the first slot on hover. Show the layer total at
  the top right, excluding the incoming item. Pack Widget thumbnails
  and the incoming slot using their saved spans on an eight-column, four-row
  miniature grid. Cap tall Widgets at the preview height. Omit the source Board.
  Show up to four folders with edge scrolling. Keep folders at full size
  with 12px gaps matching the outer inset. Keep the full-height trash icon
  target fixed on the right and highlight it in red on drag-enter. Keep
  normal Board Nav visible and highlight only valid destinations.
  A Board drop moves the item to its matching layer without changing the current
  view. Commit immediately and shrink the drag preview into the reserved slot
  before closing the island. Skip the animation for reduced motion.
  Report only failures through the island. Only trash deletes. Entering
  the island cancels list ordering preview; drag end restores the title.
- The shared material lives in `packages/ui/src/components/card-shell.css`.
- Markers: shared column width stable across presentations. Timelines: shared
  rail + grouped relative labels. Rankings: numbered circular markers, brief
  post-refresh movement allowed. Unordered: quiet dot, item times as muted
  inline metadata, never rank movement.

### Blocked words

- Use the same saved rows and Add disclosure as Browser integration. Show
  the keyword with its scope icon, matching field and target. Expand one
  editor at a time directly below its row. Confirm removal in place.
  Open Add rule automatically when there are no saved rules.
- Manage rules in native Settings. Match item titles, bodies, visible
  information fields or all three. Apply rules everywhere, to a Source,
  Feed or saved LiveCard by ID, or by the displayed card title. Remove
  card-specific rules when deleting their card.
- Default to literal text. Give the item text and card title separate
  `.*` buttons for Go regular expressions without slash delimiters.
  Both modes ignore case by default. Keep invalid expressions editable,
  show the error beside the rule and disable Save. The daemon validates
  and compiles expressions when loading or changing rules.
- The daemon applies rules to outgoing Feed and card results, pushes,
  history, exports and structured Widget, Plugin and SDK results. Filter
  before search deduplication and pagination. Global rules cover bare news
  items. Scoped rules use the available origin. Shared history retains items
  visible on any owning card.
- Preserve original ranks, raw snapshots, history and read status. When rules
  change, reread saved card snapshots without collecting Sources again.
  Rank badges and movement use the original positions on the returned entries.
  Hiding a row leaves a gap and never counts as a move or an edit. Preview
  navigation follows the visible rows.

### News item preview

- Hover the item's left half for 300ms to open a left-anchored preview, including
  items without extended content. The full row remains a link; press never opens
  the popover. Pointer-safe gaps must not cover neighboring items. Changing items,
  disabling the trigger or losing pointer/window visibility cancels pending opens.
  Once the preview is open, switching directly between items updates its content
  and anchor immediately without another delay or exit/entrance animation. Reset
  the picture index and content scroll for the new item. Normal pointer departure
  closes after 100ms and preserves instant reopening for another 300ms. Expiry,
  explicit dismissal, scroll, window/visibility loss and source disposal restore
  the initial delay; canceled unopened intent never extends the grace window.
- Keep a 16px viewport margin, including inside Radar. Constrain and scroll content;
  allow trigger overlap when neither side fits. Text, Markdown and pictures share
  one composition. Pictures use a stable carousel whose active index carries into
  the viewer; picture/text opens the viewer, with title fallback for empty content.
- Expanded previews place media/detail side-by-side when wide and stack when narrow.
  Reading regions have zero minimum width; titles/URLs wrap while code/tables scroll
  horizontally. Below 640px use 16px margins/insets and compact header/footer;
  wider document insets are 24px. Footer controls stay visible and anchored right.
- Media gutters use light `bg-neutral-200/50` or dark `bg-neutral-800/25` over
  `neutral-900` (≈`#1B1B1B`); text uses `bg-background`. Keep title/detail visible
  without body text, and omit empty media columns. Media sits flush except for
  symmetric overlay-control clearance.
- Text-only: centered reading column, footer anchored to edge. Justified
  multi-line titles/body, natural last lines; titles 18px/500, body 16px/400.
  Footer left inline text gets small optical inset; right controls unmoved.
- Detail column: fixed identity header and footer, independently scrolling body.
  Use [Feed information allocation](#feed-information-allocation) and `FeedIcon`
  for identity; preserve card color through portals. Wide media/detail ratio ≈60/40.
- Inline metadata vertically centered in items + preview footers: 14px box for
  compact 12px, 20px box for expanded 14px; stat icons sized to text box,
  never baseline/edge aligned.
- Multi-item lists: prev/next controls immediately before original-link
  control; disabled at boundaries; carousel resets to first picture on item
  navigation.
- Media has no inner radius: the popover's 16px inset or expanded surface owns clipping.
- Compact rows `select-none` (predictable drag/click); both previews allow
  selection; post-selection-drag clicks never open expanded surface.
- Both carousels share wrapping controls and Left/Right navigation.
- Expanded images support wheel/trackpad and two-finger pinch zoom (1×
  minimum, no upper limit), anchored at the pointer or pinch center. Drag to
  pan with mouse or touch; constrain panning to image edges. Double-click
  toggles 2×/fit. Changing
  pictures resets zoom; carousel controls stay fixed outside image transforms.

### Shared Card behavior

- Cards and Widgets share `components/card-shell` for headers, metadata, params,
  board moves, removal confirmation, flip/focus and refresh feedback. Content
  and data adapters stay outside the shell. Drag preview never persists state;
  only valid drops commit, and Escape/outside drops cancel.
  `CardMetadataSettings`: Title/Description/Home/Badge both, + Color for
  Widgets only. Display overrides never change source identity; permissions
  and data diagnostics belong to adapter content.
- `CardFrontFace` supplies the header, news rows and iframe preview bridge
  with the same title, color, icon, badge and fallback avatar. A detail
  header for a specific entity uses that entity's own name and image.

### Next Layer surfaces

- The Board's create menu switches to Now for LiveCards and Next for
  LiveWidgets before opening the creator. Dismissing it keeps that layer.
- Render the searchable Widget gallery using the target Board's cards and
  default parameters. Scale the half-card grid to fit and use one column on
  phones. Hover or keyboard focus reveals a green plus at the top right.
  Activating the preview adds it immediately at its default size. On success,
  close the gallery and animate the preview into the new placement as the
  Board returns to the first slot. Keep the gallery open on failure.
- Use shared Pragmatic Drag and Drop and one ordered packing function for layout,
  drag/resize previews and reflow. Persist order and dimensions, not coordinates.
  Keep Widget and LiveCard drag identities distinct; trash requires the originating
  Board and entity IDs.
- Footprints in half-card units (`2×2` = 400×500 LiveCard).
  Widths 2–4 units → visible 400/612/824px at
  24px gutter, every viewport. Below `sm`, pack left to right in a 500px-high
  strip. Stack consecutive half-height Widgets in pairs with a 24px gap.
  Use the wider item for column width. Cap displayed height at two units
  without changing saved sizes. Otherwise center complete columns up to 4 cards;
  horizontal scroll when widest widget can't fit. Cells 212×262 incl. gutter;
  `2×1` = 400×238 after gutter. Width ≥2 and height ≥1; never backfill gaps.
- At drag start, capture the order and grab offset. Compute each insertion
  point while packing the other Widgets in their original order. Follow the
  nearest landing position. Switch only when another candidate is more than
  12px closer. Ties keep the current preview or the smallest order change.
  Leaving the grid restores the original order immediately. Re-entry starts a
  fresh preview. Keep the dragged slot subdued. Only a valid drop commits
  the preview. Viewport resizing reflows the grid without saving.
- Resize: right/bottom/corner handles, pointer capture, edges track cursor at
  pixel precision without slot transition (never lags). Clamp to manifest
  minimums, two-card width, grid right edge, max rows; neighbors still until
  release; grid grows so edge stays reachable. Release snaps to cell boundary,
  animates with 180ms ease (same as slot movement). Arrow keys resize one cell
  immediately. Transitions off only for navigation/pointer-resize/reduced
  motion. Dimensions change, order doesn't. Escape/cancel restores sizes.
  Honor the shared two-unit minimum width and manifest minimums.
- Both layers use a stationary `BoardItem` slot for measurement, visibility
  and sorting. Match the active slot by Board ID, item kind and instance ID
  from `BoardItemTarget`. Scatter moves its inner `data-board-transition`
  wrapper. Each drag context monitors its own kind and context ID.
- Keep a single horizontal `LayerViewport` throughout each visit, including
  loading, error and empty states. Enable sorting, resizing and slot transitions
  after entrance and disable them on departure. Next also requires a live
  daemon connection for sorting and resizing. Disconnecting cancels the
  gesture while retaining the grid. Navigation allows overflow. Settled
  layouts scroll horizontally only as needed.
- Both layouts use `useBoardLayoutDraft` for previews and pending saves.
  Discard a gesture on departure or when the saved order or sizes change.
  A late save response cannot replace a newer preview or its error.
- When a drag source becomes unavailable, cancel the floating preview and
  Island targets together. Ignore a late native drop even after reconnecting.
- Preserve iframe identity across geometry changes and disable pointer events
  during drag and resize.
- Now Layer keeps intrinsic centered card layout inside Next Layer's max width
  (≤ four-column row). Shared board container owns responsive insets; both
  layers fill below responsive header. Shared root viewport; no own vertical
  scroll or page padding. Narrow rows and oversized Next grids scroll horizontally.
  Header progress + scroll restoration stay consistent across layer switches.
- At the top or bottom, a fresh scroll beyond the edge reveals the previous
  or next Board in shortcut order. Commit on release or wheel idle after the threshold.
  Ignore momentum from reaching either edge and scrolls inside nested lists.
  Touch listeners stay passive so reversing a pull resumes native scrolling.
  When the entire Board fits vertically, pause beyond the threshold for
  180ms before releasing to switch Boards.
  The cue tracks touch directly and smooths wheel steps. Use the selected Board
  pill style in the destination Board color, with a white progress ring and
  only the destination name. Fill the ring and flip the arrow when ready.
  Allow slight retreat after arming. On commit, fade the same destination
  out as navigation begins.
- Route stores Board ID; each Board persists its active layer. Opening a Board,
  including Back/Forward, uses that preference. Layer controls/settings update
  it without adding history entries. Scroll positions are session-local per
  Board+Layer, restored after the incoming view mounts, not on route completion.
- Each Board or layer visit owns a distinct view. Use the same visit object
  for the keyed layout, scroll restoration and animation callbacks. A rapid
  return creates a fresh view even when the departing Board and layer match.
  Keep at most one outgoing view, pinned at its viewport position and inert
  until disposal. Keep the incoming view inert until scroll restoration settles.
  Preserve the departure if another navigation interrupts setup.
- Pin the outgoing view before restoring the incoming one. Restore vertical
  and horizontal scroll together on the frame after the Now row mounts or the
  Next catalog and grid measurement settle. Empty and error states also signal
  readiness. Apply starting styles before reveal and start both views from one
  document-timeline timestamp.
- Both phases run top-to-bottom, left-to-right within rows, with 15ms stagger per
  card; entrance starts 180ms after departure. Both last 480ms with
  `cubic-bezier(0.4, 0, 0.2, 1)`. Left cards move left, right cards move right,
  without vertical displacement. Long travel reaches 80px beyond the viewport;
  short travel is 30% of that offset. Departure increases from short to long down
  visible rows; entrance reverses it. One visible row exits short and enters long.
  Empty placeholders fade for the same duration; never scale or blur the page.
- Detail flips: front/back rotate independently, 600ms
  `cubic-bezier(0.4, 0, 0.2, 1)`, inactive face non-interactive + backface
  hidden. No shared 3D wrapper around scrollable content. Stationary container
  gets centered 1200px perspective; each face translates away by half its
  extent × |sin(angle)| so nearest edge stays at/behind plane (container-
  relative, resize-safe). Reduced motion: instant.
- Page load and revisits use the same scatter timing. On first load, limit how
  far a slow frame advances the opening third of the LiveCard entrance so the
  cards can still move into view after GPU startup. Restore native feed scrolling
  during that opening third. If a severe stall or repeated slow frames follow,
  briefly hold the cards near the edge while rendering catches up. Bound this
  wait on slow displays. Resume from the last sampled position when handing
  playback to the browser. Keep the panel corners visible and restore the
  list's rounded clip on arrival. On Board switches keep each list in its moving
  card until arrival, preserving the scroll offset on departure.
  Initial entrance and empty placeholders omit the navigation
  offset. Interrupted entrances exit from their current animated styles without
  added stagger. If a switch interrupts a stalled opening before handoff,
  advance both views on the same limited clock through the first third of the
  new entrance. Return to normal playback together.
- Blank space never switches layers on click. Use the shared control,
  shortcut or create menu to change layers. Escape never leaves Next Layer.

### Keyboard shortcut settings

- The native Shortcuts tab shows purpose, platform-aware binding and reset;
  use the control layout in [Settings](#settings).
  Recording starts from binding, preserves current, theme-ring capture state.
  Cancellation/clearing instructions stay in section description. Portable
  storage renders native modifier labels per platform. Cleared = disabled, kept
  in editor. Outside text entry, single-action commands own their key over
  focused buttons; single-key defers to text entry, modified globals (Search)
  stay active there. Users may remap/clear for native behavior.
- Hints read from saved bindings, never duplicated defaults; cleared bindings
  hide their hints. Prev/next board wrap the ordered list; default arrows work
  from page + focused tabs, directional keys preserved inside other controls.

### LiveCard reordering

- All Boards use full-header drag with clickable nested controls, an accessible
  card name and shared `card-drag-placeholder`; no separate drag buttons.
- Snapshot order/geometry at drag start. Resolve nearest row and slot midpoint
  from that snapshot, not animated positions. Neighbor translations use native
  180ms ease on outer items; navigation owns the inner wrapper. The list is the
  drop target, so valid releases dismiss the preview without returning it.
- Auto-scroll root Now Layer container vertically near viewport edges (fast PDD
  profile, perceptible beside full-height cards). Auto-scroll narrow rows horizontally.
- Leaving the list or entering trash clears preview and restores original order;
  re-entry resolves from the snapshot. Commit requires an active list target and
  in-bounds pointer; internal gaps may retain the last valid placement.
- Dragged card stays in layout at reduced opacity (original position readable).
- Use a compact Board-style thumbnail for the home drag preview. Keep the
  active header icon, theme and approximate proportions without a title. Use
  the Board's shadow treatment and a native squircle with a 32px radius where
  supported. Fall back to 16px rounded corners. Track the viewport pointer during
  scrolling and leave card bodies, frames and canvases mounted only in the original slot.

## Dialog Patterns

### Shared modal foundation

- Create/Edit Board fits its content up to 448px wide and
  `min(90dvh, 640px)` tall. Search is 508px tall and up to 808px wide.
  Keep 16px horizontal viewport margins below `sm`. Scroll the body
  independently of the title and actions. Confirmations fit content.
- Compose `DialogContent`, `DialogTitle` and `DialogDescription` from `@newsnext/ui/components/dialog`.
  Overlay: `bg-black/75`, no blur, 150ms fade. The centered shell uses a `shell` squircle,
  opaque `bg-background`, 8px inset and one `zenith-theme-400/60` wash. Content
  containers/scrollers stay transparent; stronger accents belong to controls.
  Escape/backdrop dismisses the modal; consequential tasks may provide Cancel.
  Anchored popovers have no modal overlay.
- Put the visible task title in a compact header on the shell. Compose
  `DialogHeader` and a transparent scroller inside `DialogContent`. Use a
  subtle Card for related settings. Command dialogs such as Search can
  hide the accessible title and description visually.
- Closing floating surfaces release pointer interception immediately, including
  backdrops. Exits retain animation DOM only, with bounded cleanup if playback
  completion stalls. Reopening cancels stale exit and focus-restoration work.
  Submenus own their exits and close with their parent; unopened siblings stay
  unmounted. Explicit close-focus prevention is respected.
- Dropdowns and selects use an opaque semantic background, a faint neutral
  outline and a restrained shadow. Use the shared popup and option corners,
  an 8px trigger gap, 32px rows, regular labels, an uncontained theme checkmark
  for selection and a subtle neutral wash for focus. Size to content.
- Destructive actions use shared inline two-step confirmation: neutral idle;
  armed destructive text, restrained fill, concise label and confirmation icon.
  Second activation executes; focus-away cancels. Header variant expands from
  icon to label over 150ms and resets after 3s.

### Single-column dialogs

- Use a transparent scroller in the shared modal shell with an 8px inset.
  Subtle Cards own 8px of padding. Keep 24px between sections and use
  `ConfigSection` for the 8px title-to-control gap. Disable controls while
  submitting, show failures inline with `role="alert"` and close on success.
  Omit introductory copy when labels suffice.
- Create and edit share one Board dialog with a left-aligned title. Group
  name and color above the settings with a 16px gap. Use a swatch radio
  group with a ring and check on the selected color. Switch from twelve
  columns to six below `xs`. Preview changes inside the dialog until saved.
  Preserve the draft and the chosen transfer destination across Board list
  refreshes. Disable transfer if that destination disappears.
- Put the opening layer (`Now`/`Next`) and automatic collection in two rows
  of a subtle Card. Show the interval in minutes beside the enabled switch.
  Keep Cancel and Create or Save at the bottom right.
- Edit mode puts deletion at the bottom left. Keep at least one Board.
  A separate step shows the saved Board and its content counts. Default to
  moving both layers to another Board when there is content. Deleting all
  contents requires explicit selection. Cancel or Escape restores the draft.

### LiveCard Board ownership

- Card back uses a single-choice Board picker. Its compact transparent trigger
  shows name and muted caret, small corners, neutral hover/open wash and theme
  focus ring. Selection performs one atomic move; disable rows while pending.

### Settings

- Settings render through MyGo native UI. For a loopback daemon, the Web gear
  opens the native window directly, including on cold starts. Category-specific
  `/settings/<tab>` links retain their destination and use the daemon's URL scheme.
  For a remote daemon, the gear shows its address and directs users to Settings
  on the host computer. LAN Web follows shared appearance and language settings.
- Use a reusable 760×560 content window with a 720×420 minimum, saved geometry,
  a hidden-inset native titlebar, system window controls and independent per-tab
  scroll. Settings follow the App's confirmed shared font family with system-font
  fallback. Scale all text by the shared font size relative to 16px. The
  dimensions below describe the default scale.
- The sidebar and detail share one continuous background. Allow the sidebar
  to grow from 208px to 260px for larger labels. Stack the current app icon,
  name and tagline above the tabs. Leave 20px below the macOS window controls.
  When height is limited, show only a smaller icon and reduce the gap. Hide
  the icon if needed to keep every tab visible. Keep Settings as the window title and tab list label.
  Navigation uses 34px rows, 18px icons, 13px/400 labels, 12px corners and 4px
  gaps. One neutral selection slides between tabs with a 280ms smooth spring,
  continuing from its current position when interrupted. Reduced motion switches
  immediately. Labels and icons darken or brighten with the selection's coverage.
  Hover leaves tabs unchanged. Keep vertical keyboard navigation, visible focus
  and accessible labels. Start detail content below a draggable titlebar with
  8px top and 20px side and bottom insets. The detail scrollbar has a 4px
  thumb in a 12px hit area. Reserve the 64px detail header for
  storage drill-downs with a back button and a 20px/600 title.
- Use #e9e9eb in light mode and #14171b in dark mode. Apply a 50% fill over
  the system's blurred window material where available.
  Use the solid background when the material is unavailable or Reduce
  Transparency is enabled. Switches, sliders, segments and focus highlights
  follow the selected App icon color. Groups use 16px corners and a translucent
  white fill (50% light, 6% dark). Align muted 12px/600 section headings with
  the row labels outside the group.
  Rows have a 52px minimum and 12px insets. Titles are
  13px/400 and stay on one line with their controls. Optional descriptions use a
  quiet 14px information icon in a 24px slot before the control. Keep that slot
  empty for rows without descriptions so controls align. For sections and
  standalone fields, place the same icon directly beside the heading or label.
  Keep errors, ongoing setup steps and destructive warnings visible inline.
  Hover shows a wrapping, theme-matched tooltip enclosing the original icon.
  Keep the tooltip's icon exactly aligned with the trigger's position and size.
  Expand right when space allows. Near the right edge, expand left if the
  title stays visible. Otherwise wrap within the space on the right. Expand
  upward near the bottom edge. The tooltip uses an opaque neutral fill, the shared glass
  surface's soft upper reflection, a faint close shadow and no outline. Use 12px
  corners and 8px insets. Inside, a muted 14px information icon sits beside
  wrapping 12px regular text at 80% ink with an 8px gap.
  Descriptions, buttons and section headings are 12px. Fields, picker
  options and shortcut labels are 13px. Segmented options are
  24px high, with a shared accent pill. The pill's position and width use the
  same smooth spring as sidebar selection. Label colors follow its coverage
  and hover leaves options unchanged.
- Neutral colors use the shared levels in `settings_palette.go`: text is 40%
  faint, 58% muted, 70% secondary, 80% body/control labels and 90% primary.
  Subtle fills use 2.5%, controls 4.5%, edges 6%, hover 8.5%, pressed 12% and
  slider tracks 18%. Full ink is reserved for interaction emphasis. Reuse these
  roles instead of adding nearby per-control values. Window, glass, reflection,
  shadow and accent opacity remain separate material settings.
- Language, silent startup, startup Board and icon source use
  the shared native picker. Closed triggers are 180×26px with neutral surfaces,
  regular 13px labels and 13px corners. Opening replaces the trigger with its
  selected option inside a 188px panel with 4px insets and 17px corners; do not
  duplicate the label or leave an empty trigger behind. Keep the selected option
  aligned with the trigger by limiting the viewport to available space above and
  below it, up to 260px total, and scrolling overflow with a visible scrollbar.
  Options are 26px high with 13px corners, a neutral hover/keyboard highlight and
  only a check for selection. Scrolling browses without changing the saved value.
  Theme color appears only for keyboard focus. Share 14px chevrons and check slots
  with the font picker.
- The font picker keeps its 180px search field and opens the shared 188px
  panel 4px away on the roomier side. Keep that side while filtering, including
  empty results. Align option text with the input and limit the list to 208px.
  Typing filters without saving. Enter or clicking commits, Escape restores
  the saved font, and empty searches show localized feedback. Keyboard highlights scroll into view.
- Switches have a 32×18px track and 14px thumb. Shortcuts use 38px rows,
  26px key buttons and 24px quiet resets.
- Controls follow Player's glass treatment: filled capsule buttons and selected
  segments have a faint curved upper reflection that fades at the sides; quiet
  resets have no reflection. Closed pickers, font fields and text inputs share
  action buttons' translucent neutral fill, hover/press feedback and reflection;
  never precompose their fill over the opaque window color. Expanded menus
  stay opaque for legibility. Light controls use a
  uniform translucent white surface, a diffuse low-opacity shadow and a thin
  white upper reflection,
  following the Header capsule's light glass. Preserve the accent beneath the
  white surface and paint it before labels. Hover, press and selection colors
  transition over 150ms. Keep focus strokes inside the control. Fields use neutral
  capsule fills.
  Sliders use a 4.48px neutral track with accent progress and a 16px white thumb,
  sharing switches' soft contact shadow and upper reflection. Use 8px horizontal
  padding so the thumb stays inside the hit area.
- Categories are General, Appearance, Shortcuts, Blocked words, Web access,
  Browser integration, Data & Storage, Advanced and About. Add space before Web access and About. General includes
  language, login startup, silent startup, startup Board, scrolling and notifications. Login startup uses an OS-backed switch. Silent startup uses
  a picker with Off, When launched at login and On every launch, defaulting to Off.
  Silent startup keeps the tray and backend running. Explicit app activation shows
  the main window, and settings links open their native destination.
  Notifications lists switches generated from the native notification catalog;
  the same declarations drive event delivery. MyGo requests system permission
  automatically on the first delivery. A test button sends a sample notification
  independently of type switches and backend availability; prevent duplicate
  requests while authorization is pending and show delivery failures inline.
  Closing Settings cancels pending test delivery. Store per-device overrides in
  `notifications.json` outside shared Workspace settings; default choices come
  from each declaration. The browser connection emits an offline event when the
  default extension disconnects. Keep that selection until the user changes it,
  even when another extension is connected or connects later.
  The desktop delivers one notification for that transition. Automatic
  collection pauses authored Feeds while offline and reports Feed failures
  once per stream until recovery. Built-in RSS keeps its own schedule.
  Shortcuts has its own tab for recording, clearing and resetting key bindings.
  Appearance includes system/light/dark mode and shared Layout choices ordered
  Comfortable, Standard, Compact. Compact is the default and retains the current
  Now Layer LiveCard Board gutter of 24px. Standard uses 40px and Comfortable
  uses 56px, independent of viewport width. Theme mode and Layout each have
  three illustrated radio buttons. Show each explanation in the standard
  help tooltip beside its section heading.
  Theme previews show the same miniature news list and centered Island in
  split, light and dark treatments. Layout previews use two rows of Board
  folder thumbnails with quarter-scale gutters. Scale both previews with the
  window and keep thumbnails the same size across all three densities.
  Use a 4px neutral frame and soft shadow for the selected preview and app
  icon. Use semibold for selected captions. The keyboard focus ring follows
  the preview while the caption remains clickable. Change horizontal and
  vertical card gaps together while keeping card dimensions and internal
  spacing fixed. Apply confirmed settings to the existing Board
  without remounting cards. Remember Board Scroll Position defaults to on.
  Turning it off clears session positions without moving the current view.
  Subsequent Board and layer visits start at the origin until re-enabled.
  Keep Timeline Position is enabled by default and
  controls scroll anchoring when new items arrive in LiveCard timelines.
  Both scroll help panels show a single short demonstration on hover. Show
  the final frame immediately with reduced motion. Place the demo above the
  explanation near the bottom edge and keep the icon over its trigger.
  Appearance also includes installed font family,
  12–24px content font size using a slider with 1px steps and a current-value label
  (16px marked as default), the canonical twelve app icons and Feed icon provider.
  Preview a localized headline and short body sample in the selected font
  at the live slider size.
  Keep the font-size draft local while dragging and save on release; keyboard
  adjustments save immediately through the same confirmed settings flow.
- About shows the runtime version and, when available, Check for Updates on the
  same row with the automatic update switch below. Place the website and support
  links in full-width rows in a second group. Put the copyright credit and
  license link together in the footer. Show the name and tagline above the
  version when the sidebar is compact. The App menu's About
  entry, tray About entry and `/settings/about` open this same native tab. Version
  information and update controls appear only here. About remains readable
  while shared settings load or a daemon request is pending.
- Browser integration shows one full-width row per saved connection.
  Show the system icon, name and a trailing chevron. Inset row hover fills
  by 4px. Match the chevron alignment and row height for manual browser setup.
  Mark only the saved default and offline connections. Explain the default
  in its tooltip. Clicking a row toggles its controls immediately below it
  and closes any other open row or setup. Keep the connection name field
  and Set as default action together. While editing, replace that action
  with Cancel and Save. Cancel discards the draft and keeps the row open.
  Show diagnostics beside the browser name in the expanded row’s tooltip.
- Reconnect waits for the original profile. Restoring a connection after
  reinstalling the extension requires choosing a replacement from an inline
  list and confirming it. Confirm removal in place. Both operations require
  an offline connection. If there are other saved connections, require
  a different default before confirming removal of the current default.
- Place a compact Add connection disclosure below the saved connections.
  Show Rescan at the opposite end of the same row while expanded. Use quiet
  text actions for secondary controls. Expand the list inline on first use.
  Keep saved connections visible. Only offer browsers without a saved connection
  in the list, followed by Other browser for manual setup. Clicking a browser
  toggles setup directly below it and closes any other setup. Closing the
  list clears the choice. Align controls with the browser name and keep
  them in view. Saving a new custom browser selects it for setup.
  Register the host with the bundled CLI and start waiting only after Connect.
  Show the Chrome, Edge and Firefox stores
  ([Browser Logos](https://github.com/alrra/browser-logos)) and GitHub Releases
  once at the top of the page. Disable stores without a listing.
  Profiles of the same browser share a host. Explain browser integration in
  the help tooltip beside Choose a browser. When Add connection is open with
  saved connections and no browser selected, use its tooltip to explain how
  installing the extension in another profile connects it automatically.
  Collapse the list when a new profile connects, unless the user is editing
  or setting up another browser. Reconnecting a saved profile leaves it open.
  Keep custom browser editing available on offline connections. Offer inline
  retry and diagnostics. Add and edit custom browsers inline. Use a segmented
  control for Chromium or Firefox and an editable configuration folder or
  Windows user registry key. Open a system file picker only when choosing
  an app or folder. Editing or removing a custom browser leaves its extensions
  and existing connections intact.
- Web access contains the Web and LAN switches, addresses and validated port
  changes. Respect read-only and environment-owned host/port
  settings. Copy addresses directly and show inline feedback beside the address
  for two seconds. Copying again resets the duration. Each LAN address can show
  a QR code for opening it from a device on the same network. Debounce port checks.
  Allow only the current available candidate and confirm availability when the
  daemon binds.
- Under Advanced, Network proxy controls outbound daemon requests for feeds,
  Widgets and scripts. Environment uses HTTP_PROXY, HTTPS_PROXY and NO_PROXY.
  Direct bypasses those variables. Manual accepts HTTP, HTTPS or SOCKS5 URLs
  with explicit ports and no credentials. Apply changes to new requests.
  Browser traffic and the restricted image transport keep their own routing.
- Advanced groups CLI installation, Console and logs.
  View, the top-level tray menu and Advanced open the same native Console.
  Use the Settings palette and title bar insets. Align server logs, commands
  and results in time, type, source and message columns. Mark the active block
  with a thin accent line. Follow new logs until the reader scrolls away.
  The filter button or Cmd/Ctrl+F opens text and type filters. Escape clears
  and closes them. Match whole blocks, including folded JSON and eval results.
  Reveal the first match, highlight matching text and temporarily expand its
  JSON ancestors. Keep the newest submitted command visible until filters change.
  Clearing output also discards pending results. Navigation and copy use the
  filtered list. Cmd/Ctrl+Up and Down move between blocks. Cmd/Ctrl+click
  toggles blocks, Shift+click selects a range and Cmd/Ctrl+A selects all
  filtered blocks when the list has focus. Copy whole blocks in display order,
  including folded values. Drag across rows to copy visible text with column
  spacing and JSON indentation. The JSON context menu copies a value, its path
  or the full JSON result.
  The command field grows from one to five lines. Enter evaluates the input
  with the bundled CLI. Shift+Enter inserts a newline.
  Leave Enter to the input method during composition. Show SDK member suggestions
  and argument hints after `client.`. While suggestions are open, Up and Down
  select a member, Tab inserts it and Escape dismisses the list. Suggestions
  never run code or change Enter behavior. Group each command
  with its output. Up and Down recall commands and restore the single-line
  draft. Keep up to 100 commands in memory across window closes and clears
  until the desktop app exits. Results stay in the window.
- Data & Storage shows measured file lengths in a segmented bar. Other includes the
  workspace, sidecars and reusable pages. Load source estimates separately in
  Manage storage. Rank sources and cards by the estimated space available
  to clear in the selected date range. Open a source to select LiveCards.
  Show each card’s title as it appears on the board. Group cards sharing a
  logical history stream, show all names and count its bytes once.
  List history with missing Source definitions, removed Feeds and deleted
  or unlinked cards above ordinary Sources. Assign each stream to the first
  applicable group in that order. Only a successfully loaded Source can
  establish that a Feed was removed. Preserve active card links and use
  the last collected title or Feed name for unlinked history.
  Built-in RSS and flat JSON definitions remain valid.
  Keep source and card selections separate. Confirm only the visible level
  using explicit stream keys.
  Include both dates in a custom range using local time. Keep the selection
  total and action visible during scrolling. Confirm once and compact once.
  Estimate shared pages proportionally and never promise exact disk savings.
  Read status follows the selected age. Temporary Feed responses clear in full.
  Confirm each separately. Refresh measurements after cleanup.
  Automatic retention is opt-in for history and read status independently.
  Missing Sources, removed Feeds and unlinked cards inherit the history period
  unless explicitly set to a different period or kept forever. Show the two
  base periods and a custom rule count. Use one dropdown per row with periods
  ordered from one day to Forever. Expand rules inline and show the effective
  default period in the menu when restoring inheritance.
  Apply the same group precedence as Manage storage and process all
  history periods in one transaction. Preserve offline snapshots
  and their backing observations in every cleanup path.
- Data & Storage owns the configuration folder entry under Manual migration.
  Open the active configuration root directly. Use the standard information
  icon tooltip to remind users to quit the app before migration. Keep the reset
  scope and irreversible warning visible beside a neutral Reset button.
  Confirm inline with a check icon and destructive styling. Ignore rapid
  double-clicks and disarm on Escape, focus loss or after three seconds.
  Only a confirmed reset atomically creates one Board and default settings.
- Shared settings remain daemon-owned. Apply only confirmed revisioned snapshots,
  reject older events, cancel work when the window closes, refresh after SSE
  reconnect, and obtain a fresh desktop session after listener/backend recovery.
  Show failures beside the affected operation and retain retry paths. App icon
  color is shared; update and CLI preferences stay with the native shell.
  Pending saves lock editing without dimming the content; unavailable backend
  connections retain the disabled appearance.

### Search dialog

- Compose command palettes with `CommandDialogContent` and `CommandPanel`.
  Supply `CommandGroup` and `CommandItem` children, an optional footer and a
  sibling `CommandPreview` for two-pane layouts. Keep result data and rendering
  in the caller. Highlighting controls the preview, while activation runs an action.
  Below `sm`, start with the full results list. Offer Preview in the search
  row and return to results on request or when the input regains focus.
  Keep the query, highlighted row, checked cards and footer in place. Load
  a narrow preview on demand and retain its editor while the row stays active.
  With no matches, hide the preview and Add action and center the empty state.

- Create LiveCard in the Board + menu shares the Search layout, input and result
  rows. Group Feeds by Source in catalog order. Show the Source title in the
  group heading and omit it from the row suffix. Hide groups with no matches.
  Search default Feed metadata and preview only the selected Feed as an
  editable draft. Keep saved edits per Feed while open. Only the explicit Add
  button creates a card on the target Board. On success, close the dialog
  and animate the draft preview into the new first slot in Now using the
  same transition as LiveWidgets. Keep the draft open on failure.
  Dismissing the dialog discards drafts.

- Two-pane locator: search + results left, selected card right. No visible
  title/header. Use a 4px shell inset and a 28px squircle around both panes.
  Omit the divider and extra preview padding. Keep the LiveCard's normal
  `400×500` size and a 400px left pane. Keep the title and description
  accessible to screen readers. Honor the saved Search binding without
  displaying shortcut hints.
  Results grouped by board in saved order, empty groups omitted. Rows: card
  title + source (board context from group heading); `12px` horizontal /
  `8px` vertical padding; title + source one row, title truncates first,
  source omitted when duplicating card title.
- The 48px search row aligns with the preview header. Keep the input transparent
  and borderless with a visible search icon. Autofocus on desktop. Below
  `sm` or with a coarse pointer, focus the dialog on open and after tapping
  a result so the keyboard appears only when the user taps the input.
  Use spacing and a subtle fade at both list edges instead of horizontal rules.
- Shell retains Board theme; result selection uses neutral muted fill without
  transitions or source colors. Keyboard selection updates the real card preview
  immediately. Hover only highlights; click selects for preview without closing,
  navigating or scrolling the Board.
- Preview header drag uses the shared drag image. Hide modal/backdrop and release
  pointer obstruction during drag so Board/trash remain available. Trash deletes;
  current-Board drop atomically transfers the result, with a quiet dashed target
  indicator. Omit decorative illustrations and helper copy.

### Radar dialog

- Show the originating connection below the deck and let the user rename
  that connection in place. Leave externally opened RSS subscriptions unbound.
- Radar uses a transparent launcher panel on desktop. Keep the
  hidden accessible title/description and opaque card backgrounds. Leave the space above
  the cards clear at rest and during horizontal swipes. Reveal the Board strip
  only on upward drag. Reuse the main card drag island's Board strip, tint
  and shadow. Keep up to four folders at full size with 12px gaps and
  matching outer insets. Collapse the strip on cancellation.
  Show the current Board first. Preview up to eight cards in Board order
  using their source colors. Keep the full wrapping Board name in a tab
  joined to the opaque preview so it stays legible over any desktop.
  Keep the hovered preview stationary and make room for the incoming card at the
  start of its first row. Scroll targets
  at the edges while dragging. Highlight the Board under the pointer and create
  only on release over that Board. Canceled and missed drops reset
  the card without saving. Center multi-card navigation below the deck.
  Keep destination selection local. Hide the desktop panel on Escape, blur
  or successful creation. Hide previous/next controls for one suggestion.
  Lift the stack into place, fan out the side cards and reveal controls last.
  Gather the cards on dismissal. After successful creation, shrink the selected
  card into the first slot and fade out the Board with it.
  Blur and reduced motion dismiss immediately.
- Use a 400px-wide preview, up to 500px tall, fitting within the viewport. Show
  loading feedback in the panel during discovery. Empty results dismiss the
  panel. Failures show retry controls. Fan suggestions to both sides of the
  selected, upright card.
  Side cards remain heavily overlapped, slightly smaller and tilted, showing
  enough content to distinguish them. Click an exposed card to bring it forward;
  only the front card's contents are interactive. Arrows and swipes cycle through
  suggestions. Keep the fan unclipped with no backing surface or hover expansion.
  Only card content scrolls, with no outer dialog scrollbars.
  Creation errors keep the dialog open for retry.

## Copy

- Use sentence case and aligned English, Simplified Chinese and Traditional Chinese catalogs.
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

- Playground groups real shared controls into Basics, Patterns and LiveCards,
  one registration per preview. Use local sample state, including disabled,
  empty and recovery cases. Global appearance affects portals; Reset remounts
  only the active example. Sidebar search covers names and descriptions.
  State headings are 12px muted; frames use 16px radius/inset, faint neutral
  borders and no page background. Components retain their own surface treatments.
- Island examples cover rest/hover/focus, Board selection, search/settings,
  clock, title states and full/narrow headers. Isolate open menus and interactions.
  Radar reuses the application deck with 1–12 local sample cards, count presets,
  navigation, editing and creation feedback; count/reset starts a fresh deck.
- Shared Button variants = `default`, `secondary`, `ghost`; sizes = `xs`, `sm`,
  `default`, `icon`. The default shape is a pill. Use `shape="row"` for a
  control inset in a panel. Contextual treatments compose (`CardHeaderActionButton`,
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
  appearance, 14% in dark). Inside source cards, `tone="theme"` follows source
  color; secondary stays neutral.
  Fields keep a neutral 5% foreground wash without inner shadows or gloss.
  Select triggers and input groups share that field treatment; inline editors
  retain the same wash and use the inline height. Buttons use 2px focus/validation rings; fields retain 3px.
- Checkbox and Switch hit-area expansion belongs to the interactive Control;
  root decorations must not intercept pointer input.
- Segmented radio groups speak board-nav-pill language: 4px gaps in shared
  island surface, muted inactive labels (contrast on hover only, no scale/bg),
  theme active pill, theme focus ring. The active pill reuses the default Button's
  `primary-surface` top highlight and inner glow, without an outer shadow.
  Active pill uses Board Nav's shared-layout spring, isolated per group.
  `PillGroup`/`pillGroupItemClassName`/`PillGroupIndicator` own
  container/item/background; semantics stay in owners. Theme selector is a
  separate palette control (color grid, logo choices, hover scale, moving
  marker; local RadioGroup semantics).

## Dynamic Islands

- Board Nav shows the current Board beside the create/import button. Click to
  edit. Lock the drag axis at the first movement beyond the click threshold.
  Horizontal drags center the current Board in cyclic order. For even counts
  put the extra Board on the narrower side. Hold this order through collapse
  without changing the saved order. Vertical drags open a column in Board
  order, wrapping at the end. Down starts with the current Board. Up starts
  with the previous one so it fits below the window edge.
  Scroll at viewport edges, clamp overshoot along the axis to the visible end
  and hold the highlight on sideways exit. Release selects the highlighted Board
  even outside the strip. Escape, pointer cancellation or window blur cancels
  the gesture. Load directly at the selected Board. Left and right arrows
  switch in place with a short label entrance. Reserve strip travel for
  dragging and settling. Layer the strip above adjacent header controls
  through collapse. Keep those controls in place and visible wherever the
  strip does not cover them.
- Keep the compact pill shadow as the strip widens. Use a thin contact
  shadow for the column. Avoid animating the strip shadow or interpolating
  shadow colors on other header pills during a Board switch.

- Clicking the collapsed Title Island at the top switches Now / Next Layer through
  Board navigation. The scrolled state keeps its scroll-to-top action. Board theme
  color is edited in the Board dialog.
- Expanded Title Island states use `TitleIslandFeature` for content, size,
  dismissal and priority. The shell owns progress and shape transitions.
  Direct manipulation takes priority over notifications.
- Compact centered controls expand in place. Use an opaque background with a
  4% theme wash in light mode and 5% in dark mode. Keep the short vertical
  highlight and inset top light (65% white light / 24% dark).
  Avoid surrounding rims, uniform borders, noise, refraction and animated specular.
- The compact island gains a wider ambient shadow when expanded. Hover strengthens
  contact shading only when fully collapsed. CSS owns shadow (200ms ease-out), Motion owns
  size/radius. Keep shadow on the unclipped shell and surface clipping inside.
- Collapsed shape is a pill; expanded is a progressive squircle:
  `corner-shape` → `clip-path: shape()` → `border-radius`. Static surfaces share
  `SquircleBox`. Callers provide layout/content, not extra washes, `island-pill`,
  competing radii or independent size transitions.
- During card drag, clip the moving targets inside the panel with regular
  rounded corners. Where CSS can divide lengths, paint the native squircle at
  its expanded pixel size and scale only the backdrop with the shell. Keep
  text, icons and drop targets at their normal size. The scaled backdrop uses
  the vertical gradient alone for its top light. Where CSS cannot divide
  lengths, let the surface follow the shell directly.
- Apply the search dialog's 28px squircle to the background only. Leave the
  preview outside the clip so the card can flip freely.
- Native integration states (attempts / unavailable / startup failure) stay
  distinct. Concrete connection errors inline with alert semantics, wrapping
  for long paths. Latest error retained through retries; cleared on success or
  disable.
- Header notifications expand automatically without blocking or taking focus,
  using alert semantics for errors. Dismiss success messages after 3s and
  other notifications after 8s. Collapse afterward without a separate toast.
- Tint the completed scroll outline with the active theme. Draw its outer
  glow with translucent strokes on the unclipped shell. Keep all strokes on
  the same progress path so the glow follows the outline and disappears at rest.
- Remounted content normally enters with brief scale, opacity and blur
  inside the clipped surface. For card and Widget drags, animate only the
  shell geometry. Swap panels directly and use a thin contact shadow until
  the shell finishes collapsing. Keep the title wordmark on its own layer.
- Keep the shell opaque during expansion and collapse. Listen for outside
  clicks and scrolls only while a dismissible panel is open.
