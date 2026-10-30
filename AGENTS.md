# Project instructions

This private Bun monorepo is independent of the sibling NewsNext checkouts.

- `apps/desktop` owns the Electrobun shell and native app lifecycle. Use Bun and the system WebView; keep rendering in `apps/web` and persistence in the daemon. The desktop host loads the daemon module in its own Bun process; native hosts only bridge browser connections and request startup. The packaged native host starts the desktop app in the background; keep a menu bar icon while its daemon runs. Closing a window keeps the background app; quitting the app stops its embedded daemon and pauses automatic startup until the app is opened manually.
- `apps/daemon` owns the embedded daemon, persistence, collection, Feed execution and LAN HTTP server. It exports explicit host/client interfaces for the desktop and CLI; it does not depend on either entrypoint. Its build produces backend code and runtime assets independently of the Web build. Desktop packaging assembles Web and Insight assets around that bundle.
- `apps/cli` owns command parsing, IPC client commands and the browser Native Messaging host. It must not own daemon business logic or assemble daemon runtime assets.
- Desktop packaging builds the CLI, daemon, Workers and lightweight host interfaces as one split Bun module graph. Keep runtime assets beside those shared chunks; the desktop shell loads `host.js` instead of bundling another copy. Native protocol validation must stay independent of manifest/AJV validation.
- `apps/web` owns React presentation. Desktop application calls, SDK requests, and events use Electrobun RPC; browser and popup clients use HTTP. Both transports share the daemon's application client. Images and custom Insight resources use HTTP. Access-token login is temporarily disabled by default; popup tickets still bind Radar to its browser context.
- Widget runtime and stylesheet assets live in `apps/web/public/insights`. The main HTTP server serves these assets and custom Insight files directly at `/insights/<id>/...`; do not introduce a separate Insight listener or proxy.
- `apps/extension` owns browser fetch, session access, request rules and Radar page inspection. Render its popup through the daemon's iframe, never React or LiveCards bundled in the extension.
- Multiple browser extensions may connect. The first successful connection is selected automatically for all Feed fetch, request rules and automatic secrets; persist `selectedBrowserId` locally. New connections never replace a connected selection. If it disconnects, fall back to the earliest remaining connected browser; keep that fallback when the old browser reconnects. Settings permits explicit switching when multiple browsers are connected. Radar page inspection stays with its issuing extension. Cards retain only `historyScopeId`, not browser ownership. Ordinary Actions do not require a browser; local Feed callbacks may explicitly replace `context.fetch`. Capture the selected connection for each execution and reject stale browser results after a selection change.
- `packages/application` owns portable application models, mutations and action definitions; `packages/sdk` owns public clients, contracts, author helpers and configuration schemas.
  `packages/source-engine` owns portable Source validation, resolution and Feed processing. `packages/internal-contracts`
  owns Native Messaging and internal events. Feed catalogs and module Worker bridges
  belong to the daemon; the SDK must not depend on these private runtime packages.
- Use `LRUCache` from `@newsnext/shared/memory-cache` for reusable in-process caches.
  Give each purpose its own typed instance and an explicit `max` or `maxSize`; set
  `ttl` only when the data expires. Use `fetchMethod` for asynchronous loading and
  request deduplication. These caches are local to each process or Worker;
  React Query owns reactive UI queries and SQLite owns persistent snapshots.
- Sources and their Feeds live in the daemon configuration's `sources/` directory (local development: `app-config.dev/sources`), not in this app repository. Do not bundle Feed definitions or depend on a configuration checkout for builds or tests. Registry management and synchronized registry loading are temporarily disabled.
- Do not import or generate files from sibling repositories. Do not run the global development `newsnext` wrapper for this checkout.
- Use `bun run cli <args>` here. Development uses `~/.config/newsnext.dev`; production uses `~/.config/newsnext`. Keep IPC and native host identities isolated from the archived checkouts. Never reuse archived databases or native host registration without an explicit request.
- Runtime identities are defined in `packages/internal-contracts/src/environment.ts`.
  Development and production have separate config roots, IPC prefixes, extension
  identities and Native Messaging hosts (`app.newsnext.host.dev` / `app.newsnext.host`).
  The desktop build channel selects the default runtime identity; Vite loading is
  selected separately by `NEWSNEXT_DEV_WEB_URL` for development builds. Static
  verification bundles use development data with the production Web build.
  After changing connection identities, rebuild/reload the extension and register
  its Native Messaging host again; restart the matching App manually.
- The local development config path `~/.config/newsnext.dev` links to the wrapper's `app-config.dev` submodule. It is runtime configuration only; building this app must not depend on that checkout. Keep databases, logs, generated runtime files, workspace state, and credentials untracked there.
- Target Bun 1.4.4+ exclusively for the desktop host, CLI, daemon and subprocess SDK client. Use Bun.serve with Request/Response and bounded, cancellable Web Streams; use Bun.file for byte I/O and Bun.spawn for subprocesses. Use Bun.XML for XML parsing, including OPML imports through the board.importOpml Action. Use HTMLRewriter for linear HTML rewrites; keep DOM parsers where querying or traversal is required. The UI uploads OPML text; parsing and Board creation belong to the daemon. Disable HTTP idle timeouts per request only for SSE and accepted long-running operations. Retain node: APIs where their semantics are useful (atomic filesystem operations, OS integration, framed sockets and Worker startup message queues); these run on Bun and do not establish Node runtime support. Browser/extension code and portable SDK entries must remain browser-safe. Use bun:sqlite and Drizzle; preserve data semantics. Transactions must be synchronous and execute mutations explicitly. Do not add Node runtime compatibility paths.
- Keep the persistent database `.writer-lock` files; never remove them while a writer is running.
- The product is unreleased. Accept current data and protocol formats; remove obsolete runtime branches, format migrations and aliases rather than preserving compatibility. Keep validation, cancellation and data-integrity protections.
- Use English in source and comments, Conventional Commits, and the current branch. Do not commit, push, add a remote, or modify wrapper submodule configuration unless requested.
- Run lint, type checks, builds and relevant existing tests. After changing SDK exports, public types or dependencies, also run `bun run --cwd packages/sdk verify:package` to check the packed SDK outside the workspace with strict declaration checking. Only add tests for meaningful pure logic; use isolated directories/databases for integration verification.
- The user starts development servers and the desktop App. Do not start or restart Vite, the daemon, the desktop App, or development watchers unless the user explicitly asks. Reuse existing services for verification; if a required service is unavailable, report it and provide the startup command. Never start a second user development server. Browser automation requires an explicit user request.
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
  supplies `frontendOrigin` to the daemon for popup URLs and Web-page redirects;
  the daemon must not proxy frontend requests or implement HMR. It keeps serving
  APIs and sandboxed Insight resources independently of Vite. Vite listens on
  `0.0.0.0:3012` for LAN development; its proxy checks the daemon's LAN access
  setting and preserves the requested LAN host for password enforcement. Web
  redirects retain that host while selecting the frontend port. Never turn LAN
  traffic into trusted loopback requests or trust forwarded peer headers.
  Desktop packaging copies Insight scripts/styles for development; standalone
  packaging builds its Web UI once before assembling it with the runtime.
  Hutch watches the parent directory of each watch entry. Keep cross-package
  watch paths absolute, exclude package build outputs, and never watch monorepo-root
  files such as bun.lock: that scans unrelated Web files and generated outputs.
  Restart `bun run dev` after dependency installation; Web source changes use Vite
  HMR, while desktop/daemon/runtime source changes rebuild and relaunch the App.
- `bun run build` builds the SDK, Web UI, daemon, CLI, and extension.
  `bun run build:desktop` builds the native App and installer.
- Run `bun run lint`, `bun run typecheck`, and `bun run test` for validation.
  `bun run sources:validate` validates development Sources; pass a Source
  directory explicitly to validate another configuration.
- `bun run verify:desktop` builds a standalone desktop verification bundle and checks
  it with isolated data. It uses the development identity and the same optimized
  static Web build as production; it does not use Vite.
  Native launch checks require an explicit user request and isolated data.
- After a production extension build, load `apps/extension/dist/chrome-mv3`
  and register its browser bridge with
  `bun run cli install-native-host chrome --production`.
- Use `bun run cli <args>` for checkout operations. The desktop App's
  **Install Command Line Tool…** menu installs its bundled `newsnext` launcher.
  Configure Web and LAN access in **Settings → Connections**.

## Landing website

- `apps/landing` owns the public marketing, privacy and support website, independently of the daemon Web UI.
- Run `bun run dev:landing` or `bun run build:landing` from this checkout. Deployment is explicit via `bun run --cwd apps/landing deploy`.

## Workspace ownership and checks

- Brand SVG originals live in `packages/ui/src/assets/brand`. Landing and popup import these directly. Run `bun run assets:generate` after changing the original and commit the generated Web/extension public icons. `assets:check` checks freshness without writing files and is included in `verify`. Native icon formats remain generated by desktop packaging from the same original.
- Web development tooling uses `@newsnext/daemon/development`; do not import daemon implementation files through relative paths.
- `bun run build` builds the application and landing website. `build:app` builds SDK, Web, daemon, CLI and extension; native installers remain explicit via `build:desktop`.
- `bun run verify` runs repository lint, type checks and tests. Root tests discover apps and packages automatically; CLI and daemon use their own test configurations.

## Current data formats

- Application data is v14, Native Messaging protocol is 43, export format is v10 and SQLite schema is v21. The one-time browser model conversion is complete; retain only current-format validation in application code.
