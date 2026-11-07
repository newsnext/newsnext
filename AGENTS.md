# Project instructions

This private Go and TypeScript monorepo is independent of the sibling NewsNext checkouts.

- `apps/desktop` owns the mygo Go shell, system WebView, menus, tray, windows and native lifecycle. Desktop settings use the main Web application's existing Solid settings dialog. App menus and the tray bring the main window forward and request that same dialog; do not create a separate settings window or HTML entrypoint. Shared settings continue using the existing HTTP/SSE client and daemon persistence; native bindings carry only local desktop preferences and OS actions. Native menus and desktop-specific text use generated mygo locale catalogs and follow the shared language preference. The Go host supervises one Go server child over a bounded JSON-lines lifecycle channel. Parent pipe EOF stops the child, and shutdown escalates only against that owned process. Native hosts bridge browser connections. Closing all windows keeps the background App and tray; explicit Quit stops the backend and pauses automatic startup until the App is opened manually.
- Keep desktop application sources under `apps/desktop/src`: the Go main package
  lives directly in `src`, platform helpers in
  `src/native`, and lifecycle contracts and their generator in `src/internal/protocol`
  and `src/tools/protocol`. Locale catalogs and embedded assets live in
  `src/locales` and `src/assets`. Keep build/development scripts in `scripts`
  and configuration at the package root; mygo's `main` points to `./src`.
- The Go shell owns a configuration-scoped OS lock and the desktop control
  endpoint. Keep both alive when its Go server child fails. The system tray shows the
  NewsNext Server's starting/running/restarting/stopped status and always offers
  Restart Server; disable it during startup/restart. Tray, application-menu and
  CLI restarts share one Go-supervised path that drains and replaces the Go server
  process while preserving the Go shell and main window.
  The user-facing service is NewsNext Server. Within its own tray, shorten labels
  to Server and Restart Server (localized) rather than repeating the product name.
  Keep the app version in About and the tray tooltip; keep runtime names and
  versions in diagnostics rather than the tray's normal product UI.
  Retry only on explicit Open/Restart Server/CLI start or
  restart, coalesce concurrent retries, drain the retired child, rotate the
  desktop session and reload the main page. Background browser/SDK requests
  report the failure without retry loops. Native CLI stop must also close a
  failed shell. The server retains its separate resource lock through database cleanup
  after parent EOF; a replacement waits for that lease before starting. Keep
  CLI launch serialization separate from native ownership and resource draining.
- `apps/daemon` is an independent Go module. It owns authoritative application
  mutations, Workspace persistence, SQLite, collection, Sources, framed IPC and
  LAN HTTP/SSE. Keep the service implementation, embedded SQL/contracts and Go
  test fixtures in `internal/server`, with tests beside their implementation.
  `cmd/newsnext-server` supports standalone development and desktop supervision;
  `cmd/validate-sources` owns the configuration validator entrypoint. `lifecycle`
  owns the typed child protocol shared with the shell.
  Keep service orchestration in Go using contexts, bounded concurrency, explicit
  transactions and graceful shutdown. `internal/script` embeds moejs for SDK,
  Source, Action and Insight scripts. Portable Source processing and presentation
  helpers are bundled from this checkout's TypeScript packages. Keep moejs
  entrypoints and SDK host bridges in `src/runtime`, development/verification
  clients in `src/tooling`, and build/generation commands in `scripts`.
- `apps/cli` owns the standalone Go command-line client and browser Native
  Messaging host. It speaks framed IPC directly. Script evaluation and SDK
  streaming belong to the Go server. Keep command parsing strict, identities
  shared, and browser privileges restricted. The CLI must not own daemon
  business logic or assemble its runtime assets. Generate Go identities and
  the native hello shape from this checkout's TypeScript contracts with
  `bun run --cwd apps/cli generate`.
- Tray menus use `mygo.Menu` and the platform's system menu items. Keep the shell cross-compilable; do not replace tray menus with self-drawn Go UI flyouts or add platform-specific menu libraries for decorative layout.
- Settings use five shared categories: General, Appearance, Sources,
  Connections and Data. Shortcuts and desktop update controls belong in General;
  theme mode and app icons in Appearance; CLI installation in Connections;
  native folder shortcuts in Data. Do not add tabs for single actions or static
  permission explanations. Window zoom stays in the native View menu.
  Font family and size persist in the Workspace's shared appearance settings,
  alongside theme mode. They apply in desktop and
  LAN Web through the daemon state. Configure them in the desktop Appearance
  panel using mygo's system font list; LAN follows without separate controls or
  browser font permissions. Fonts unavailable on a client use its system fallback.
  Keep local icon and zoom preferences separate. Font size scales typography
  without resizing the rem layout. The initial font is system default and the
  base size is 16px (12–24px). Cache native preferences in TanStack Solid Query;
  subscribe once before the initial read, share the snapshot across settings
  sections and reject older revisions. App menus retain
  a pending dialog request until the Web UI acknowledges opening, including
  main-window startup and backend reloads.
  Native bindings handle icon changes, CLI installation, updates and opening
  known folders; business settings keep using HTTP/SSE field patches. The
  lifecycle pipe remains free of business calls. Only the owned main page may
  obtain the desktop session. Never expose it to arbitrary pages or Insight frames.
  CLI installation is one in-flight operation with visible feedback and retry.
  Preserve the monochrome macOS tray template when changing icon colors, and
  never rewrite a signed App bundle.
- Desktop updates use mygo's WebView updater plugin. Keep update preferences in
  the native app's own storage, default to manual checks and follow the shared
  language.
  Do not prevent the updater's quit event: drain the owned Go server in `OnQuit`
  before mygo relaunches. A requested relaunch opens the App in the foreground
  so the ordinary explicit-stop pause is cleared by that new launch.
- Desktop packaging builds native `Resources/bin/newsnext-server` and
  `Resources/bin/newsnext` executables, with moejs script libraries and Web
  resources under `Resources/app/daemon`. The browser Native Messaging entry
  uses the same Go CLI (a relative symlink on Unix). It always selects the
  App's build identity. Do not generate launchers or connection files in the
  configuration directory. Bun is a development/build tool only; the installed
  App does not need it. Pin moejs in the daemon's own Go module. mygo Go stays
  pinned to `v0.7.5-0.20261104112557-7d8b4144ac85`; npm tooling/runtime stays at
  `0.7.4`. Use Go 1.27.3+.
  Strip shipped Go binaries with `-ldflags="-s -w"` during compilation, before signing.
- On Windows, launch the owned Go server with `CREATE_NO_WINDOW` while retaining
  its lifecycle pipes. Use an inset title bar with system window buttons and no
  permanent title/menu strip, matching the shared macOS page layout; native menu
  accelerators and Alt/F10 popup access remain available.
- `apps/web` owns Solid 2 presentation. Desktop, browser and Radar business requests/events use the daemon's existing HTTP/SSE application client directly. The main desktop uses a private per-process session supplied through generated mygo bindings; exact desktop origins require an owned native session even when ordinary Web login is disabled. Go bindings carry native actions and readiness only. Generate Web/native clients with `bun run desktop:prepare`; shared Go lifecycle declarations generate `apps/desktop/src/control.gen.ts` for verification tools. Never expose native bindings or the desktop token to custom Insight documents or iframes. Images and Insight resources use HTTP. Radar discovery uses a local session bound to its issuing browser or parsed RSS subscription. Deliver that session only to the owned main page through a revisioned native request; keep it out of route URLs and persistent storage. The main desktop session remains main-page-only.
- Desktop website links follow General → Open links: In NewsNext (Peek,
  the initial default) or In default browser (the OS URL handler). Native navigation
  and window.open requests go back to the trusted main Web page to apply the same
  preference through existing native actions. LAN Web retains normal navigation.
  Peek opens in one native overlay over the main window,
  with a shared MyGo toolbar and an untrusted WebView in the separate persistent
  `peek` session. Closing it leaves the main page intact. Keep native bindings,
  desktop credentials and application storage inaccessible to website content.
  Shift-click temporarily reverses the selected opening method without saving a
  new preference. Show its hint below the title and above the two options.
  Cmd/Ctrl/Alt-modified clicks, middle clicks, mail links and Feed login actions
  use the default browser even with Shift. Ordinary website popups stay in Peek;
  never trust their origins.
  macOS Peek appends Safari compatibility tokens using the installed Safari's
  version, because bare WKWebView omits the browser version and trips website
  version gates. Keep its system UA intact and other application pages unchanged.
  Match the Web preview dialog's 24px corners, desktop width and 75% black
  backdrop, with no background blur. Frame the webpage with an 8px border in the
  dialog background color; its inset page has 16px corners. Keep the toolbar
  inside that frame: back, forward, reload, an editable address bar, Reader,
  open in browser and close. The address display shows a 16px website icon,
  emphasized hostname and muted, truncated page title. Click to edit and select
  the complete URL; blur or Escape cancels editing, and Enter navigates to an
  HTTP/HTTPS address, adding HTTPS when its scheme is omitted.
  Navigation updates the address without replacing an active edit.
  Follow page titles through native events. Load favicon pixels once after DOM
  readiness inside the untrusted page, with bounded size/time and cancellation
  across navigation and close. Use a globe when the website icon is unavailable.
  Mirror the shared appearance preference to native chrome without persisting
  a second preference. Keep the native UI root transparent so the parent window
  stays visible behind the backdrop.
  MyGo clips the WebView to its 16px corners inside the opaque frame.
  Prepare the first frame before starting the same 150ms CSS ease
  whole-window fade and 95% to 100% panel scale on every platform. Keep the
  backdrop unscaled and the webpage's layout size fixed.
  Intercept close until the exit completes, cancel pending destruction when
  reopening, and bound cleanup when an occluded window stops drawing. Reduced
  motion skips the transition.
  The Reader toolbar button toggles between Off and Always
  for this website. Show those states with muted and filled button styles.
  Persist enabled website hostnames in desktop preferences; pages on other hosts
  keep their own defaults.
  Extract loaded content locally with Defuddle, sanitize it with DOMPurify, and
  show it in a reading layer with isolated styles while preserving the original
  document.
  Pages without readable content stay on the original site. Keep extraction
  cancellable across navigation and close. Bundle the injected reader from
  `src/reader` into `Resources/app/peek-reader.js`; it has no native bindings.
- Widget runtime and stylesheet assets live in `apps/web/public/insights`. The main HTTP server serves these assets and custom Insight files directly at `/insights/<id>/...`; do not introduce a separate Insight listener or proxy.
- Web builds generate Brotli/gzip sidecars for text assets. The daemon negotiates
  compression, caches content-hashed assets as immutable and revalidates shared
  Insight assets. Custom Insight files stay immediately editable; rewritten HTML
  uses a bounded cache keyed by verified file metadata. Retain path, size and
  sandbox checks when changing resource serving.
- Startup phase timings go to daemon logs; native backend and page timings go
  to desktop logs.
- `apps/extension` owns browser fetch, session access, request rules and Radar page inspection. Clicking its toolbar action opens the main App and requests the shared Radar dialog over Native Messaging. The same dialog reviews configured Source matches and RSS subscriptions, with editable card previews, Board selection and creation. Keep business calls on the daemon's HTTP API and native bindings limited to scoped-session delivery, readiness and window actions. Subscribe before reading the pending request, reject older revisions and acknowledge the current request after discovery completes. Only the owned main page may read or acknowledge the Radar session. Background browser connections never launch or foreground the App.
- Extension Radar matches configured Source Feed rules. Show the dialog after discovery; empty results keep the main App on home. Failures retain error and retry controls. RSS subscriptions use the runtime configuration's `rss:feed`; do not scan pages or probe URLs for RSS/Atom/JSON Feed, bundle a duplicate Feed definition, or add an RSSHub route catalog.
- Web settings identify their browser through the authenticated daemon client and
  the existing extension channel. Use a temporary per-document challenge and exact
  HTTP(S) origin checks in top-level tabs; return only the matching connection ID.
  Keep this identity separate from the application's selected browser, and do not
  expose a general page-to-extension RPC bridge or native credentials.
- RSS subscriptions use `newsnext://rss?add_feed=<encoded-feed-url>` or `newsnext-dev://rss?add_feed=<encoded-feed-url>` in development. The native shell accepts only the `rss` entry with an empty or root path and normalizes it to the local `/rss` subscription route before page navigation. Feed URL validation belongs to the daemon. RSSHub Radar can use its Inoreader template with `newsnext://rss` or `newsnext-dev://rss` as the instance domain; its appended `/?add_feed=` opens the same dialog. Retain the existing root instance addresses (`newsnext:///?` and `newsnext-dev:///?`) until its dedicated NewsNext entry is available upstream, using the same `add_feed` parameter. Cold starts retain the subscription until the backend and main page are ready. The native host requests discovery through the authenticated `/api/radar` endpoint; the daemon supplies its scoped session through the existing native callback. Serialize session replacement and native open requests so a failed open cannot block a later request.
- Creating a Radar LiveCard immediately hides the dialog and backdrop, then animates a temporary card into its target Board in the Now layer. Clone the preview before hiding it, use the created card's ID, and clean up the clone and target visibility on completion, cancellation or timeout. Reduced motion skips the flight; failed creation keeps the dialog open for retry.
- Desktop deep links use `newsnext:///<path>` for the Web Router's `/<path>`, preserving query and fragment; development uses `newsnext-dev`. Examples: `newsnext:///`, `newsnext:///board/<id>?layer=next`, and `newsnext:///?settings=connections`. Use `router.buildLocation` for parameterized links and `@newsnext/application/app-link` for local-route validation and scheme serialization. The shared Router validates `layer` (now, next) and `settings` (general, appearance, sources, connections, data); settings requests are consumed from the current route. The native shell validates the scheme and local route, brings the window forward, and retains the latest revisioned route until the Web UI acknowledges navigation. Startup arguments seed the latest valid route before forwarding through the configuration-scoped owner; consume MyGo's initial replay once while allowing subsequent activations of the same URL. Navigation failures retain the pending target and report through the existing Header notification. Register schemes through mygo packaging.
- Multiple browser extensions may connect. The first successful connection is selected automatically for all Feed fetch, request rules and automatic secrets; persist `selectedBrowserId` locally. New connections never replace a connected selection. If it disconnects, fall back to the earliest remaining connected browser; keep that fallback when the old browser reconnects. Settings permits explicit switching when multiple browsers are connected. Radar page inspection stays with its issuing extension. Cards retain only `historyScopeId`, not browser ownership. Ordinary Actions do not require a browser; local Feed callbacks may explicitly replace `context.fetch`. Capture the selected connection for each execution and reject stale browser results after a selection change.
- `packages/application` owns portable application models, UI helpers and action definitions; `packages/sdk` owns public clients, contracts, author helpers and configuration schemas.
  `packages/source-engine` owns portable Source validation, resolution and Feed processing. `packages/internal-contracts`
  owns Native Messaging and internal events. Feed catalogs and script host bridges
  belong to the daemon; the SDK must not depend on these private runtime packages.
- Keep `ApplicationData` canonical in the daemon. The Go Workspace serializes,
  validates and atomically persists mutations before publishing revisioned
  `{ revision, data, settings }` state; never maintain a second Native Workspace
  model. Existing Workspace files must use the current complete format; reject
  invalid files without rewriting them. The Web client uses a read-only Solid store over
  the shared state, with one initialization entrypoint and state reader across SSE
  reconnection and rejects older revisions. Shared settings use validated field
  patches applied against current daemon state; optimistic client edits roll back
  on failure and report the error. Action registration owns descriptors and
  execution together, with input, custom and result validation for every handler.
- `app.invalidateFeedRequests` only invalidates Feed request reuse. Keep saved
  LiveCard/Insight snapshots and retained history independent of this operation;
  do not present it as deletion of persistent caches.
- Bound reusable caches explicitly. TypeScript uses `LRUCache` from
  `@newsnext/shared/memory-cache`; Go uses purpose-specific bounded caches and
  `singleflight` for concurrent loading. TanStack Solid Query owns reactive UI
  queries, and SQLite owns persistent snapshots.
- Sources and their Feeds live in the daemon configuration's `sources/` directory (local development: `app-config.dev/sources`), not in this app repository. Do not bundle Feed definitions or depend on a configuration checkout for builds or tests. Registry management and synchronized registry loading are temporarily disabled.
- Do not import or generate files from sibling repositories. Do not run the global development `newsnext` wrapper for this checkout.
- Use `bun run cli <args>` here; this delegates to `go -C apps/cli run .`. Development uses `~/.config/newsnext.dev`; production uses `~/.config/newsnext`. Keep IPC and native host identities isolated from the archived checkouts. Never reuse archived databases or native host registration without an explicit request.
- CLI commands and options are defined in one Cobra command tree. Let Cobra/pflag
  handle parsing, argument counts, option help and spelling suggestions; keep
  application-specific identity, enum and timeout validation explicit.
  Expose `--config-dir`, `--db`, `--ipc-name`, and `--production` only in the
  development CLI. The installed production App's CLI omits and rejects those
  options according to its own bundle identity.
  The SDK skill is the primary agent interface. Agents load `newsnext-sdk` through
  their built-in skill support and read linked references relative to its
  `SKILL.md`. Maintain it in `skills/newsnext-sdk`; CLI builds ship that complete
  directory beside the executable, including inside the desktop bundle.
  Keep the entrypoint a short task index. Document each behavior in one focused
  reference. Keep only common Action examples and discover other Actions through
  `client.actions.list()`; generate configuration schemas from their owning contracts.
  Write the shipped skill for the installed App, using `newsnext` and discovering
  local directories with `newsnext status`. Keep checkout commands and environment
  selection here.
  The daemon reports effective local directories in status `paths`; CLI text,
  JSON, and SDK clients read those same values.
  Keep status diagnostic-only: report Source count, not Workspace data or Source
  definitions. Read business data through the corresponding Actions.
  `newsnext install-skill` creates `newsnext-sdk` directory symlinks to that guide
  under both `~/.agents/skills` and `~/.claude/skills`. An explicit directory
  replaces both defaults. Existing links to the same guide are a no-op;
  `--force` replaces only conflicting symlinks. Never replace real directories
  or files. Create the new link before replacing the destination link.
  Keep task workflows in the skill and structured business operations in SDK
  eval rather than expanding CLI arguments or duplicating the guide in help.
  CLI help uses `newsnext help [command]` or `<command> --help`, with focused Usage,
  Options and Examples; include Notes only for necessary usage constraints or
  consequences. Omit internal packaging, runtime and environment explanations
  from ordinary help. Keep copy direct and avoid repeating option descriptions.
  Name the user-facing service NewsNext Server. Keep lifecycle, installation,
  Insight creation and version output as short text, including when piped.
  Reserve `--json`/`--pretty` for status, doctor, Insight list and validation;
  logs support compact `--json`, and eval supports `--pretty` for script results.
  Structured reads show terminal summaries and use JSON when piped; `status`
  keeps its default text summary. `--json=false` forces text.
  Keep eval stdout/stderr and internal SDK/Native Messaging framing independent
  of presentation.
  Explicit JSON modes also report command errors as JSON on stderr, with a
  nonzero exit code and no success result on stdout. Validation findings stay
  on stdout even when invalid manifests cause exit code 1.
  Logs default to the latest 50 entries and exit; `--limit` accepts 0–500.
  `--follow` explicitly streams across restarts, using JSON Lines in JSON mode.
  Do not silently truncate JSON values or user-selected eval results.
- Runtime identities are defined in `packages/internal-contracts/src/environment.ts`.
  Development and production have separate config roots, IPC prefixes, extension
  identities and Native Messaging hosts (`app.newsnext.host.dev` / `app.newsnext.host`).
  The desktop build channel selects the default runtime identity; Vite loading is
  selected separately by `NEWSNEXT_DEV_WEB_URL` for development builds. Static
  verification bundles use development data with the production Web build.
  A packaged App keeps its build identity at runtime; CLI startup must not turn a
  production App into a development App or the reverse through environment overrides.
  After changing connection identities, rebuild/reload the extension and register
  its Native Messaging host again; restart the matching App manually.
- The local development config path `~/.config/newsnext.dev` links to the wrapper's `app-config.dev` submodule. It is runtime configuration only; building this app must not depend on that checkout. Keep databases, logs, generated runtime files, workspace state, and credentials untracked there.
- Use Go 1.27.3+ for the server, CLI and desktop shell. Use standard `net/http`,
  `database/sql` with modernc SQLite, fsnotify and Go XML/HTML/crypto primitives.
  The server owns database schema 21 and Workspace format 14. Preserve their
  existing semantics and reject unsupported formats without rewriting files.
  Workspace mutations serialize, validate and atomically persist before SSE.
  History writes remain transactional and the writer lease spans cleanup.
- Choose runtime placement by complete data flow. Go owns durable state,
  transport, scheduling, caching and final validation; moejs owns authored JS
  and continuous JS transformations. Web UI and extension code runs in the
  browser, independently of moejs. Empty-input, cached and script-free paths
  should bypass the VM. Measure VM entries, application host calls, transferred
  bytes and JSON conversions separately. Keep per-record loops in one runtime
  and preserve pull-based stream backpressure. Cache immutable compiled code
  in Go while keeping mutable VMs isolated between executions.
- Each script execution has a fresh moejs VM, a 256 MiB memory budget and a
  cancellable event loop. Permit four concurrent executions and at most 64
  queued executions. Reentrant SDK calls must fail with overload rather than
  deadlock when all VM slots are occupied. Track imported-file hashes per
  execution and invalidate changed modules. Preserve structured SDK errors and
  cancellation across Go/JS calls. Scripts are trusted local code with host
  filesystem/network access; they are not an OS sandbox. Source HTTP requests
  enforce the same declared network capabilities for native and browser fetch.
  The extension is a fetch transport with browser session access; `context.fetch`
  supplies ky helpers without its own per-host queue or additional restrictions.
  Preserve selected-browser leases and request cancellation across that transport.
  The SDK owns the shared ky factory in `@newsnext/sdk/fetch`. `client.fetch`
  and `context.fetch` use it; the browser/Go boundary transfers one request and
  base64 response bytes per attempt. Keep retries and HTTP timeouts in ky,
  without wrapping the same request in another daemon-side ky execution.
  The Go daemon owns one hostname scheduler shared across SDK clients, Sources
  and moejs VMs, for browser fetch and native HTTP. A hostname has one active
  request and at most one start in any rolling 500 ms window by default; other
  hostnames proceed independently. Ignore scheme/port and normalize hostnames
  before selecting the queue. Retries rejoin it. Preserve cancellation and
  retain rate history for the complete window when evicting idle host queues.
  Native requests hold concurrency until their response body ends or closes.
  Use `node:fs/promises` for author file I/O. Go supplies XML, HTML loader character
  decoding, `node:crypto` hashing/HMAC and random
  bytes through the script host; daemon services stay in Go. Add unsupported
  host capabilities at explicit Go boundaries instead of recreating a Bun
  daemon compatibility layer. Browser and portable SDK entries stay browser-safe.
- Optimize Feed execution for few VM entries and host calls. One uncached load
  enters moejs once and initializes only its selected Feed. Keep default merging,
  request URL/query rendering, ky, JMESPath, field transforms and HTML-to-Markdown
  together inside that execution. Go owns parameter normalization, metadata
  interpolation/URL resolution, RSS parsing, output validation/normalization,
  result assembly and LiveCard summaries. Capture the terminal collection once,
  preserving non-finite values and undefined metadata, then validate in Go after
  the VM returns; never round-trip the final normalized payload back into JS.
  Successful RSS fetch responses are parsed in the same private host call;
  raw Feed bytes stay in Go and parsed items enter JS once for HTML-to-Markdown.
  HTTP error responses retain their bodies for ky. Keep parsed-template and
  expression caches bounded. RSS input is bounded
  to 16 MiB; XML allows at most 100,000 elements and 256 nested elements.
  Snapshot reads and Feed cache hits must not acquire a script VM slot. Source
  execution requires the native runtime; keep Web parameter/metadata helpers,
  optimistic summaries and final-item validation portable. Preserve fixed
  semantic cases in `internal/server/testdata/feed.json`; the Go Feed tests
  cover native processors, and `bun apps/daemon/scripts/verify-feed-parity.ts`
  checks VM-local configuration and shared Web helpers. Assert application bridge
  call counts independently of Source feed count. TypeScript integration tests use an isolated Go
  test binary through `packages/source-engine/test/runtime.ts`; their Vitest
  setup builds the native host without starting an application service. Preserve
  JavaScript coercion, regex and WHATWG URL semantics.
- Generate native Action, Source and identity contracts from their owning
  TypeScript definitions with `bun apps/daemon/scripts/generate-go.ts`; never
  hand-edit `apps/daemon/internal/server/contracts.gen.json`. Keep generated-contract
  freshness checks and generated application mutation parity fixtures in validation.
  Regenerate parity fixtures with `bun apps/daemon/scripts/generate-parity.ts`. External SDK clients use standard Node child
  process APIs; embedded SDK clients use the Go host without spawning a CLI.
  Keep SDK request dispatch and history export in the Go server. Embedded clients
  use one cancellable host call for a single response and pull history export
  through the Go stream. Preserve response-count validation, structured errors,
  backpressure, iterator cleanup and cancellation.
  SDK requests use canonical daemon method names and flat request fields.
- Go caches Radar inspection plans and badge counts by catalog revision, URL
  and title, bounded to 128 entries and 8 MiB. Reuse plans between extension
  badges and discovery; read browser DOM data afresh for each discovery. Never
  cache browser sessions or page selections in those plans.
- Keep the persistent database `.writer-lock` files; never remove them while a writer is running.
- The product is unreleased. Accept current data and protocol formats; remove obsolete runtime branches, format migrations and aliases rather than preserving compatibility. Keep validation, cancellation and data-integrity protections.
- Keep code, comments and documentation concise. Remove redundant logic, tests
  and explanations when changing behavior. Describe the current design directly;
  omit reminders about removed behavior.
- Use semantic names for local bindings and parameters. Numbered placeholders
  such as `value3`, `props1`, `rest2`, and `cardStyle4` are forbidden and checked
  by the shared ESLint naming rule. Preserve meaningful domain numbers, protocol
  fields and generated identifiers.
- Use English in source and comments, Conventional Commits, and the current branch. Do not commit, push, add a remote, or modify wrapper submodule configuration unless requested.
- Run lint, type checks, builds and relevant existing tests. After changing SDK exports, public types or dependencies, also run `bun run --cwd packages/sdk verify:package` to check the packed SDK outside the workspace with strict declaration checking. Only add tests for meaningful pure logic; use isolated directories/databases for integration verification.
- The user starts development servers and the desktop App. Do not start or restart Vite, the daemon, the desktop App, or development watchers unless the user explicitly asks. Reuse existing services for verification; if a required service is unavailable, report it and provide the startup command. Never start a second user development server. Browser automation requires an explicit user request.
- Use the Rex CLI to locate and read existing development logs. They are usually
  in another tab (a Rex window) of the current session, sometimes split into
  multiple panes. Use `$REX_SESSION` when available; otherwise use
  `rex whoami --json` and `rex ls --json` to find the matching project session.
  Inspect tab and pane IDs with `rex session inspect <session-id> --json`, then
  read logs with `rex capture -s <session-id> -b <block-id> --trim --unwrap`.
- Follow the design guidance in `docs/DESIGN_GUIDELINE.md` for UI changes.
- Maintain development instructions here. Keep `README.md` to a short project overview, minimal startup commands, and a link to this file; do not maintain a second copy of the architecture or operational guide there.

## Development commands

Run commands from this checkout.

- Install dependencies with `bun install --frozen-lockfile`.
- `bun run dev` runs Vite and the desktop App together. Use `dev:web`,
  `dev:desktop`, `dev:daemon`, or `dev:extension` for focused development;
  `dev:daemon` is repository tooling, not a shipped CLI command. Run `dev:web`
  alongside focused desktop/daemon development. These development hosts require
  Vite at `http://127.0.0.1:3012` and do not build or fall back to a static Web UI.
  Desktop and browser pages load Vite directly;
  WXT (`dev:extension`) builds the browser bridge. Vite owns
  HTML, modules and HMR and proxies API/Insight requests to the daemon. The host
  records the Vite origin in build.json during preparation, so reopening the
  development App manually keeps the same frontend without inheriting the
  development command's environment. Vite must be running.
  The host supplies `frontendOrigin` to the daemon for Web-page redirects;
  the daemon must not proxy frontend requests or implement HMR. It keeps serving
  APIs and sandboxed Insight resources independently of Vite. Vite listens on
  `0.0.0.0:3012` for LAN development; its proxy checks the daemon's LAN access
  setting and preserves the requested LAN host for password enforcement. Web
  redirects retain that host while selecting the frontend port. Never turn LAN
  traffic into trusted loopback requests or trust forwarded peer headers.
  Desktop packaging copies Insight scripts/styles for development; standalone
  packaging builds its Web UI once before assembling it with the runtime.
  mygo watches Go and prepared resources; the desktop development script watches
  desktop native inputs and daemon/CLI/runtime package sources, and replaces
  the prepared Go binary and script libraries after each successful build. Solid changes use Vite HMR. Keep frontend assets in the
  prepared resource tree, served through mygo's protocol for desktop and the daemon
  for LAN access; do not embed a second copy into the Go executable. Build-time
  binding generation must not launch the service or touch user data: initialize runtime
  resources in `App.WhenReady`. Restart `bun run dev` after dependency changes.
  Prepare resources in a private staging directory. Development publishes changed
  files with atomic renames and keeps retired paths until the next clean startup,
  so MyGo can finish copying an earlier resource snapshot. Packaged builds use
  a clean resource tree. Ignore generated artifacts and tests in the runtime
  watcher, and never rewrite unchanged generated files.
  Restart `bun run dev:extension` after changing its compiler plugins or dependencies.
- `bun run build` builds the SDK, Web UI, daemon, CLI, and extension.
  `bun run build:desktop` builds the native App and installer on its target
  OS/CPU. Go cross-compilation
  checks shell portability; it does not verify another platform's packaged runtime.
- Run `bun run lint`, `bun run typecheck`, and `bun run test` for validation.
- Development keeps Solid's runtime checks enabled. Its full performance tracks
  adapter is opt-in because recording every reactive scope adds substantial UI
  work. Start `NEWSNEXT_UI_PERFORMANCE_TRACKS=1 bun run dev:web` only when collecting
  Solid performance tracks; ordinary development and native Dev windows leave it off.
  `bun run sources:validate` validates development Sources; pass a Source
  directory explicitly to validate another configuration.
- `bun run verify:desktop` builds a standalone desktop verification bundle and checks
  it with isolated data. It uses the development identity and the same optimized
  static Web build as production; it does not use Vite.
  Verification artifacts go to `apps/desktop/build/verification`, separate from
  release artifacts in `apps/desktop/build/<platform>`. Prepared runtime resources
  also have separate development, production and verification directories, so
  packaging cannot replace the running development App's identity or assets. It verifies the shipped
  runtime and child lifecycle without launching a GUI.
  Native launch checks (`verify:build <app> --native`) require an explicit user
  request and isolated data.
- After a production extension build, load `apps/extension/dist/chrome-mv3`
  and register its browser bridge with
  `bun run cli install-native-host chrome --production`.
- Use `bun run cli <args>` for checkout operations. The desktop App's
  **Install Command Line Tool…** menu installs its bundled native Go `newsnext` client.
  Configure Web and LAN access in **Settings → Connections**.

## Solid 2 presentation

- `apps/web`, `apps/landing`, `packages/ui`, `packages/primitives` and `packages/cmdk` use Solid 2. Core
  reactivity and stores come from `solid-js`; DOM rendering and types come from
  `@solidjs/web`. JSX uses `preserve` and `jsxImportSource: "@solidjs/web"`.
- Keep the catalog's Solid core, DOM and compiler versions aligned at
  `2.0.0-rc.20`; upgrade the set together
  after checking peer dependencies and runtime behavior. TanStack's Solid 2
  prereleases must stay compatible with that set. Pin signals to the same
  `2.0.0-rc.20`. Keep the asynchronous-mount DOM regression when changing
  this set; it previously caught a signals/runtime mismatch during catalog updates.
  Do not add a second renderer.
- `packages/primitives` owns the local MIT-licensed TS/TSX source derived from
  Kobalte core alpha.4 and its utilities. Its source provenance and pinned upstream
  commit are in `packages/primitives/UPSTREAM.md`. Maintain this source directly;
  do not restore `@kobalte/core`, `@kobalte/utils`, Bun patches, compiled source
  copies or an upstream synchronization step. Import its public subpaths through
  `@newsnext/primitives`; `packages/ui` owns styled controls and floating presence.
  Dismissable layers register from a ref-dependent effect and clean up the
  captured node. HoverCard attaches pointer listeners directly in the effect
  phase and returns their removal callback. Preserve the dialog Escape/focus
  and hover preview/page-retention DOM regressions.
  Derived control IDs and menu handlers must use getters or accessors; native
  field registration belongs to the primitive's reactive lifecycle. Controlled
  dialogs without a `DialogTrigger` must retain default opener-focus restoration,
  and explicit close-focus prevention must be respected.
  Popper reads placement, middleware options and callbacks in `createEffect`'s
  compute phase, then positions from that snapshot. `createTrackedEffect` cannot
  evaluate lazy compiled prop getters safely. Cancel stale positioning results
  when its refs/options change or its owner disposes.
  Closed surfaces leave the dismissable-layer stack immediately while their DOM
  finishes its exit, so a second Escape reaches the parent. Selectable pointer-up
  handlers respect `defaultPrevented`; opening a select beneath a stationary
  pointer must not commit the newly exposed option.
- Build NewsNext controls in `packages/ui` on the local accessible primitives.
  Use `tailwind-variants` for slots, sizes and visual variants. Compose static
  classes and overrides through the Solid-aware `cn` helper; do not wrap static
  classes in base-only recipes or create recipes inside JSX. Position floating
  controls on their primitive root (`placement`, `gutter`, `shift`). Keep native
  inputs, labels, keyboard operation, focus restoration and disabled semantics.
- Use `dynamic()` factories from `@solidjs/web`, created once per component
  instance, for reactive tags/components. Use a direct component for immutable
  choices; do not add the deprecated `<Dynamic>` wrapper or a separate selector
  memo. Use the static option only for inputs known to be immutable; keep
  merged primitive props reactive instead of inspecting their proxy shape.
- Keep the two required browser deprecation exceptions: `keyCode === 229` with
  `isComposing` protects IME boundary events; the `execCommand("copy")` fallback
  supports LAN HTTP/WebViews without Clipboard API access. Do not remove those
  behaviors merely to eliminate a diagnostic. Other deprecated APIs need current
  replacements and validation.
- Components run once. Read changing props and store fields in JSX or memos;
  pass accessors or getter properties to hooks. Context values must be stable
  objects with getters. Use keyed `For` for records that survive replacement or
  reordering; its keyed child receives an accessor. Keep drafts in writable
  derived signals when external input changes must reset them.
- `createEffect` separates tracked computation from imperative application.
  Capture dependencies in its first function and consume the captured values in
  the second. Put DOM measurement and subscriptions in the settled/effect phase,
  return their cleanup, and retain an owner for reactive computations. Refs run
  before DOM insertion. Use `untrack` only for intentional one-time reads.
- Create scrollbar directives with `overlayScrollbarsRef()` under the element's
  owner; ref callbacks only assign the node. Measure delayed/portal nodes from
  a ref-dependent effect. Keep floating roots alive through closing and interrupted
  reopening; do not key their owners by `open`. Native event handlers must read
  changing callbacks when the event arrives. Scoped hotkeys wait for a non-null
  target instead of temporarily registering on `document`.
- State writes are staged. Mutate Solid stores through their draft setter and
  use `reconcile` to preserve record identity. Clone daemon snapshots before
  adoption so UI edits cannot mutate authoritative or rollback state. Keep the
  revisioned application-state client responsible for optimistic mutations and
  rollback. Do not restore Jotai or a hook compatibility layer.
- TanStack Solid Query owns remote data, request deduplication and freshness;
  its options are accessors. One card result uses `["card", cardId]`. Preserve
  saved snapshots while refreshing, pause missing definitions, and bound full
  card reads to six concurrent requests. Keep summaries separate from full
  content reads. See `docs/PERFORMANCE_GUIDELINE.md`.
- Each panel owns its loading, stale content and error UI. Read queries through
  `displayQuery` so an uninitialized disabled request cannot suspend grid
  readiness. Read reactive inputs before a parse-only `try` block; pending
  reads must propagate rather than becoming validation errors. Capture scalar
  effect dependencies directly; deep snapshots are for mutable data records.
- Resolve Solid's development diagnostics at their source; consult its installed
  `CHEATSHEET.md` and `skills/reactivity-diagnostics/SKILL.md`. Do not suppress
  warnings to make a migration appear complete. DOM tests use the client build;
  server unit tests use a separate Node-environment Vitest project.
- Validate bottom-of-page refreshes in the native App after changing scroll
  restoration or Board transitions.

## Landing website

- `apps/landing` owns the public marketing, privacy and support website, independently of the daemon Web UI.
- Run `bun run dev:landing` or `bun run build:landing` from this checkout. Deployment is explicit via `bun run --cwd apps/landing deploy`.

## Desktop release preparation

- The future public update repository is `newsnext/app`. Signing configuration is
  intentionally unset until release preparation; no update signing key is tracked
  or generated automatically. Set `NEWSNEXT_UPDATE_PUBLIC_KEY` to the canonical
  base64 Ed25519 public key for production packaging. Development and verification
  builds omit the update feed even when that variable is set.
- Generate the signing pair before the first public release with the pinned
  `mygo keygen` tool. Keep the private key outside the checkout and in release
  secrets. Supply its contents through `MYGO_UPDATER_PRIVATE_KEY`; never commit it
  or add it to runtime resources. Preserve this key across releases.
- `bun run build:desktop:release` validates the signing pair, matching desktop/app
  versions and the version's nonempty section in `CHANGELOG.md`, then builds local
  signed installers, whole-App archives and update manifests.
  The command does not upload,
  publish, tag, commit or trigger a workflow. Desktop packaging remains native to
  its target OS/CPU; Go cross-compilation does not prove another platform's bundle.
- For macOS public distribution, configure `NEWSNEXT_MACOS_SIGNING_IDENTITY` and
  `NEWSNEXT_MACOS_NOTARY_PROFILE` with the release machine's Developer ID and
  notary keychain profile. These are separate from the Ed25519 update identity.
- macOS installer customization uses Bun and macOS's disk tools. The small
  `src/assets/dmg/layout.dmg` template holds the approved Finder metadata and
  a blank background slot, without an App. Preserve that slot's file ID when
  writing the generated Retina background; update the template and `dmgLayout`
  together when changing geometry. `scripts/dmg-artwork.ts` owns the 600×400
  artwork, following the landing page's typography, red-400 wash and outcome
  illustrations, with quiet label backplates.
  Run `bun run --cwd apps/desktop preview:dmg` for `apps/desktop/build/dmg-preview.png`.
  Desktop builds fill the template with MyGo's signed App without changing
  its update archives, sign/notarize the final image when configured,
  and refresh its SHA256SUMS entry. Notarized builds submit both images.
- Before publishing, open the repository, verify every intended platform's
  artifacts and update signatures, and keep the tag, package versions and changelog
  aligned. Publishing or uploading requires an explicit user request. GitHub's
  normal latest-release feed excludes prereleases; alpha builds therefore do not
  advertise a stable release until one exists. Update the whole App, including Go shell/server,
  moejs libraries, CLI and Web resources; keep configuration and data outside it.
- Run desktop action and preference tests with `go -C apps/desktop test ./... -count=5`.
  Keep persistence tests isolated. Browser and actual window interaction require
  an explicit user request; builds and non-GUI runtime checks do not prove layout.

## Workspace ownership and checks

- Brand SVG originals live in `packages/ui/src/assets/brand`. Landing and Web UI import these directly. Run `bun run assets:generate` after changing the original or shared theme palette and commit the generated Web/extension public icons and native runtime variants in `apps/desktop/src/assets/icons`. `assets:check` checks freshness without writing files and is included in `verify`. Native bundle icon formats remain generated by desktop packaging from the same original.
- Web development tooling uses `@newsnext/daemon/development`; do not import daemon implementation files through relative paths.
- `bun run build` builds the application and landing website. `build:app` builds SDK, Web, daemon, CLI and extension; native installers remain explicit via `build:desktop`.
- `bun run verify` runs repository lint, type checks and tests. Root tests discover apps and packages automatically; CLI and daemon use their own test configurations.
- Component previews use the existing Web development server at
  `http://127.0.0.1:3012/playground.html`. The standalone Solid entry in
  `apps/web/src/playground` owns the fixture list and local preview state; it does not
  initialize the daemon connection or persist preview edits. Keep it outside
  production build inputs and reuse real controls and LiveCard presentation.
  Register previews in `fixtures.tsx`; keep examples in the adjacent focused
  modules. Show meaningful states side by side with labels, including open,
  selected, disabled, empty, validation, loading and failure states; inspecting a
  state must not require interacting with another example. Keep each example's
  state independent. Open floating surfaces use isolated preview frames that
  follow the page theme. Card edits and failure simulations use local callbacks.

## Current data formats

- Application data is v14, Native Messaging protocol is 46, export format is v10 and SQLite schema is v21.
