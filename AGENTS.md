# Project instructions

This public Go/TypeScript monorepo is independent of sibling NewsNext checkouts.
Run development commands from this checkout.

## Working rules

- Keep application changes inside `app/` and runtime configuration inside
  `app-config.dev/`. Do not copy code, schemas, SDKs, skills or build artifacts
  from sibling repositories, or update wrapper files/submodule pointers without
  an explicit request. Builds and tests must not depend on a configuration checkout.
- Development uses `~/.config/newsnext.dev` (linked to `app-config.dev`); production
  uses `~/.config/newsnext`. Keep databases, logs, runtime state and credentials
  local and ignored. Keep data, IPC and native-host identities scoped to this app.
- Work on the current branch. Use English in source/comments and Conventional
  Commits. Do not create branches/PRs, commit, push, add remotes or publish unless
  requested. Dispatch GitHub Actions only for explicitly requested npm publishing.
- The user starts development services. Do not start/restart the daemon,
  desktop App or watchers without an explicit request. Reuse existing services;
  report unavailable services with their startup command. Browser automation and
  native GUI launches also require an explicit request.
- Keep one canonical implementation and contract per feature, with validation,
  cancellation and data-integrity protections.
- After deleting or moving files, remove any directories left empty, including
  empty parent directories up to the owning source root. Do not leave obsolete
  directory scaffolding behind.
- Use two-space indentation, double quotes and semicolons only where required
  in JS and TS. Run `bun lint --fix` for formatting and safe fixes.
  Generated files follow their generators.
- Run `bun fmt` for other supported files, including JSON, CSS, HTML and
  Markdown. Use `bun fmt --check` to verify the formatting.
- Formatting and per-area import boundaries live in `bunfig.toml`. Use Bun
  native rules and Stylistic for formatting rules Bun does not provide.
- Use descriptive names: kebab-case for TypeScript files/directories, snake_case
  and platform suffixes for Go. Keep framework-generated names and use `index`
  for directory entrypoints. Use descriptive binding names.
- Keep tests beside implementation; package consumer/example checks belong in
  `test`. Add tests for meaningful logic, with isolated data for integration.
- Keep development instructions here and README brief: overview, startup commands
  and a link here. Maintain detailed behavior in the relevant guide below.

Read the relevant guide before changing its area:

| Area                                                  | Guide                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Runtime, state and transport                          | [Runtime and data boundaries](#runtime-and-data-boundaries)              |
| Lifecycle, browser selection, authentication and CLI  | [Desktop, browser and CLI contracts](#desktop-browser-and-cli-contracts) |
| UI, settings, motion and accessibility                | [Design guideline](docs/DESIGN_GUIDELINE.md)                             |
| Solid rendering, queries and performance verification | [Performance guideline](docs/PERFORMANCE_GUIDELINE.md)                   |
| Web animation profiling and regression checks         | [Web animation guide](docs/WEB_ANIMATION_GUIDELINE.md)                   |
| Widget scheduling, storage and sandbox protocol       | [Widget host](docs/WIDGET_GUIDELINE.md)                                  |
| Installed CLI/SDK and custom content                  | [SDK skill](skills/newsnext-sdk/SKILL.md)                                |

The SDK skill guides agents using an installed NewsNext instance. Maintain
instructions and examples for custom Sources, Widgets and Plugins
only in the skill. Keep app internals and checkout commands here.

## Commands and validation

Use Bun from `PATH` for development, builds and checks. Keep scripts independent
of specific Bun releases and canary revisions.

| Command                                              | Purpose                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `bun install --frozen-lockfile`                      | Install this checkout's dependencies                                                          |
| `bun run cli <args>`                                 | Checkout CLI; preserves the invocation directory across `go -C`; never use the global wrapper |
| `bun run dev`                                        | Native shell and LAN Web development with source watching                                     |
| `bun run dev:web`                                    | Official standalone Web UI with Vite HMR at `http://localhost:7333`                           |
| `bun run dev:daemon`, `dev:extension`, `dev:landing` | Focused development                                                                           |
| `bun run verify`                                     | Asset freshness, lint, type checks and tests                                                  |
| `bun run lint:go`, `test:go`                         | Go vet and Go tests across native applications                                                |
| `bun lint [paths]`, `bun run lint:js`                | JavaScript/TypeScript lint, including build tooling and runtime bridges                       |
| `bun lint --fix [paths]`                             | Format JS, TS and JSX and apply safe lint fixes                                               |
| `bun fmt [paths]`, `bun run fmt:check`               | Format or check supported files outside JS, TS and JSX                                        |
| `bun run test:js`                                    | JavaScript/TypeScript tests                                                                   |
| `bun run test:integration`                           | CLI/Native Messaging tests against built CLI and daemon binaries with isolated data           |
| `bun run check:generated`                            | Check generated contracts, Feed parity, native locale catalogs, SDK schemas and assets        |
| `bun run build`, `build:web`, `build:landing`        | Build all components or one frontend (also `build:extension`)                                 |
| `bun run build:cli`, `build:daemon`                  | Build the native CLI or daemon through the tooling workspace                                  |
| `bun run package:desktop`                            | Production App/installer for the current OS/CPU with Apple notarization on macOS              |
| `bun run package:desktop:dev`                        | Signed development App/installer with static Web resources                                    |
| `bun run verify:desktop`                             | Packaged runtime/lifecycle checks with isolated data, without GUI                             |
| `bun run --cwd apps/landing verify:build`            | Built landing routes under workerd with Node; run the landing root build first                |
| `bun run desktop:prepare`                            | Generate native locale catalogs                                                               |
| `bun run generate`                                   | Explicitly regenerate contracts, schemas and native locale catalogs                           |
| `bun run sources:validate [path]`                    | Validate development Sources, an explicit directory or one manifest                           |
| `bun run assets:generate`                            | Regenerate brand assets, shared CSS and Go layout tokens, and Widget themes                   |
| `bun run release:desktop`                            | Prepare signed release artifacts with macOS notarization. No release publication              |

- Keep workflows in the root `package.json`. Use `bun run --parallel` for
  independent tasks and `&&` for prerequisites. Workspace scripts own individual
  steps. Keep tooling dependencies in `scripts/package.json`.
  Use `bun run build:hosted`, `bun run build:playground` and `bun run verify:cli`
  for the other Web modes and isolated CLI verification. Only run
  `bun run deploy:web` or `bun run deploy:landing` on explicit request.
- Tooling owns native builds and contracts, standalone daemon development,
  linting, formatting checks and tests. Go tools target each module with
  `go -C`. Use Bun workspace filters for type checks.
  Run `bun run typecheck` for incremental checks and `bun run typecheck:full`
  to force a check of every file. `bun run verify` uses the full check.
  Full tests and verification
  build each native binary once and share it across the suites.
- Builds use the underlying tools' caches. Each output directory has a single
  producer. Stage artifacts privately under the destination parent's
  `.cache/build` and retain the last complete output on failure. Desktop
  packaging waits for Web, CLI, daemon and unsigned assets before copying them
  into mode-specific resources. MyGo owns shell compilation and signed assembly.
  Standalone daemon development uses a private temporary build. Source validation
  runs the Go validator directly without building script libraries.
  The CLI disables implicit Go VCS stamping; its version comes from generated
  metadata rather than the checkout's Git HEAD/dirty state.
  The Landing deploy command rebuilds Landing before `cf deploy --prebuilt` consumes
  `apps/landing/.cloudflare/output`. Keep the Worker config in
  `apps/landing/cloudflare/cloudflare.config.ts`. Vite imports it through the
  plugin config callback because Cloudflare's automatic loader rejects Bun.
  Use Node 22.18+ for Landing preview, Worker verification and type generation.
  Verify the built routes after changing Bun or the Worker toolchain.
- Upgrade TanStack Router/Start and their cores together, without independent
  core overrides. Verify transport regressions and built Worker routes when
  upgrading.
- `bun run dev:web` runs the official standalone site in hosted mode without
  starting a daemon. Connect to the local development daemon at its configured
  port (default `7332`). Only development daemons accept the fixed local Vite
  origin, and only over loopback. Keep the direct HTTP/SSE connection without a
  proxy. Only `build:hosted` ships the PWA from `apps/web/hosted` and registers
  its service worker. The hosted site defaults to the production daemon on
  `localhost:7331`. Keep HMR independent of PWA caching.
- Keep Web mode flags in `apps/web/src/lib/runtime.ts`, service selection in
  `lib/backend.ts`, and worker registration in `lib/pwa-update.ts`. Connect and
  App share one HTML document and load through separate dynamic imports. Hosted
  preloads App for automatic connections or on manual submit. Defer first-time
  worker installation until the manual handshake succeeds. The first successful
  connection enters the app without reloading. Reload when changing the origin
  of already initialized stores.
- Validate Widget parameter definitions in Go with the shared Feed constraints.
  Web owns form feedback and checks preview inputs that have not passed through
  the daemon. Keep detailed TypeBox diagnostics out of browser imports. Compare
  compressed entry dependencies and total JS/CSS when changing bundle boundaries.
- `bun run dev` uses `scripts/dev.ts` to watch source changes, compare file
  contents and coalesce saves. Keep input routing there. Independent resources
  build and publish in parallel. Queue edits made during a build for the next
  pass. Start MyGo once all initial publications succeed. Apply server changes
  only after daemon and CLI publication. Keep the last good output on failure.
  Both development and packaged Apps load built pages through the
  desktop protocol; the daemon serves the same files at its configured HTTP port.
  Daily development publishes Web files to `.generated/dev/web`, outside the
  resource trees watched by MyGo, so frontend edits do not rebuild/restart the
  native shell. Its build manifest stores the absolute Web directory for both
  the shell and daemon, including launches without a development environment.
  Daemon build snapshots also live outside MyGo's resource trees. A manifest
  pointer selects a completed build. After daemon and CLI publication,
  `dev:publish server` restarts a running server through the bundled CLI only when
  that pointer changes; the desktop reconnects without recreating its shell,
  windows or tray. Web-only builds leave both processes running.
  Packaged Apps keep Web files inside their bundled daemon resources. The
  daemon-served UI uses Vite only for builds and always connects to its own
  origin. Only the standalone site remembers the selected service address.
  Normal, hosted and playground builds share the same private staging and
  directory publication script.
  MyGo owns its Go/source and native-resource watcher and remains
  a non-interruptible persistent task. Each owner builds privately, then
  publishes only its completed resources. A Web-only edit never copies or
  scans daemon, CLI or native outputs. Before starting MyGo, one clean shell
  assembly removes retired resources without republishing Web or daemon builds.
  Frontend changes rebuild the Web bundle; refresh the page after completion.
  Daemon-served pages have no HMR or automatic reload. Failed builds retain the last
  complete output. Vite builds into a private clean directory; successful Web
  publication replaces the complete directory, removing obsolete chunks and
  compression variants together. Refresh existing pages after a rebuild.
  Shared inputs rebuild all affected owners. Ordinary documentation changes do
  not rebuild resources; shipped SDK skill files do. Ignore build outputs to avoid
  rebuild loops.
  All platforms use `mygo dev` for Go watching, private bundle builds and native
  restart. Daily development runs from `.mygo/dev/<os>-<arch>` with `.generated/dev`
  resources.
- Checks validate checked-in generated contracts; they do not repair stale files.
  Run `generate` after changing contracts, schemas or native locales. Full
  verification and desktop packaging check Go locale accessors with MyGo. Web
  builds use the browser's own locale resources.
  Integration test tasks depend on completed daemon/CLI builds and consume those
  artifacts without rebuilding them. Keep fixture data isolated so the suites can
  run concurrently.

- For code changes, run lint, type checks, relevant existing tests and builds.
  Tooling `lint:go` (`go vet`) and `test:go` (`go test`) target the three native
  modules. Keep `check:contracts`, `check:catalogs`, `check:schemas` and
  `assets:check` separate from language checks. `bun lint` and `bun test` apply
  to actual JS/TS sources, scripts and tests, not Go code. Tooling `lint:js`
  and `test:js` run against the checkout root and own JS/TS coverage, including
  daemon development clients, SDK schemas, desktop and browser tooling.
  The root `verify` runs both lint tasks and `fmt:check`.
  `@newsnext/tooling#test:integration`
  owns CLI/Native Messaging integration tests and consumes built CLI/daemon
  artifacts. Go tests do not depend on binary builds. Root `typecheck`,
  `test` and `verify` aggregate the tasks across languages.
  The JS test entrypoint runs `bun test` in isolated workers. It selects the
  browser exports for Solid and compiles JSX with the pinned Solid compiler.
  DOM tests select happy-dom in their file headers. The entrypoint builds the
  Go Feed test bridge once per run in private temporary storage. Run focused
  tests from this checkout with `bun scripts/test-js.ts packages/source-engine`
  (or another owner path). CLI and Native Messaging integration tests keep
  their own working directory and consume the built binaries.
  Pin `bun-types` in the root catalog and reference it directly in tsconfig
  files. Run `bun run typecheck:full` after updating the declarations.
  The root manifest and runtime check own the development Bun version.
  SDK API changes require embedded-runtime integration tests and SDK type checks.
  Desktop action/preference changes require `go -C apps/desktop test ./... -count=5`.
- `dev:daemon` builds the Web bundle before starting its privately built server.
  It copies the completed Web bundle into its private runtime snapshot; rerun
  `dev:daemon` after frontend changes. The default desktop `dev` command rebuilds
  the frontend automatically through the Bun watcher.
  Development retains its own data, IPC and browser identities. LAN/Web access,
  Host/peer checks and changing the Web port use the same daemon path as packaged
  Apps. Restart development commands after dependency/compiler-plugin changes.
- Read existing logs through Rex: use `$REX_SESSION`, or `rex whoami --json` and
  `rex ls --json`; inspect with `rex session inspect <session-id> --json`, then
  `rex capture -s <session-id> -b <block-id> --trim --unwrap`.
- Component previews use an explicit static build: run
  `bun run build:playground`, then start an isolated development
  daemon with `NEWSNEXT_WEB_DIST="$PWD/apps/web/dist-playground" bun run dev:daemon`
  only when service startup is explicitly authorized. Set `NEWSNEXT_CONFIG_DIR`
  to a temporary directory and `NEWSNEXT_WEB_PORT=0` to keep preview data and the
  listener isolated. Serve `/playground.html`.
  Fixtures live in `apps/web/src/playground/fixtures.tsx`; keep their state
  independent, reuse real controls and exclude previews from production inputs
  and daemon persistence.
- When browser automation is authorized, use the Ardia skill and CLI for Web UI
  and extension checks. Use the requested browser for browser-specific checks.
- Static checks, happy-dom and cross-compilation do not prove browser layout or
  another platform's packaged behavior. Native checks use isolated data;
  `bun run --cwd apps/desktop verify <app> --native` requires explicit authorization.

## Ownership and layout

| Owner                           | Responsibility and source locations                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/daemon`                   | Authoritative state, SQLite, collection, Sources, IPC, HTTP/SSE and WebSocket. Go entries in `cmd`, service/SQL/contracts/fixtures in `internal/server`, moejs in `internal/script`, wire contracts in `protocol`, IPC client in `client`, discovery/resource snapshots/detached launcher in `runtime`. Runtime JS bridges remain in `src/runtime`; dev clients, builds, and generators use `scripts/daemon` in the tooling workspace. |
| `apps/desktop`                  | mygo client, windows, menus and tray. Entry in `cmd/newsnext-desktop`; native App, platform helpers, locales and embedded assets in `internal/app`; tooling control DTOs in `internal/control`. Generators in `tools`, orchestration in `scripts`; mygo `main` is `./cmd/newsnext-desktop`.                                                                                                                                            |
| `apps/cli`                      | Go CLI and Native Messaging host. Entry in `cmd/newsnext`; command handlers/unit tests in `internal/cli`, browser authentication in `internal/nativehost`, shared IPC transport/client in `internal/ipc`, generated contracts in `internal/contracts`. Its manifest only declares workspace identity and dependencies; it owns no package scripts or JS/TS sources. No daemon business logic or runtime assembly.                      |
| `apps/web`                      | Official standalone Solid Web UI and the same UI served by the daemon. Feed helpers in `src/lib/feed`, appearance in `src/lib/appearance`, internal types in `src/types`. Layer directories use `now-layer` and `next-layer`.                                                                                                                                                                                                          |
| `apps/extension`                | Browser transport/session capabilities in `src/browser`, Radar inspection in `src/radar`, Native authentication and WXT entries in `src/entrypoints`.                                                                                                                                                                                                                                                                                  |
| `apps/landing`                  | Independent marketing/privacy/support website with framework-owned routes/components.                                                                                                                                                                                                                                                                                                                                                  |
| `packages/sdk`                  | Built-in NewsNext clients, models, Action contracts, schemas and script helpers. Source helpers run in the daemon’s moejs host; browser/Widget clients use application-owned transports. No standalone SDK or npm distribution.                                                                                                                                                                                                        |
| `packages/application`          | Application projections, settings and UI helpers.                                                                                                                                                                                                                                                                                                                                                                                      |
| `packages/source-engine`        | Portable Source authoring, metadata, template and Radar page helpers, plus bounded callback response reads.                                                                                                                                                                                                                                                                                                                            |
| `packages/internal-contracts`   | Runtime identities, Native Messaging and internal events.                                                                                                                                                                                                                                                                                                                                                                              |
| `packages/shared`               | Browser-safe theme palette/types, favicon URLs and bounded memory caches. No domain models, host contracts or dependencies on other NewsNext packages.                                                                                                                                                                                                                                                                                 |
| `packages/ui`                   | Styled controls and overlays built on ui-sdk.                                                                                                                                                                                                                                                                                                                                                                                          |
| `scripts` (`@newsnext/tooling`) | Asset tooling, Source validation and shared test fixtures. `build/` owns shared artifact publication; `cli/` owns CLI build/contract generation, binary verification and CLI/Native Messaging integration tests in `cli/test`; `daemon/` owns daemon builds, contract generation and development clients in `daemon/dev`.                                                                                                              |

- The tooling workspace must not depend on application workspaces. Applications
  consume tooling exports for builds and verification; tooling resolves native
  source/artifact paths explicitly. Keep Go module dependencies represented by
  workspace edges (CLI/desktop to daemon) for source watching and rebuilds.
  Runtime modules must never import tooling.

- Go executables use thin `cmd/<name>` entrypoints and keep application
  implementation private under `internal`. Tests stay beside their owner.
  Desktop native views share one `internal/app` package because they operate on
  the same App/window state; do not export UI internals just to create folders.
  Generators remain in `tools` outside the Go application package.
- Daemon Go dependencies flow from `runtime` to `client` to `protocol`.
  `protocol` contains shared wire DTOs/constants and performs no I/O; `client`
  handles bounded IPC framing/dialing; `runtime` coordinates discovery, startup
  and resource snapshots. Neither client nor runtime owns business state.
  Server business logic stays in `internal/server`; CLI and desktop use these
  public daemon packages rather than importing server internals.

- Cross-application imports use public package exports, including
  `@newsnext/tooling/directory`, `@newsnext/tooling/daemon/build`,
  `@newsnext/tooling/daemon/dev/*` and `@newsnext/tooling/cli/build`; never reach into another
  application's source/scripts/tests. SDK modules own their host contracts and must not import application implementations.
- Generate entity and request IDs through `@newsnext/application/id`, preserving
  the 16-character alphanumeric contract. Widget IDs remain manifest-authored.
- Load authored Sources/Feeds from runtime configuration's `sources/`.
  The reserved `rss:feed` is built into the daemon for LiveCard creation, subscriptions and OPML.
  Include it in `app.feedCatalog` for the LiveCard picker, but
  omit it from ordinary discovery catalogs and never load a configured `rss` Source.
  Its static descriptor, HTTP retries, RSS parsing and output processing run directly
  in Go, outside Source discovery, dependency tracking and the JS VM. Validate
  the optional network rules in the configuration root’s `rss.json` at startup.
  Select network rules per URL. Default RSS uses unthrottled native HTTP. Only
  browser-routed subscriptions depend on browser selection for collection and caching.
  Preserve Source/Feed IDs and `historyScopeId` when changing a card's transport.
  New extension-bound cards start with a history scope for their originating
  browser. Group collection policies by both stream and browser binding.
- Discover Sources at startup and resolve definitions on demand, with one shared
  initialization per Source. Snapshot/summary reads must never enter a VM; omitted
  snapshot `definition` means unresolved, while `null` means unavailable. Full
  catalog listing and global Radar matching may resolve every Source explicitly.
- Generate SDK schemas, native contracts and locale catalogs with `bun run generate`.
- RPC input schemas and wire event payloads belong to `packages/internal-contracts`;
  the daemon generator consumes them alongside SDK Action schemas. Expose
  shared business methods under their own names, e.g. `board.list`. Keep
  `client.help()` and Console completions in sync through `scripts/console-completions.ts`.
  Generate the enumerable built-in client methods from the same Action catalog.
  Keep dynamic lookup for installed Plugins. Helper schemas describe SDK inputs
  for discovery and do not register extra validators.
  Keep parameter errors focused on the failing field. The SDK points callers
  to the public method's help even when several methods share one RPC.
  SDK methods take one object for business input and an optional second object
  for `signal` and `timeoutMs`. Keep no-input calls callable with zero arguments.
  Board and Source lists return ordered placement IDs or qualified Feed IDs.
  Feed lists return identity and presentation. Keep expanded placements, parameter
  schemas and request rules on their respective `get` calls.
  Return created and updated entities directly. Public entities use `id` for
  identity and named IDs for references. Keep stored placement patches internal.
  Discovery and execution must follow the same caller permissions. Do not infer
  input types from field names or maintain separate method field lists in Go.
  History search and latest use publication bounds. Page through visible,
  deduplicated results using stable row IDs to break ties and exclude inserts
  after the first page. Keep range ordering checks at the RPC boundary.
  For placed cards,
  `history.collected` pages through actual observations by collection time and
  `history.changes` compares each dataset's first and last observations within
  the inclusive window. Apply block rules only for matching placements.
  Author Appearance setting fields, defaults and constraints in
  `packages/application/src/settings/appearance.ts`. The daemon generator
  produces the patch schema and Go snapshot type. New workspaces use the
  current defaults. Validate stored settings as a complete snapshot.
  Web subscriptions use the typed `lib/daemon-events` adapter; connection lifecycle
  signals remain local and are not daemon wire events.
- SDK schema definitions live in `packages/sdk/src/schemas/definitions.ts` and
  its domain modules. In `packages/sdk/scripts/generate-schemas.ts`, precompile
  only checks used at runtime. Run `bun run schemas:generate` to update authoring
  JSON schemas and compiled validators. Keep generated files checked in.
  SDK builds and `verify` check their freshness.
- Brand originals live in `packages/ui/src/assets/brand`. After changing originals
  or the shared palette, regenerate and include Web/extension/native icon outputs.

## Runtime and data boundaries

- Board `autoCollection` controls background collection for its Now Layer Feeds:
  `enabled` and `intervalMs` (60,000–86,400,000 ms). Omission means enabled every
  ten minutes. Shared streams use the shortest enabled Board interval; disabled
  Boards retain snapshots/history and allow manual refresh. Wake on changes,
  completion and the nearest deadline. Reuse groups until the Workspace or
  resolved bindings change. Automatic requests reuse results for up to 60 seconds
  and retry at expiry. Foreground reuse remains 70 seconds. Frontend Feed loading
  and Widget triggers remain independent of Board background collection settings.
  Direct RSS subscriptions and Feeds with a `direct` rule can attempt collection offline.
  A matching rule defaults to `direct`. The `extension.fetch` and `extension.render` transports use the selected browser for that execution.
  Fetch runs in the background unless `context` supplies a page URL.
  Tab requests use a fixed script in an isolated world and follow page CORS.
  Render requests require an exact HTTPS GET. Use a temporary background tab
  in a regular window with the selected browser session. Read the rendered
  document only at the requested URL. Render rules do not accept credentials.
- Go owns durable state, transport, scheduling, caches, declarative Feed and
  Widget processing and final validation. moejs runs authored JavaScript. Browser UI
  and extension code run independently. Keep per-record loops in one runtime,
  bypass VMs for cached/script-free paths, and preserve streaming backpressure.
- Use `github.com/MoeForge/moego/base64` for application Base64 and
  `github.com/MoeForge/moego/json` for Go JSON. Use `moego/regexp` for Go
  regular expressions and `regexp2` in ECMAScript mode for authored Feed patterns.
  Pin the same `github.com/foursmith/moego` release via `replace` in all three Go
  modules. Keep the upstream import path so moejs shares the same module.
  Use `moego/ojson` for ordered raw-field reads, byte views, batch lookups and
  modifiers. Retain the existing JSON editing implementation. Preserve HTTP body
  limits and trailing-data checks, IPC framing, and strict storage validation.
- Workspace mutations serialize, validate and persist before publishing in revision
  order. Validate complete Boards when opening storage. For ordinary edits, validate Action inputs and check placement and
  references across the Workspace before committing. Board changes publish a full
  `state` and wake collection. Mutation responses and events share the encoded
  committed snapshot. Settings-only changes publish `settings.changed` with
  `{ revision, settings }`. Clients use
  `app.state` for startup fallback and recovery from missed revisions. Settings
  writes stay in the native UI. Do not create a second authoritative Workspace
  or replay writes with unknown outcomes.
- Same-origin Web pages use one `/api/live` WebSocket per tab for application
  events, `liveCard.readSnapshot`, `liveCard.load`, `liveCard.readSummaries`
  and `app.readItems`. Restrict upgrades to the enabled Web origin. Preserve HTTP
  and SSE for cross-origin clients and failed upgrades. Keep mutations on HTTP,
  including `app.markItemRead`. Route calls through `daemonCall` so the Actions
  client and direct callers share transport selection, error handling and
  cancellation. Define shared limits in `packages/internal-contracts/src/web-limits.ts`
  and regenerate the daemon contracts with `bun run generate`.
- Item read status belongs to the app, keyed by `(feedId, itemId)` across cards
  and clients, never browser `:visited`. Prefer the authored item ID; fall back to
  its URL only when the item has no ID. Entries without Feed identity do not
  participate in read status. Opening an original or expanded preview
  (including preview navigation) marks it read; hovering does not. Persist it in
  the `read_items` table of `data/newsnext.cache.db`, using the existing cache
  connection. Query mounted IDs in batches of at most 200 for one Feed and sync
  only Feed-scoped read-status deltas; keep it out of Workspace,
  Feed responses and collection. Its UI subscriptions follow mounted rows and
  never block content rendering or invalidate Feed queries. Read status is
  disposable cache state with no automatic expiration; clearing the cache resets
  it. No separate read database or URL-only identity compatibility is supported.
- The daemon owns `config.json` (shared settings, desktop preferences, Web access
  and browser selection) and `data/newsnext.workspace.db` (revisioned application
  data). SQLite stores Boards, LiveCards and LiveWidgets as separate records;
  mutations update only changed records in one transaction. Restore the public
  revision from the newer configuration/database revision. Writes spanning both
  stores commit pending configuration in the same SQLite transaction, then
  atomically checkpoint `config.json`; recover pending configuration on startup
  and finish checkpointing before accepting another write. Read-only access must
  not create storage. Validate existing files before enabling writes;
  reject incomplete or unsupported data without rewriting it.
  Support only the current layout; do not import former JSON Workspaces or
  transaction journals. Missing or obsolete state must fail without replacing it.
- `feed.debug` and `widget.debug` collect bounded request diagnostics. Return them in
  `fetches` on success or `error.diagnostics` on failure. Keep tracing off
  for ordinary loads.
- Source loaders and `feed.debug` return NewsItems in `items`. Store complete collections
  in their original order. Expose Feed and LiveCard `content.items` as FeedEntry records
  with a one-based position and a NewsItem value. History observations add
  identity to each entry. Determine kind before applying any output rules.
  Resolve `metadata.type` from the loader, then the Feed, then `list`. LiveCards
  follow the collection kind. Only built-in `rss:feed` infers a type in `auto`
  mode, reusing its snapshot or exact dataset history. Share the URL fetch
  across RSS modes while isolating their datasets. Preserve gaps when filtering
  a collection. Keep every occurrence in raw data and use the first visible
  occurrence per identity for ranking trends and historical comparisons.
  Search results carry the owning card and Feed without a collection position.
- The history database atomically commits each raw collection observation and its
  indexed LiveCard display projection. WAL readers may read the last committed
  snapshot during retention. Order presentation revisions at the final commit.
  A duplicate dataset timestamp must match the stored collection before publishing
  a card. Older history schema versions are rejected on open. Prune orphaned
  projections independently of historical observations.
  Initialize a timeline card from its exact history dataset on the first refresh,
  even for a partial result. Later refreshes merge at most 50 saved and 50 incoming
  items by stable ID or URL. The latest collection wins and the newest 50 by
  publication time remain visible. Select by time before truncation. Preserve
  equal-time order and place undated items last. New parameters or Feed versions
  start a new projection. Skip malformed retained items during a fresh timeline
  merge. Reject malformed incoming batches and direct reads of damaged snapshots.
  Lists and rankings replace their items. Read card projections by ID without
  scanning history.
  Keep public dataset IDs stable and use integer keys for observations.
  Read content through history_json(payload). Each row stores plain JSON text
  or an independent Zstd frame with an optional database-local Source dictionary.
  Keep ranking lookups on projected fields to avoid decoding entire snapshots.
  Use the covering index for title scans. Index only folded full text with
  FTS5 detail=none and verify candidate rows with exact substring matching.
  Data-change Widgets store the card-change revision sampled before running their
  queries alongside each successful result. On restart compare it with the last
  committed change of each watched card.
  SQLite history, cache and read status also live in `data/`. Process, session
  and native shell files live in `runtime/`.
- Source credentials are persisted only in extension-local browser storage,
  restricted to trusted extension contexts where supported, and survive browser restarts. `ctx.secrets`
  is a mutable execution-local record; property writes/deletes return declared,
  cacheable changes to that same captured browser when the loader settles. Never
  cache credentials in Workspace, daemon files or SQLite; keep browser caches
  bounded and invalidate refreshed overrides when their website value changes.
  Read same-origin localStorage keys together and verify the document origin and
  readiness. Failed reads retain cached values. Read credentials only on demand;
  do not synchronize on page-load events or poll login tabs.
- Preserve database transactions and writer leases through cleanup. Never remove
  `.writer-lock` files while a writer is running or rewrite unsupported data.
  Keep history and cache pools at eight connections with matching idle limits
  so SQLite can reuse its page and statement caches. Workspace and writer
  leases use single-connection pools. Set `synchronous=FULL` on each writable
  connection. Enable WAL when initializing writable history, cache and Workspace databases.
  Write single cache entries in autocommit mode so the driver can group
  concurrent commits. Write related cache entries in one explicit transaction.
  Current versions are storage 1, application data 15, SQLite 26
  and Native Messaging 54.
- Each Source, Widget and eval execution gets a fresh cancellable moejs VM with 256 MiB and four
  baseline concurrent slots. Each execution running longer than one second lends
  one temporary slot until it finishes, capped at eight running VMs total. Queue
  at most 64 executions in arrival order. Reentrant calls fail immediately when
  capacity is exhausted. Share immutable compiled code, invalidate changed
  imports, and isolate mutable VM state. Coalesce module loads per path, keep file
  I/O and compilation outside the shared cache lock, and pin imports per execution.
  Trusted local scripts are not an OS sandbox.
- Eval and the native Console share a restricted Go host. Inject only `client`.
  Allow public SDK modules and Buffer. Exclude local imports, filesystem access,
  HTTP transports and raw RPC. Test website requests
  with `client.feed.debug()` or `client.widget.debug()`. Check both SDK call paths
  against the same allowlist. Eval retains business reads and writes. Installed
  Feeds and Widgets retain their manifest grants.
- Accept an absolute Source path and local key in `feedId` for `feed.debug` and
  `feed.inspect` (e.g. `/tmp/github:issues`). For `widget.debug`, accept a Widget
  directory or its `widget.json` in `widgetId`. Resolve paths on the host without
  registration and confine imports to the definition directory. Check eval
  preview grants after snippet expansion, including each private Widget Feed.
  Reject commands, secrets and direct HTTP for these previews.
- Plugins register namespaced Actions through synchronous `setup` in their
  entry module under `plugins/<id>/`. Use the [SDK workflow](skills/newsnext-sdk/references/plugins.md).
  Publish a complete registry snapshot on reload. Keep built-in namespaces
  reserved and keep native application calls bound to their built-in contracts.
  Retain descriptors, compiled code and policy across executions. Resolve
  Plugin handlers lazily in the calling Widget or eval VM, once per Plugin per
  execution. Keep Plugin imports local, hide host bindings, and use the Plugin's
  own network rules, per-call browser lease and request budget. Validate JSON
  input and output against the registered contracts. Preserve Widget dependency
  tracking. Discovery and direct daemon requests use a transient VM when there
  is no script caller. A shared JS realm requires trusted local extensions.
- Widget frames can run permitted queries. Widget loaders and instance Actions
  can also run `feed.load` and registered Plugin Actions.
  Source callbacks have no application transport. Never allow Widget code
  to load arbitrary Source paths, mutate the Workspace or cancel unrelated requests.
- Resolve qualified Feed IDs through the public registry. A bare ID in
  Widget backend code resolves only against that Widget's optional sibling
  `source.json`. Use the same compiler, grants, import confinement and cache
  checks. Keep private definitions out of discovery, Radar and subscriptions.
  Serve only declared view entries, icons and files under `assets/`.
  Keep Widget instance Actions in `widget.json`, scoped to the placement.
- Source and Widget scripts share `ctx.exec` and the same manifest
  rules, argv checks, concurrency limits and per-execution command budget.
  Install the command binding only for an execution with declared `exec`
  rules. Keep it separate from the application transport and unavailable to
  eval. Never pass shell strings or inherit another manifest's grants.
  Keep command lookup and cleanup in the daemon. On macOS and Linux, lazily
  cache the interactive login shell's PATH per daemon. Only the fixed host
  probe may invoke the shell. Bound it to two seconds and fall back to the
  inherited PATH. Windows uses the inherited PATH and explicit .exe resolution.
  Search absolute entries and pass the same PATH to command processes. Use
  a Unix process group or a Windows job assigned at process creation.
  Keep `doctor.commands` on local IPC. Resolve installed declarations on demand
  through the same cache and omit arguments from diagnostics.
- Sources use a static `source.json` manifest with optional named `load`/`request`
  module references. Catalog resolution must not evaluate those modules; resolve
  references inside the Source directory and track execution dependencies.
- Keep declarative execution and nested Feed calls out of custom loaders.
  Processing helpers reuse cancellable Go parsers on supplied data without
  fetching or requiring a Feed context. Enforce [template variable scopes](skills/newsnext-sdk/references/source-authoring.md#transforms-and-templates)
  consistently in the compiler and the portable validator.
- Compile immutable Feed loaders in Go once per resolved Source revision.
  Keep params, credentials, command budgets and network leases local to each run.
  Go handles URL templates, HTTP, command execution, JSON, HTML, embedded JSON,
  RSS, field transforms, metadata, HTML-to-Markdown, validation and summaries.
  Only `request` and `custom` invoke moejs during Feed loading. Each callback attempt
  uses one VM. Keep Radar matching and its path validation outside Feed loading.
  Go compiles Radar rules into an immutable host index on first discovery per
  catalog revision. Match [Radar paths](skills/newsnext-sdk/references/source-authoring.md)
  by segment in Go. Explicit Source validation reports invalid rules. Discovery
  skips invalid rules while retaining valid siblings. Neither enters moejs.
  Share URL-only inspection plans between badges and discovery. Obtain page
  selections from the requesting extension on each discovery.
  `internal/script/runtime.go` owns execution lifecycle and assembles three owners:
  `standard_runtime.go` installs standard Web/Node APIs;
  `processing.go` registers Nano IDs, UUIDs, hashing, dates, text and HTML processing;
  `application_transport.go` owns business calls, cancellation and SDK streams.
  Install the business transport only for eval and Widget callbacks.
  Bind command execution and Source secret updates separately when declared.
  Keep the SDK in process. Local IPC accepts named business calls only.
  HTML processing uses synchronous moejs host methods. The SDK owns a shared
  `parseHtml` chain API; HTML parsing, `stripHtml` and hashing bind directly to the
  execution-local Go host. Keep one implementation, with no JavaScript parser
  backend, backend replacement plugin, or Cheerio fallback. SDK Source helpers
  are built into daemon resources and used by `newsnext eval` and internal scripts;
  they are not an independently runnable package or Cloudflare Worker SDK.
  Backend contracts and binding helpers live inside `packages/sdk`; Go registers
  the host before module evaluation. Keep application transport in
  `client/transports/host.ts` and request policy serialization in
  `client/transports/host-fetch.ts`. Structured Feed and Widget loaders pass
  bounded bytes from HTTP, command stdout or a callback's `Response` to the
  same Go format parser. Keep the built-in `rss:feed` subscription path entirely in Go. Runtime executors import
  those SDK modules directly; script import entries only define the supported authored API.
  Browser/Widget clients retain their application-owned message transports;
  models and schema helpers remain usable by the Web UI.
  Run the shared HTML fixtures in moejs. Native DOM handles and budgets are
  execution-local. Preserve undefined and non-finite terminal values for Go
  validation; do not round-trip normalized output.
- RSS parses XML directly in Go with the request context. The SDK `parseRss`
  helper reuses that parser for supplied strings or bytes without fetching.
  Text decoding matches TextDecoder's default BOM handling.
  Back the SDK's [callback helpers](skills/newsnext-sdk/references/source-authoring.md#callback-helpers)
  for parsing and ID generation with Go. Use the default secure random source in `sixafter/nanoid` and cache
  at most 64 generators per execution. Keep application entity IDs on their
  existing 16-character alphanumeric contract. Do not install custom
  Node/WebCrypto compatibility shims. Keep host console accumulation linear and
  bounded, RSS bodies closed on transform/error paths,
  and temporary selector state bounded and removed even when matching fails.
- Share field conversions in `internal/feedvalue` across Source and Widget
  loaders, Radar metadata and SDK callbacks. Compile declarative pipelines once
  per field. Expose named helpers to scripts and keep the declarative operator
  table internal. Keep `stripHtml` in Go and use JavaScript for
  `normalizeWhitespace`. Test script results against declarative transforms.
  Keep transform compilation and caching out of script bindings.
- Map titles and bodies in the loader. Preserve complete titles and use the
  card's line clamp for display. A single post belongs in the title once.
  Keep distinct body content, quotes and media. Leave storage and generic
  output validation independent of these source-specific choices.
- Share `internal/dateparse` between native Feed transforms and synchronous SDK
  date helpers. Unconfigured `parseDate` uses the same Go parser via one
  synchronous host call. Cache only the last configured layout and timezone
  within each execution. Read the reference instant on every relative date call.
- Compile Feed [JSON selectors](skills/newsnext-sdk/references/source-authoring.md#json-selectors)
  with `ojson.Compile`. Keep response views local to each run and preserve strict
  validation, protected-property checks, cancellation and projection budgets.
- Feed, LiveCard, Widget and LiveWidget loads report `refreshed` for this call.
  Set it on fresh and shared in-flight executions. Keep it false on cache hits,
  snapshot reads and superseded results. Exclude it from summaries and storage.
- Web draft query keys use submitted parameters. LiveCard reads carry the saved
  request and resolved automatic metadata. Match pushes against the saved inputs
  and use the returned metadata for saved cards and search. Source authoring
  and form feedback use the portable TypeScript helpers.
- Use [`ctx.fetch`](skills/newsnext-sdk/references/sdk.md#http-requests) for
  website requests in loaders and Actions. Do not expose global `fetch`.
  Go selects the transport from the executing Feed or Widget’s own
  `network` rules. Omitted or empty Widget rules deny all HTTP. Validate
  routes on discovery and execution. The SDK
  builds requests and exposes response readers.
  Go owns timeouts and retries for script requests, declarative
  URL inputs and built-in RSS. Resolve omitted retry counts after routing. Allow
  one retry for bodyless GETs by default and none for `extension.render`.
  Retry only eligible HTTP statuses and explicit transient network errors.
  Pass long `Retry-After` deadlines on failed loads to the collector per stream.
  Never shorten them to fit the 10-second in-request wait limit or a Board interval.
  Back off transient browser failures like direct failures. Pause on confirmed
  disconnect and resume when the selected browser reconnects, including mixed
  Feeds whose actual request needed a browser.
  Preserve cancellation, credential recovery and non-retryable browser errors.
  An injected fetch implementation owns its own timeout and retry policy.
  The Go hostname scheduler allows one active request and one start per rolling
  500 ms by default. Retries rejoin it. Cancellation and selected-browser leases
  span native/browser transports. Reuse the scheduler for the separate image queue below.
  Native and browser requests hold their slot until the response body ends or closes.
  Native Messaging only authenticates a one-use HTTP ticket. Commands use authenticated
  loopback HTTP/SSE on the Web port, even with Web access disabled. Route
  `/api/browser/` separately from Web authentication and CORS. Retiring the
  HTTP server closes extension streams for Native Messaging reauthentication.
  Forward the first response bytes immediately, then batch small reads for
  up to 4 ms within the negotiated chunk limit. Await consumption before
  the next binary POST and mark the last buffered data as final. Keep browser and Web/desktop credentials separate.
- Remote Feed images, Actions and loaders use the same rule matcher and
  outbound dispatcher. The first matching rule wins. Actions and loaders
  require a `network` match. Images use `imageProxy` and default to `direct`
  when no rule matches.
  App-owned and built-in RSS images
  use the native policy. Direct image requests check the resolved IP on every
  new connection and connect directly to public addresses. Images use a separate
  queue with six active requests per hostname and no start interval. Cache
  reusable responses by URL and rule action, with browser identity and session
  revision for browser requests. Bound the cache to 128 entries and 32 MiB for
  at most five minutes. Cap pending work at 64 and cancel upstream when all
  waiters leave. Requests that include browser credentials bypass daemon sharing
  and both reusable image caches. Honor upstream private and cache directives,
  and bypass reuse when the response varies on headers outside the cache key.
  Limit images to 16 MiB and 30 seconds overall, with five seconds for native
  requests. Rule updates wait until active browser requests receive response
  headers.
- Keep Source, Widget and Plugin imports, including Action handlers, inside
  their own directory or the public host modules. Reject package resolution
  and `node_modules` paths for manifest entries, static imports and dynamic
  imports. Check symlink targets as well. Build and test tooling is separate.
  Require explicit `.js` or `.ts` extensions for script entries and local imports.
  The host reads JSON manifests and declarative data files. Compile each script
  as a native moejs module.
  Cache unlinked code by path and content hash, then link through the execution's
  resolver. Track each imported file as a dependency. Keep filesystem APIs out
  of script VMs.
  Use the SDK `hash` helper. Preserve structured errors,
  cancellation, response counts, iterator cleanup and pull-based history export.
  SDK requests use canonical methods and flat fields; embedded clients do not spawn CLI.
- Bound caches explicitly (`@newsnext/shared/memory-cache` in TS). Keep Feed request
  reuse separate from persistent snapshots/history. `app.invalidateFeedRequests`
  invalidates reuse only. Preserve Feed parity fixtures and host-call-count checks.
  Reclaim expired request caches and orphaned snapshots without deleting the last
  offline snapshot of a live card or Widget scope. Widget outputs, dependencies
  and scope records publish in one cache transaction; maintenance uses current
  scope records and definitions instead of preserving unrecorded SDK scopes.
  Track observed import branches
  by code generation and bounded input identity; retire obsolete generations
  without losing conditional imports used by another input or execution branch.
  Shared Feed/Widget executions retain remaining callers when one request leaves;
  cancel upstream when the final caller leaves and drain workers before database close.
- Preserve resource path/size/sandbox checks and cache invalidation. RSS is limited
  to 16 MiB; XML to 100,000 elements and 256 levels. Radar inspection caches must
  remain bounded and must not retain browser sessions or page selections.

## Desktop, browser and CLI contracts

- The desktop and Go server have independent lifetimes. Closing or updating the
  desktop disconnects its session and leaves collection, IPC and LAN Web running.
  Desktop and CLI use the same `runtime.Ensure` launcher;
  SDK requests start only the background server, without opening the App.
  Native Messaging waits for an existing server and never launches services.
  `newsnext stop` stops the server and suppresses background restart;
  `newsnext start`, `restart`, intentional App launch or OS login resumes it.
  Server Stop/crash retains the desktop and tray. The desktop waits for the
  server to return and reconnects; it never automatically respawns a stopped
  server. Explicit tray Restart and CLI restart replace only the server.
  Server Stop/Restart use daemon IPC. Native-owner IPC forwards main window launches,
  Settings routes, silent launches and desktop status.
- The detached server runs from a private immutable snapshot under
  `<config-root>/runtime/server`, independent of App replacement. It publishes
  endpoint, process identity, desktop and CLI protocol versions, and resource
  path in `runtime/server.json`, without credentials. After acquiring
  `daemon.lock`, a replacement publishes its metadata and removes the previous
  managed snapshot. Desktop connections and implicit launches require matching
  protocols. Explicit Restart stages replacement resources and uses the stable
  local `server.info` and `server.shutdown` calls to replace a verified
  incompatible server. Keep their IPC framing and identity fields for root,
  endpoint, and PID compatible.
  CLI business requests check the independent `server.info.cliVersion` on the
  connection they use for the request. Require an explicit matching version.
  Increment `CLIProtocolVersion` for incompatible CLI business changes.
  Diagnostic and lifecycle calls remain available for recovery.
  Each desktop IPC connection registers its own HTTP credential, revoked when
  that IPC connection closes. A retired HTTP event stream prompts the desktop
  to look up the current address over its IPC connection.
- Startup preferences belong to the native shell: the OS owns login registration;
  `<config-root>/startup.json` owns `silentStart` (`off`, `login`, `always`, default
  `off`). Keep it outside shared Workspace settings and ephemeral runtime data.
  Login launches resume after a previous server Stop. Silent launches keep the
  tray and daemon running. Explicit routes and tray/Dock activation use one
  MyGo main window at the daemon's localhost Web address. Hide it on close and
  preserve its page across ordinary activations. Keep MyGo's default origin policy,
  without extra trusted origins or application bindings. Open external links
  in the browser and route Settings to its native window.
  Keep explicit browser and LAN links available. With Web access disabled,
  direct main window requests to Web access settings.
- Runtime ownership uses two OS file locks directly under `runtime/`: `shell.lock`
  for the native App and `daemon.lock` for every server using the configuration
  root, including standalone development servers. The server retains its lock
  through request and database shutdown. Concurrent server launchers rely on
  `daemon.lock` and reconnect to its winner;
  do not add a separate launcher lock or use SQLite as a runtime lock.
- Alias the MyGo style package as `s` in native UI files.
- Use native `mygo.Menu` menus/tray and generated locale catalogs. Settings use
  one independent MyGo native UI window, following the Foursmith settings design.
  Web settings entries use the runtime-scoped native deep link for a loopback
  daemon. For a remote daemon, show its address and direct the user to the host's
  Settings. Native Settings use the daemon HTTP/SSE API for shared state.
  The native shell keeps the confirmed settings snapshot and applies language,
  theme and application icons from its HTTP/SSE subscription. The Settings
  window reads the same snapshot and owns its editing and request state.
  The connection session holds `Power.KeepRunning` while background synchronization
  is active, releasing it on replacement, failure or shutdown. This prevents
  macOS App Nap from delaying shell work while still allowing system sleep.
  App icon color belongs to shared Workspace appearance; native surfaces and Web
  favicons follow the same confirmed value independently of Board themes.
  Keep lifecycle IPC free of business calls.
- The daemon serves the application over HTTP. Web access and LAN binding
  follow the configured listener. Keep the native Settings credential scoped to
  the owning process and loopback, including when browser access is disabled.
  Require that session for HTTP settings, browser connection management, listener management,
  reset and calls to `feed.debug`, `feed.inspect` or `widget.debug` targeting a local path.
  Web clients may run installed Feeds. LAN Board access is
  intended for trusted networks. Keep desktop credentials and Radar tickets out
  of URLs, persistent storage and Widget frames.
- Multiple profiles of one browser can connect concurrently. The extension
  sends its local installation UUID as `installationId` during authentication.
  Assign a separate daemon-owned connection ID and save the mapping and optional name
  on successful HTTP connection. List saved connections even while offline.
  Never expose installation UUIDs as application connection IDs.
  `defaultBrowserConnectionId`
  is the saved default. LiveCards and LiveWidgets can override it with
  `browserConnectionId`. A null override in a configure Action restores the default.
  Radar previews and cards created through Radar inherit the issuing extension
  from the ticket. Other creation paths, including RSS, OPML and CLI, leave
  the binding unset unless explicitly supplied. Resolve the current default
  at execution time for unbound instances.
  Capture one session per execution, including nested Feed and Plugin calls.
  Keep pinned sessions independent of default changes. Pause disconnected
  bindings until the same extension reconnects. Reject stale results after
  switching and rotate the session on reconnect without changing the binding.
  Only a confirmed relink from desktop Settings can replace the installation
  for an offline connection. Consume an unused online connection of the same
  browser and retire its session. Preserve the original ID, name and bindings.
  Removal requires an offline, unused connection. Check for references while
  holding the Workspace lock.
- Deliver Radar launches only to the authenticated desktop event stream.
  Reuse a separate MyGo Panel on the active desktop of the display under
  the pointer. Show it without activating or moving the main
  window. Hide on blur, dismissal or successful creation. Release the panel
  after five hidden minutes and cancel release on reuse. Load `/radar.html`
  without the main Router, Board preload or a second event stream. Read fresh
  state before consuming each discovery ticket. Radar can rename its issuing
  connection with a separate short-lived, session-scoped grant. Pass the scoped ticket to the
  matching origin after the panel is ready. Require a connected desktop and
  revoke undelivered tickets. Never open a browser tab for extension Radar.
  Use the requesting extension to inspect the source tab. Accept only a scoped
  ticket at `/api/radar`.
  Handle `newsnext://rss?add_feed=<encoded-feed-url>` with the same native
  panel and the built-in `rss:feed`. Use `newsnext-dev` in development. Do not
  put the subscription URL in a Web page address or open a Board.
- The extension action menu opens the daemon's current loopback Web address
  through its authenticated browser HTTP session. Preserve pending native
  cold-start routes and build app links with `@newsnext/application/app-link`.
- Runtime identity comes from `packages/internal-contracts/src/environment.ts`.
  Keep development/production config roots, IPC and extension/native-host identities
  separate. Packaged Apps retain their build identity; rebuild/re-register matching
  browser hosts after identity changes. Only development CLI exposes identity overrides.
- Keep one strict Cobra command tree. Structured business operations use SDK `eval`;
  status is diagnostic-only and reports daemon `paths`. CLI/Native Messaging frames,
  eval output and human presentation stay separate. JSON errors go to stderr with
  nonzero status; validation findings remain on stdout. Do not truncate user results.
- Logs default to 50 entries (`--limit` 0–500); `--follow` explicitly streams and
  uses JSON Lines in JSON mode. Human CLI help stays concise and action-oriented.
- Ship the complete `skills/newsnext-sdk` directory with the CLI. Keep it a task
  index with focused references and discover available methods through `client.help()`.
  Keep module lists compact. Exact lookups include input signatures, result
  shapes, eval examples and relevant error codes. Include schemas only on
  request. Format built-in and Plugin hints with the same SDK helpers.
  `install-skill --force` may replace conflicting symlinks, never real files/directories.

## Solid 2 presentation

- Before working with ui-sdk in `packages/ui`, follow the `ui-sdk` skill if installed
  and read `packages/ui/node_modules/@ui-sdk/solid/docs/llms.txt`. When building a
  new component, search `core.md` by heading and read `rendering.md` in that
  same documentation directory.
- Keep styled controls in `@newsnext/ui` and import ui-sdk component entrypoints
  for their behavior. Use the SDK's top-layer popups and state attributes with
  NewsNext's Tailwind styles. Keep the behavior layer and use the project
  stylesheet for control appearance. Keep SDK dependencies, controllers and
  build integration inside `@newsnext/ui`.
- Core reactivity/stores come from `solid-js`, DOM/types from `@solidjs/web`;
  JSX uses `preserve` and `jsxImportSource: "@solidjs/web"`. Keep core, DOM, compiler
  and signals on compatible releases. The runtime and signals share a version,
  and the compiler follows its own patch releases. Verify compatible TanStack
  prereleases and preserve the asynchronous-mount regression. Use one renderer.
- Components initialize once. Read reactive inputs in JSX/memos/effect computation,
  pass accessors/getters, and use keyed `For` for persistent identities. Mutate
  stores through draft setters and reconcile cloned authoritative snapshots.
- `createEffect` separates tracked computation from imperative application.
  Geometry, subscriptions and cleanup belong in the settled phase with a live
  owner. Refs only assign nodes; create scrollbar directives under the element owner.
  Keep floating owners alive through exit/reopen and cancel stale positioning.
- TanStack Solid Query owns remote state; use accessor options and `displayQuery`.
  Panels own explicit loading/error UI through synchronous QueryObserver results.
  Preserve snapshots on failed refreshes and reject older results. Keep viewport
  activity separate from DOM retention; release inactive HTTP/image work without
  canceling other active consumers. The daemon owns resource scheduling; do not
  add a frontend concurrency queue. Keep card/Widget data outside Board readiness
  and reactive reads outside parse-only exception handling. Follow the
  [data lifecycle contracts](docs/PERFORMANCE_GUIDELINE.md#data-and-requests).
- Query Devtools are opt-in with `VITE_NEWSNEXT_DEVTOOLS=1 bun run dev`. The
  diagnostic bundle lazy-loads them at bottom-right against the existing
  QueryClient, with mounting/cleanup in `onSettled`. Normal builds exclude the
  tools; opening them must never enable inactive card queries.
- Create `dynamic()` factories once per component. Keep the IME `keyCode === 229`
  and LAN `execCommand("copy")` exceptions. Honor reduced motion and inspect the
  requested native/browser target after scrolling or Board-transition changes.
- Resolve diagnostics using installed `solid-js/CHEATSHEET.md` and
  `solid-js/skills/reactivity-diagnostics/SKILL.md`; do not suppress warnings. Full performance
  tracks are opt-in: `NEWSNEXT_UI_PERFORMANCE_TRACKS=1 bun run dev`.

## Packaging and release

### Desktop distribution

- The owning development shell refreshes existing browser registrations using its
  completed bundle's CLI (`install-native-host --registered`) on startup, so browser
  hosts follow the current development path after cache cleanup or path changes.
  Unregistered browsers and other runtime identities remain untouched. Registration
  errors are logged without preventing startup; locale generation never runs it.
- On macOS, MyGo assembles and signs the App. Generate the custom DMG and signed
  full update archive from that bundle.
- macOS production packaging uses a `Developer ID Application` identity and the
  `newsnext` keychain profile saved by `xcrun notarytool store-credentials`.
  Override the profile with `NEWSNEXT_MACOS_NOTARY_PROFILE`. Wait for Apple
  to accept the DMG, then staple and validate its ticket before replacing output.
  Development and verification packages use `Apple Development` and skip notarization.
  With multiple valid identities of the required type, select one by fingerprint
  using `NEWSNEXT_MACOS_SIGNING_IDENTITY` for production or
  `NEWSNEXT_MACOS_DEVELOPMENT_SIGNING_IDENTITY` for development and verification.

- Development uses Bun, Go 1.27.3+ and daemon moejs `v0.2.0-alpha.6`.
  Keep the MyGo module and `mygo-cli` on the same release (`1.0.0-beta.20`).
  Linux desktop builds require GTK 4.6+ and WebKitGTK 6.0. Keep WebView2
  enabled on Windows.
  Installed Apps need no Bun. Ship Go server/CLI in `Resources/bin` and Web/script
  resources in `Resources/app/daemon`; strip Go binaries before signing.
- The daemon's SQLite driver supports macOS, Linux, and Windows on amd64 and arm64.
- Prepare resources privately. Development atomically publishes changed files and
  retains paths needed by the running process until clean startup; packaged builds
  use a clean tree.
  Separate development, production and verification outputs. Ignore generated/tests
  in watchers, preserve unchanged timestamps, and never rewrite signed App bundles.
  Maintain input routing in `scripts/dev.ts`. Avoid duplicating
  file-to-task routing or rebuild queues in desktop scripts. Include copied runtime
  resources in task inputs; native source changes require native asset preparation.
  Icons follow the same output isolation as daemon/Web resources.
- Locale generation must not start services or touch user data; initialize native
  resources in `App.WhenReady`. On Windows, detach the server without allocating
  a console.
- Updates replace the whole App and preserve external data. Default to manual checks;
  development/verification builds omit the feed. Let updater Quit close the
  desktop session through `OnQuit` before relaunching;
  keep the server running and do not cancel the native quit event.
- Release preparation requires matching versions, nonempty changelog and verified
  signing keys for the `newsnext/app` update repository. Generate the first pair
  with pinned `mygo keygen` and retain it across releases. Use
  `NEWSNEXT_UPDATE_PUBLIC_KEY` and `MYGO_UPDATER_PRIVATE_KEY`; keep private keys
  outside the checkout/resources.
- Preserve the DMG Finder template's file IDs and update `dmgLayout` with geometry
  changes. Preview with `bun run --cwd apps/desktop preview:dmg`. Verify each target
  platform's artifacts/signatures before explicitly requested publication.
