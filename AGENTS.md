# Project instructions

This private Bun monorepo is independent of the sibling NewsNext checkouts.

- `apps/desktop` owns the Electrobun shell and native app lifecycle. Use Bun and the system WebView; keep rendering in `apps/web` and persistence in the daemon. The desktop host loads the daemon module in its own Bun process; native hosts only bridge browser connections and request startup. The packaged native host starts the desktop app in the background; keep a menu bar icon while its daemon runs. Closing a window keeps the background app; quitting the app stops its embedded daemon and pauses automatic startup until the app is opened manually.
- `apps/daemon` owns the embedded daemon, persistence, collection, Feed execution and LAN HTTP server. It exports explicit host/client interfaces for the desktop and CLI; it does not depend on either entrypoint.
- `apps/cli` owns command parsing, IPC client commands and the browser Native Messaging host. It must not own daemon business logic or assemble daemon runtime assets.
- Desktop packaging builds the CLI, daemon, Workers and lightweight host interfaces as one split Bun module graph. Keep runtime assets beside those shared chunks; the desktop shell loads `host.js` instead of bundling another copy. Native protocol validation must stay independent of manifest/AJV validation.
- `apps/web` owns React presentation. Desktop application calls, SDK requests, and events use Electrobun RPC; browser and popup clients use HTTP. Both transports share the daemon's application client. Images and custom Insight resources use HTTP. Access-token login is temporarily disabled by default; popup tickets still bind Radar to its browser context.
- Widget runtime and stylesheet assets live in `apps/web/public/insights`. The main HTTP server serves these assets and custom Insight files directly at `/insights/<id>/...`; do not introduce a separate Insight listener or proxy.
- `apps/extension` owns browser fetch, session access, request rules and Radar page inspection. Render its popup through the daemon's iframe, never React or LiveCards bundled in the extension.
- `packages/application` owns portable application models, mutations and action definitions; `packages/sdk` owns public clients, contracts, author helpers and configuration schemas.
  `packages/source-engine` owns portable Source validation, resolution and Feed processing. `packages/internal-contracts`
  owns Native Messaging and internal events. Feed catalogs and module Worker bridges
  belong to the daemon; the SDK must not depend on these private runtime packages.
- Sources and their Feeds live in the daemon configuration's `sources/` directory (local development: `app-config.dev/sources`), not in this app repository. Do not bundle Feed definitions or depend on a configuration checkout for builds or tests. Registry management and synchronized registry loading are temporarily disabled.
- Do not import or generate files from sibling repositories. Do not run the global development `newsnext` wrapper for this checkout.
- Use `bun run cli <args>` here. Its default config and IPC namespace are isolated from the old checkout. Never reuse the old databases or native host registration without an explicit request.
- The local development config path `~/.config/newsnext-app.dev` links to the wrapper's `app-config.dev` submodule. It is runtime configuration only; building this app must not depend on that checkout. Keep databases, logs, generated runtime files, workspace state, and credentials untracked there.
- Target Bun 1.4.0+ exclusively for CLI and daemon artifacts. Use bun:sqlite and Drizzle; preserve data semantics. Transactions must be synchronous and execute mutations explicitly. Do not add Node runtime compatibility paths.
- Use English in source and comments, Conventional Commits, and the current branch. Do not commit, push, add a remote, or modify wrapper submodule configuration unless requested.
- Run lint, type checks, builds and relevant existing tests. After changing SDK exports, public types or dependencies, also run `bun run --cwd packages/sdk verify:package` to check the packed SDK outside the workspace with strict declaration checking. Only add tests for meaningful pure logic; use isolated directories/databases for integration verification.
- The user starts development servers and the desktop App. Do not start or restart Vite, the daemon, the desktop App, or development watchers unless the user explicitly asks. Reuse existing services for verification; if a required service is unavailable, report it and provide the startup command. Never start a second user development server. Browser automation requires an explicit user request.
- Follow the copied design guidance in `docs/DESIGN_GUIDELINE.md` for UI changes.
