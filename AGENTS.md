# Project instructions

This private Bun and Go monorepo is independent of the sibling NewsNext checkouts.

- `apps/desktop` owns the mygo Go shell, system WebView, menus, tray, windows and native lifecycle. Desktop settings use the main Web application's existing React settings dialog. App menus and the tray bring the main window forward and request that same dialog; do not create a separate settings window or HTML entrypoint. Shared settings continue using the existing HTTP/SSE client and daemon persistence; native bindings carry only local desktop preferences and OS actions. Native menus and desktop-specific text use generated mygo locale catalogs and follow the shared language preference. The Go host supervises one Bun backend child over a bounded JSON-lines lifecycle channel. Parent pipe EOF stops the child, and shutdown escalates only against that owned process. Native hosts bridge browser connections; only production hosts request App startup. Closing all windows keeps the background App and tray; explicit Quit stops the backend and pauses automatic startup until the App is opened manually.
- `apps/daemon` owns persistence, collection, Sources, Workers, IPC and LAN HTTP. It exports explicit host/client interfaces without depending on desktop or CLI. The desktop Bun child loads the daemon module; no daemon business logic belongs in Go.
- `apps/cli` owns the standalone Go command-line client and browser Native Messaging host. It speaks framed IPC directly without Bun or JavaScript in the CLI process. JavaScript evaluation and SDK streaming belong to the Bun daemon; `__sdk` relays its typed data/error/end frames. Keep command parsing strict, identity/config-root semantics shared, and browser privileges restricted. The CLI must not own daemon business logic or assemble daemon runtime assets. Generate Go identities and the native hello shape from this checkout's TypeScript contracts with `bun run --cwd apps/cli generate`; never maintain a second set of identity constants.
- Development Native Messaging hosts only connect or wait for the existing dev backend; they must never launch the desktop App, including during mygo rebuilds. The user-owned development command controls App startup. Production browser hosts retain background App startup.
- Tray menus use `mygo.Menu` and the platform's system menu items. Keep the shell cross-compilable; do not replace tray menus with self-drawn Go UI flyouts or add platform-specific menu libraries for decorative layout.
- Settings use five shared categories: General, Appearance, Sources,
  Connections and Data. Shortcuts and desktop update controls belong in General;
  theme mode and app icons in Appearance; CLI installation in Connections;
  native folder shortcuts in Data. Do not add tabs for single actions or static
  permission explanations. Window zoom stays in the native View menu.
  Keep local icon/zoom preferences separate from shared settings. Cache native
  preferences in React Query; subscribe once before the initial read, share the
  snapshot across settings sections and reject older revisions. App menus retain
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
  language. Background browser startup never enables development updates.
  Do not prevent the updater's quit event: drain the owned Bun child in `OnQuit`
  before mygo relaunches. A requested relaunch opens the App in the foreground
  so the ordinary explicit-stop pause is cleared by that new launch.
- Desktop packaging builds the daemon, Workers and Bun host as one split module graph, and separately compiles the native Go CLI into `Resources/bin/newsnext`, with runtime assets beside the shared chunks. Its `Resources/bin/newsnext-native-host` entry uses the same Go client (a relative symlink on Unix) and always selects the App's standard development or production identity. Browser manifests point directly into the App; registration must not generate launchers or connection files under the configuration directory, or support custom host names, databases or IPC endpoints. The bundle contains a script runtime built with official non-AOT `bun build --compile --trim`; JIT, dynamic JS/TS imports, computed eval, Workers and runtime APIs remain available while Bun development CLI commands are removed. Full compiler platform packages are pinned to `1.4.4-canary.20261029.1` and revision `da867c60bf0bcbf9d6d36994f8ca0efa42075115`; do not substitute a mutable canary or the global Bun. mygo Go and npm tooling/runtime are pinned to `0.7.3`; use Go 1.27.3+. The script runner preserves script arguments but imported scripts have `import.meta.main === false`, so shipped entrypoints execute unconditionally.
- `apps/web` owns React presentation. Desktop, browser and popup business requests/events use the daemon's existing HTTP/SSE application client directly. The desktop uses a private per-process session supplied through generated mygo bindings; exact desktop origins require that token even when ordinary Web login is disabled. Go bindings carry native actions and readiness only. Generate Web/native clients with `bun run desktop:prepare`; Go lifecycle declarations in `apps/desktop/internal/protocol` generate the Bun control types. Never expose native bindings or the desktop token to custom Insight documents or iframes. Images and Insight resources use HTTP. Popup tickets bind Radar to its issuing browser context.
- Widget runtime and stylesheet assets live in `apps/web/public/insights`. The main HTTP server serves these assets and custom Insight files directly at `/insights/<id>/...`; do not introduce a separate Insight listener or proxy.
- `apps/extension` owns browser fetch, session access, request rules and Radar page inspection. Render its popup through the daemon's iframe, never React or LiveCards bundled in the extension.
- Multiple browser extensions may connect. The first successful connection is selected automatically for all Feed fetch, request rules and automatic secrets; persist `selectedBrowserId` locally. New connections never replace a connected selection. If it disconnects, fall back to the earliest remaining connected browser; keep that fallback when the old browser reconnects. Settings permits explicit switching when multiple browsers are connected. Radar page inspection stays with its issuing extension. Cards retain only `historyScopeId`, not browser ownership. Ordinary Actions do not require a browser; local Feed callbacks may explicitly replace `context.fetch`. Capture the selected connection for each execution and reject stale browser results after a selection change.
- `packages/application` owns portable application models, mutations and action definitions; `packages/sdk` owns public clients, contracts, author helpers and configuration schemas.
  `packages/source-engine` owns portable Source validation, resolution and Feed processing. `packages/internal-contracts`
  owns Native Messaging and internal events. Feed catalogs and module Worker bridges
  belong to the daemon; the SDK must not depend on these private runtime packages.
- Keep `ApplicationData` canonical in the daemon. `WorkspaceStore` serializes,
  validates and atomically persists mutations before publishing revisioned
  `{ revision, data, settings }` state; never maintain a second Native Workspace
  model. Existing Workspace files must use the current complete format; reject
  invalid files without rewriting them. The Web client uses read-only atoms over
  the shared state, with one initialization entrypoint and state reader across SSE
  reconnection and rejects older revisions. Shared settings use validated field
  patches applied against current daemon state; optimistic client edits roll back
  on failure and report the error. Action registration owns descriptors and
  execution together, with input, custom and result validation for every handler.
- `app.invalidateFeedRequests` only invalidates Feed request reuse. Keep saved
  LiveCard/Insight snapshots and retained history independent of this operation;
  do not present it as deletion of persistent caches.
- Use `LRUCache` from `@newsnext/shared/memory-cache` for reusable in-process caches.
  Give each purpose its own typed instance and an explicit `max` or `maxSize`; set
  `ttl` only when the data expires. Use `fetchMethod` for asynchronous loading and
  request deduplication. These caches are local to each process or Worker;
  React Query owns reactive UI queries and SQLite owns persistent snapshots.
- Sources and their Feeds live in the daemon configuration's `sources/` directory (local development: `app-config.dev/sources`), not in this app repository. Do not bundle Feed definitions or depend on a configuration checkout for builds or tests. Registry management and synchronized registry loading are temporarily disabled.
- Do not import or generate files from sibling repositories. Do not run the global development `newsnext` wrapper for this checkout.
- Use `bun run cli <args>` here; this delegates to `go -C apps/cli run .`. Development uses `~/.config/newsnext.dev`; production uses `~/.config/newsnext`. Keep IPC and native host identities isolated from the archived checkouts. Never reuse archived databases or native host registration without an explicit request.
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
- Use Go 1.27.3+ for the CLI and desktop shell. Target Bun 1.4.4+ exclusively for the daemon, desktop Bun child and subprocess SDK client. Use Bun.serve with Request/Response and bounded, cancellable Web Streams; use Bun.file for byte I/O and Bun.spawn for subprocesses. Use Bun.XML for XML parsing, including OPML imports through the board.importOpml Action. Use HTMLRewriter for linear HTML rewrites; keep DOM parsers where querying or traversal is required. The UI uploads OPML text; parsing and Board creation belong to the daemon. Disable HTTP idle timeouts per request only for SSE and accepted long-running operations. Retain node: APIs where their semantics are useful (atomic filesystem operations, OS integration, framed sockets and Worker startup message queues); these run on Bun and do not establish Node runtime support. Browser/extension code and portable SDK entries must remain browser-safe. Use bun:sqlite and Drizzle; preserve data semantics. Transactions must be synchronous and execute mutations explicitly. Do not add Node runtime compatibility paths.
- Keep the persistent database `.writer-lock` files; never remove them while a writer is running.
- The product is unreleased. Accept current data and protocol formats; remove obsolete runtime branches, format migrations and aliases rather than preserving compatibility. Keep validation, cancellation and data-integrity protections.
- Use English in source and comments, Conventional Commits, and the current branch. Do not commit, push, add a remote, or modify wrapper submodule configuration unless requested.
- Run lint, type checks, builds and relevant existing tests. After changing SDK exports, public types or dependencies, also run `bun run --cwd packages/sdk verify:package` to check the packed SDK outside the workspace with strict declaration checking. Only add tests for meaningful pure logic; use isolated directories/databases for integration verification.
- The user starts development servers and the desktop App. Do not start or restart Vite, the daemon, the desktop App, or development watchers unless the user explicitly asks. Reuse existing services for verification; if a required service is unavailable, report it and provide the startup command. Never start a second user development server. Browser automation requires an explicit user request.
- Use the Rex CLI to locate and read existing development logs. They are usually
  in another tab (a Rex window) of the current session, sometimes split into
  multiple panes. Use `$REX_SESSION` when available; otherwise use
  `rex whoami --json` and `rex ls --json` to find the matching project session.
  Inspect tab and pane IDs with `rex session inspect <session-id> --json`, then
  read logs with `rex capture -s <session-id> -b <block-id> --trim --unwrap`.
- Follow the copied design guidance in `docs/DESIGN_GUIDELINE.md` for UI changes.
- Maintain development instructions here. Keep `README.md` to a short project overview, minimal startup commands, and a link to this file; do not maintain a second copy of the architecture or operational guide there.

## Development commands

Run commands from this checkout.

- Install dependencies with `bun install --frozen-lockfile`.
- `bun run dev` runs Vite and the desktop App together. Use `dev:web`,
  `dev:desktop`, `dev:daemon`, or `dev:extension` for focused development;
  `dev:daemon` is repository tooling, not a shipped CLI command. Run `dev:web`
  alongside focused desktop/daemon development. These development hosts require
  Vite at `http://127.0.0.1:3012` and do not build or fall back to a static Web UI.
  Desktop, browser pages and extension popup frames load Vite directly; Vite owns
  HTML, modules and HMR and proxies API/Insight requests to the daemon. The host
  records the Vite origin in build.json during preparation, so reopening the
  development App manually keeps the same frontend without inheriting the
  development command's environment. Vite must be running.
  The host supplies `frontendOrigin` to the daemon for popup URLs and Web-page redirects;
  the daemon must not proxy frontend requests or implement HMR. It keeps serving
  APIs and sandboxed Insight resources independently of Vite. Vite listens on
  `0.0.0.0:3012` for LAN development; its proxy checks the daemon's LAN access
  setting and preserves the requested LAN host for password enforcement. Web
  redirects retain that host while selecting the frontend port. Never turn LAN
  traffic into trusted loopback requests or trust forwarded peer headers.
  Desktop packaging copies Insight scripts/styles for development; standalone
  packaging builds its Web UI once before assembling it with the runtime.
  mygo watches Go and prepared resources; the desktop development script watches
  desktop Bun/native inputs and daemon/CLI/runtime package sources, and replaces
  the prepared module graph after each successful build. React changes use Vite HMR. Keep frontend assets in the
  Bun resource tree, served through mygo's protocol for desktop and the daemon
  for LAN access; do not embed a second copy into the Go executable. Build-time
  binding generation must not launch Bun or touch user data: initialize runtime
  resources in `App.WhenReady`. Restart `bun run dev` after dependency changes.
- `bun run build` builds the SDK, Web UI, daemon, CLI, and extension.
  `bun run build:desktop` builds the native App and installer on its target
  OS/CPU, including that platform's pinned Bun runtime. Go cross-compilation
  checks shell portability; it does not verify another platform's packaged runtime.
- Run `bun run lint`, `bun run typecheck`, and `bun run test` for validation.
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
- Before publishing, open the repository, verify every intended platform's
  artifacts and update signatures, and keep the tag, package versions and changelog
  aligned. Publishing or uploading requires an explicit user request. GitHub's
  normal latest-release feed excludes prereleases; alpha builds therefore do not
  advertise a stable release until one exists. Update the whole App, including Go,
  Bun, Workers, CLI and Web resources; keep configuration and data outside it.
- Run desktop action and preference tests with `go -C apps/desktop test ./... -count=5`.
  Keep persistence tests isolated. Browser and actual window interaction require
  an explicit user request; builds and non-GUI runtime checks do not prove layout.

## Workspace ownership and checks

- Brand SVG originals live in `packages/ui/src/assets/brand`. Landing and popup import these directly. Run `bun run assets:generate` after changing the original or shared theme palette and commit the generated Web/extension public icons and native runtime variants in `apps/desktop/assets/icons`. `assets:check` checks freshness without writing files and is included in `verify`. Native bundle icon formats remain generated by desktop packaging from the same original.
- Web development tooling uses `@newsnext/daemon/development`; do not import daemon implementation files through relative paths.
- `bun run build` builds the application and landing website. `build:app` builds SDK, Web, daemon, CLI and extension; native installers remain explicit via `build:desktop`.
- `bun run verify` runs repository lint, type checks and tests. Root tests discover apps and packages automatically; CLI and daemon use their own test configurations.

## Current data formats

- Application data is v14, Native Messaging protocol is 43, export format is v10 and SQLite schema is v21. The one-time browser model conversion is complete; retain only current-format validation in application code.
