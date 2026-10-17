# Project instructions

This private Bun monorepo is independent of the sibling NewsNext checkouts.

- `apps/cli` owns the daemon, persistence, collection, Source execution and LAN HTTP server.
- `apps/web` owns React presentation and talks only to the daemon's HTTP API. Access-token login is temporarily disabled by default; popup tickets still bind Radar to its browser context.
- Widget runtime and stylesheet assets live in `apps/web/public/insights`. The main HTTP server serves these assets and custom Insight files directly at `/insights/<id>/...`; do not introduce a separate Insight listener or proxy.
- `apps/extension` owns browser fetch, session access, request rules and Radar page inspection. Render its popup through the daemon's iframe, never React or LiveCards bundled in the extension.
- `packages/application` owns portable application models, mutations and action definitions; `packages/sdk` owns SDK contracts and loaders.
- Source Providers live in the daemon configuration's `sources/` directory (local development: `app-config.dev/sources`), not in this app repository. Do not bundle Source definitions or depend on a configuration checkout for builds or tests. Registry management and synchronized registry loading are temporarily disabled.
- Do not import or generate files from sibling repositories. Do not run the global development `newsnext` wrapper for this checkout.
- Use `bun run cli <args>` here. Its default config and IPC namespace are isolated from the old checkout. Never reuse the old databases or native host registration without an explicit request.
- The local development config path `~/.config/newsnext-app.dev` links to the wrapper's `app-config.dev` submodule. It is runtime configuration only; building this app must not depend on that checkout. Keep databases, logs, generated runtime files, workspace state, and credentials untracked there.
- Keep CLI artifacts compatible with Node.js 24+. Use embedded Turso and Drizzle; preserve database schema and data semantics.
- Use English in source and comments, Conventional Commits, and the current branch. Do not commit, push, add a remote, or modify wrapper submodule configuration unless requested.
- Run lint, type checks, builds and relevant existing tests. Only add tests for meaningful pure logic; use isolated directories/databases for integration verification.
- Do not start a second user development server. Browser automation requires an explicit user request.
- Follow the copied design guidance in `docs/DESIGN_GUIDELINE.md` for UI changes.
