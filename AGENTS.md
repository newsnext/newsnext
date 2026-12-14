# Project instructions

This private Go/TypeScript monorepo is independent of sibling NewsNext checkouts.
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
| Sources, Feed metadata, extraction and validation     | [Source guide](docs/SOURCE_GUIDELINE.md)                                 |
| Widget data, views and sandbox protocol               | [Widget guide](docs/WIDGET_GUIDELINE.md)                                 |
| Installed CLI/SDK workflows and author examples       | [SDK skill](skills/newsnext-sdk/SKILL.md)                                |

## Commands and validation

Use the exact Bun canary pinned in root `package.json` for development, builds
and checks. Install the matching platform binary on your `PATH` and run
`bun run runtime:check`. The package version identifies the downloadable build.
The binary reports Bun 1.4.6, so the runtime check also verifies its exact
revision.

| Command                                              | Purpose                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `bun install --frozen-lockfile`                      | Install this checkout's dependencies                                                          |
| `bun run runtime:check`                              | Check the pinned development Bun version                                                      |
| `bun task <tasks> [options]`                         | Run Turbo tasks with the pinned local CLI under Bun                                           |
| `bun run cli <args>`                                 | Checkout CLI; preserves the invocation directory across `go -C`; never use the global wrapper |
| `bun run dev`                                        | Native shell and LAN Web development with source watching                                     |
| `bun run dev:daemon`, `dev:extension`, `dev:landing` | Focused development                                                                           |
| `bun run verify`                                     | Asset freshness, lint, type checks and tests                                                  |
| `bun run lint:go`, `test:go`                         | Go vet and Go tests across native applications                                                |
| `bun lint [paths]`, `bun run lint:js`                | JavaScript/TypeScript lint, including build tooling and runtime bridges                       |
| `bun lint --fix [paths]`                             | Format JS, TS and JSX and apply safe lint fixes                                               |
| `bun fmt [paths]`, `bun run fmt:check`               | Format or check supported files outside JS, TS and JSX                                        |
| `bun run test:js`                                    | JavaScript/TypeScript tests                                                                   |
| `bun run test:integration`                           | CLI/Native Messaging tests against built CLI and daemon binaries with isolated data           |
| `bun run check:generated`                            | Check generated contracts, Feed parity, native locale catalogs, SDK schemas and assets        |
| `bun run build [--filter=@newsnext/web]`             | Build all components or a selected package and its dependencies                               |
| `bun run build:cli`, `build:daemon`                  | Build the native CLI or daemon through the tooling workspace                                  |
| `bun run package:desktop`                            | Production native App/installer for the current OS/CPU                                        |
| `bun run package:desktop:dev`                        | Signed development App/installer with static Web resources                                    |
| `bun run verify:desktop`                             | Packaged runtime/lifecycle checks with isolated data, without GUI                             |
| `bun run --cwd apps/landing verify:build`            | Built landing routes under workerd with Node; run the landing root build first                |
| `bun run desktop:prepare`                            | Generate native locale catalogs                                                               |
| `bun run generate`                                   | Explicitly regenerate contracts, schemas and native locale catalogs                           |
| `bun run sources:validate [path]`                    | Validate development Sources, an explicit directory or one manifest                           |
| `bun run assets:generate`                            | Regenerate brand assets and the shared Widget theme palette                                   |
| `bun run release:desktop`                            | Prepare signed local release artifacts; no upload/publication                                 |

- `turbo.json` owns task ordering, source-only package dependencies, outputs and
  cache policy. Package-specific build definitions replace the generic build
  definition; keep their dependencies, cache inputs and outputs complete.
  Root commands invoke the pinned local Turbo CLI through the `task` script
  (`bun run --bun turbo run`). Use `bun task <tasks> [options]` for one-off
  commands. Keep the alias named differently from `turbo` to avoid script recursion.
  The Bun runtime override applies to JavaScript child tasks too. Portable cached
  builds and development tasks depend on the uncached `runtime:check` root task,
  which checks Bun against the exact development version in root
  `package.json` before a build executes or restores its cache. Remote caching
  is disabled in `turbo.json`. Go flags must not invalidate portable Web/SDK bundles.
  Use `bun run build --filter=@newsnext/PACKAGE` for focused builds. Package scripts
  are leaf tasks; run root commands when upstream artifacts are required.
  The private `@newsnext/tooling` workspace owns root scripts and their internal
  dependencies. Do not add internal packages to root dependencies: Turbo includes
  them in every task's global hash, bypassing task-specific input exclusions.
- Root scripts are user entrypoints; workspace scripts execute work owned by
  that workspace. Do not add cross-directory script forwarding to application
  manifests. CLI has no package scripts; daemon only checks its runtime TS.
  Tooling owns `build:cli`, `build:daemon`, native contract generation/checks,
  `dev:daemon`, JS lint/tests, format checks and Go vet/tests. Go tools target
  each module directly with `go -C`; JS `typecheck` tasks only check types.
  `@newsnext/tooling#build` is an orchestration-only Turbo node depending on
  the two native build tasks. Their source dependencies include the actual Go
  workspaces, so moving script ownership does not hide native source changes.
  Tooling `source-inputs` covers only the exported shared build utilities;
  native build tasks declare their CLI/daemon tooling inputs separately.
  Editing a native build script must not rebuild Web or unrelated native assets.
  The `dev:*` and `build:*` desktop tasks are internal producers/publication
  steps, not alternative user workflows. Use root commands and Turbo for tasks
  with prerequisites, including `bun task build:playground --filter=@newsnext/web`,
  `bun task verify:cli --filter=@newsnext/tooling` and
  `bun task deploy --filter=@newsnext/web` (or `@newsnext/landing`). Deploy tasks
  depend on the appropriate build; invoking deployment still requires an
  explicit user request.
- Cache portable JavaScript bundles and assets. Go CLI/daemon and native-library
  tasks always execute; Go retains its compiler build cache. Signed
  packaging, generation, checks, tests and running services are not cached by
  Turbo. Keep each output directory owned by one producer. Desktop
  packaging copies completed Web/CLI/daemon artifacts instead of compiling them.
  Extension build caches contain distribution files only; exclude `*-dev` outputs
  and WXT metadata used by running development sessions.
  Desktop `build:assets`, `build:reader` and `build:native` own the unsigned,
  mode-independent `.generated/artifacts` subdirectories. App assembly copies them
  into mode-specific resources; MyGo owns shell compilation and signed assembly.
  Producers stage outputs privately under the destination parent's `.cache/build`
  and retain the last complete output on failure.
  Turbo dependency edges order artifact consumers after their producers; direct
  package scripts must not race another producer/consumer of the same directory.
  Standalone daemon development and Source validation use private temporary builds.
  The CLI disables implicit Go VCS stamping; its version comes from generated
  metadata rather than the checkout's Git HEAD/dirty state.
  Turbo always rebuilds Landing before `cf deploy --prebuilt` consumes
  `apps/landing/.cloudflare/output`. Keep the Worker config in
  `apps/landing/cloudflare/cloudflare.config.ts`. Vite imports it through the
  plugin config callback because Cloudflare's automatic loader rejects Bun.
  Use Node 22.18+ for Landing preview, Worker verification and type generation.
  Verify the built routes after changing Bun or the Worker toolchain.
- Upgrade TanStack Router/Start and their cores together, without independent
  core overrides. Verify transport regressions and built Worker routes when
  upgrading.
- `dev` uses `turbo watch` with task-level inputs and
  `--output-logs=new-only`; cache hits do not replay
  old build logs. Development daemon restarts print a one-line success message
  and preserve failure diagnostics.
  Each resource publication task depends on its producer; MyGo starts after all
  initial publications finish.
  Both development and packaged Apps load built pages through the
  desktop protocol; the daemon serves the same files at its configured HTTP port.
  Daily development publishes Web files to `.generated/dev/web`, outside the
  resource trees watched by MyGo, so frontend edits do not rebuild/restart the
  native shell. Its build manifest stores the absolute Web directory for both
  the shell and daemon, including launches without a development environment.
  Daemon build snapshots also live outside MyGo's resource trees. A manifest
  pointer selects a completed build. After daemon and CLI publication,
  `dev:server` restarts a running server through the bundled CLI only when
  that pointer changes; the desktop reconnects without recreating its shell,
  windows or tray. Web-only builds leave both processes running.
  Packaged Apps keep Web files inside their bundled daemon resources. Vite is a
  build tool for the main app, with no dev server, proxy, frontend-origin override
  or readiness probe. Normal, hosted and playground builds share the same private
  staging and directory publication script.
  Turbo owns source watching, dependency propagation and rebuild ordering.
  `futureFlags.watchUsingTaskInputs` filters changes through task inputs;
  `--experimental-write-cache` enables watch-mode artifact caching.
  Resource publication tasks are uncached so a cache hit still refreshes local
  resources. MyGo owns its Go/source and native-resource watcher and remains
  a non-interruptible persistent task. Each owner builds privately, then
  publishes only its completed resources. A Web-only edit never copies or
  scans daemon, CLI or native outputs. Before starting MyGo, one clean shell
  assembly removes retired resources without republishing Web or daemon builds.
  Frontend changes rebuild the Web bundle; refresh the page after completion.
  There is no HMR or automatic browser reload. Failed builds retain the last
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
  tests from this checkout with `bun scripts/test-js.ts packages/date-parser`
  (or another owner path). CLI and Native Messaging integration tests keep
  their own working directory and consume the built binaries.
  The pinned Bun runtime provides test APIs newer than the published Bun
  types. The `bun-types` patch fills in the test APIs and matcher signatures
  used by the suite.
  The root manifest and runtime check own the development Bun version.
  SDK API changes require embedded-runtime integration tests and SDK type checks.
  Desktop action/preference changes require `go -C apps/desktop test ./... -count=5`.
- `dev:daemon` builds the Web bundle before starting its privately built server.
  It copies the completed Web bundle into its private runtime snapshot; rerun
  `dev:daemon` after frontend changes. The default desktop `dev` command rebuilds
  the frontend automatically through the Turbo task graph.
  Development retains its own data, IPC and browser identities. LAN/Web access,
  Host/peer checks and changing the Web port use the same daemon path as packaged
  Apps. Restart development commands after dependency/compiler-plugin changes.
- Read existing logs through Rex: use `$REX_SESSION`, or `rex whoami --json` and
  `rex ls --json`; inspect with `rex session inspect <session-id> --json`, then
  `rex capture -s <session-id> -b <block-id> --trim --unwrap`.
- Component previews use an explicit static build: run
  `bun task build:playground --filter=@newsnext/web`, then start an isolated development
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
| `apps/web`                      | Solid UI served by the daemon. Feed helpers in `src/lib/feed`, appearance in `src/lib/appearance`, internal types in `src/types`. Layer directories use `now-layer` and `next-layer`.                                                                                                                                                                                                                                                  |
| `apps/extension`                | Browser transport/session capabilities in `src/browser`, Radar inspection in `src/radar`, Native authentication and WXT entries in `src/entrypoints`.                                                                                                                                                                                                                                                                                  |
| `apps/landing`                  | Independent marketing/privacy/support website with framework-owned routes/components.                                                                                                                                                                                                                                                                                                                                                  |
| `packages/sdk`                  | Built-in NewsNext clients, models, Action contracts, schemas and script helpers. Source helpers run in the daemon’s moejs host; browser/Widget clients use application-owned transports. No standalone SDK or npm distribution.                                                                                                                                                                                                        |
| `packages/application`          | Application projections, settings, Radar matching and UI helpers.                                                                                                                                                                                                                                                                                                                                                                      |
| `packages/source-engine`        | Source validation/resolution and Feed processing, grouped into `source`, `feed`, `loaders`, `params`, `radar`, `templates`.                                                                                                                                                                                                                                                                                                            |
| `packages/internal-contracts`   | Runtime identities, Native Messaging and internal events.                                                                                                                                                                                                                                                                                                                                                                              |
| `packages/shared`               | Browser-safe theme palette/types, favicon URLs and bounded memory caches. No domain models, host contracts or dependencies on other NewsNext packages.                                                                                                                                                                                                                                                                                 |
| `packages/ui`                   | Styled controls and overlays built on ui-sdk.                                                                                                                                                                                                                                                                                                                                                                                          |
| `scripts` (`@newsnext/tooling`) | Runtime version checks, asset tooling, Source validation and shared test fixtures. `build/` owns shared artifact publication; `cli/` owns CLI build/contract generation, binary verification and CLI/Native Messaging integration tests in `cli/test`; `daemon/` owns daemon builds, contract generation and development clients in `daemon/dev`.                                                                                      |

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
- Load authored Sources/Feeds from runtime configuration's `sources/` and local plugins.
  The reserved `rss:feed` is built into the daemon for subscriptions and OPML;
  omit it from ordinary discovery catalogs and never load a configured `rss` Source.
  Its static descriptor, HTTP retries, RSS parsing and output processing run directly
  in Go, outside Source discovery, dependency tracking and the JS VM. RSS uses
  native HTTP without Source hostname throttling, a browser dependency or
  Source network allowlist; browser selection never affects RSS caches or requests.
  Preserve Source/Feed IDs and `historyScopeId`; browser selection is application-wide.
- Discover Sources at startup and resolve definitions on demand, with one shared
  initialization per Source. Snapshot/summary reads must never enter a VM; omitted
  snapshot `definition` means unresolved, while `null` means unavailable. Full
  catalog listing and global Radar matching may resolve every Source explicitly.
- Generate SDK schemas, native contracts and locale catalogs with `bun run generate`.
- RPC input schemas and wire event payloads belong to `packages/internal-contracts`;
  the daemon generator consumes them alongside SDK Action schemas. Do not infer
  input types from field names or maintain separate method field lists in Go.
  Author Appearance setting fields, defaults and constraints in
  `packages/application/src/settings/appearance.ts`. The daemon generator
  produces the patch schema and Go snapshot type. Set `defaultWhenMissing` for
  an additive field when older workspaces and exports should receive its default.
  Web subscriptions use the typed `lib/daemon-events` adapter; connection lifecycle
  signals remain local and are not daemon wire events.
- SDK schema definitions and the validator registry live in `packages/sdk/src/schemas/definitions.ts`
  and its domain modules. After changing them, run `bun run schemas:generate` to update
  authoring JSON schemas, compiled validators and their lookup together. Keep generated
  files checked in; SDK builds and `verify` check their freshness.
- Brand originals live in `packages/ui/src/assets/brand`. After changing originals
  or the shared palette, regenerate and include Web/extension/native icon outputs.

## Runtime and data boundaries

- Board `autoCollection` controls background collection for its Now Layer Feeds:
  `enabled` and `intervalMs` (60,000–86,400,000 ms). Omission means enabled every
  ten minutes. Shared streams use the shortest enabled Board interval; disabled
  Boards retain snapshots/history and allow manual refresh. Frontend Feed loading
  and Widget triggers remain independent of Board background collection settings.
  Built-in RSS and Feeds with a `direct` rule can attempt collection offline.
  A matching rule defaults to `direct`. The `extension.background` and
  `extension.tab` transports use the selected browser for that execution.
  Tab requests use a fixed script in an isolated world and follow page CORS.
- Go owns durable state, transport, scheduling, caches and final validation;
  moejs owns authored JavaScript and continuous JS transformations. Browser UI
  and extension code run independently. Keep per-record loops in one runtime,
  bypass VMs for cached/script-free paths, and preserve streaming backpressure.
- Use `github.com/MoeForge/moego/base64` for application Base64 and
  `github.com/MoeForge/moego/json` for Go JSON. Use `moego/regexp` for Go
  regular expressions and `regexp2` in ECMAScript mode for authored Feed patterns.
  Pin moego consistently across the Go modules. Use `moego/ojson` only for ordered
  raw-field reads and retain the existing JSON editing implementation. Preserve
  HTTP body limits and trailing-data checks, IPC framing, and strict storage validation.
- Workspace mutations serialize, validate and persist before publishing in revision
  order. Validate placement and references across the Workspace, and reuse schema
  validation only for unchanged Board projections. Board changes publish a full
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
  only Feed-scoped read-status deltas; keep it out of Workspace, exports,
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
  The history database atomically commits each raw collection observation and its
  indexed LiveCard display projection. WAL readers may read the last committed
  snapshot during retention. Order presentation revisions at the final commit.
  A duplicate dataset timestamp must match the stored collection before publishing
  a card. Older history schema versions are rejected on open. Prune orphaned
  projections independently of historical observations.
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
  Current versions are storage 1, application data 15, export 11, SQLite 26
  and Native Messaging 50.
- Each script execution gets a fresh cancellable moejs VM with 256 MiB and four
  baseline concurrent slots. Each execution running longer than one second lends
  one temporary slot until it finishes, capped at eight running VMs total. Queue
  at most 64 executions in arrival order. Reentrant calls fail with
  overload rather than deadlock. Share immutable compiled code, invalidate changed
  imports, and isolate mutable VM state. Coalesce module loads per path, keep file
  I/O and compilation outside the shared cache lock, and pin imports per execution.
  Trusted local scripts are not an OS sandbox.
- Sources use a static `source.json` manifest with optional named `load`/`request`
  module references. Catalog resolution must not evaluate those modules; resolve
  references inside the Source directory and track execution dependencies.
- Custom loaders use `ctx.fetch`, response JSON parsing, `parseHtml`, `parseRss`,
  `htmlToMarkdown` and ordinary JS transformations; never interpret declarative
  loader configuration inside custom code or dispatch nested Feed executions.
  Processing helpers operate on supplied data without fetching or requiring a
  Feed context. Reuse Go parsing/conversion and retain execution cancellation.
  Keep request mappings and conditional logic in JS modules. Display templates
  derive select labels from `params.values` via `feed.paramLabels`; request
  templates and Radar parameter patches use values only.
- One uncached authored Feed load enters the VM once for its selected Feed. Go owns params,
  metadata resolution, RSS parsing, HTML parsing/extraction (including embedded
  JSON payloads), HTML-to-Markdown, `strip_html`, output validation and summaries;
  JS owns request rendering, ky, JMESPath, field templates and other transforms.
  `internal/script/runtime.go` owns execution lifecycle and assembles three owners:
  `standard_runtime.go` installs standard Web/Node APIs;
  `processing.go` registers Nano IDs, UUIDs, hashing and HTML/text processing;
  `application_transport.go` owns business calls, cancellation and SDK streams.
  Their private bridges are implementation details, not author-facing APIs.
  HTML processing uses synchronous moejs host methods. The SDK owns a shared
  `parseHtml` chain API; HTML parsing, `strip_html` and hashing bind directly to the
  execution-local Go host. Keep one implementation, with no JavaScript parser
  backend, backend replacement plugin, or Cheerio fallback. SDK Source helpers
  are built into daemon resources and used by `newsnext eval` and internal scripts;
  they are not an independently runnable package or Cloudflare Worker SDK.
  Backend contracts and binding helpers live inside `packages/sdk`; Go registers
  the host before module evaluation. Keep application transport in
  `client/transports/host.ts` and browser fetch selection in
  `client/transports/host-fetch.ts`. RSS requests extend the execution client and
  select Go parsing through the internal format header. Runtime executors import
  those SDK modules directly; script import entries only define the supported authored API.
  Browser/Widget clients retain their application-owned message transports;
  models and schema helpers remain usable by the Web UI.
  Run the shared HTML fixtures in moejs. Native DOM handles and budgets are
  execution-local. Preserve undefined and non-finite terminal values for Go
  validation; do not round-trip normalized output.
- RSS parses XML directly in Go with the request context. The SDK `parseRss`
  helper reuses that parser for supplied strings or bytes without fetching.
  Text decoding matches TextDecoder's default BOM handling.
  SDK `nanoid(size, alphabet?)` uses `sixafter/nanoid` with its default secure
  random source
  and URL-safe characters (21 by default, 0–256 characters). Keep application entity
  IDs on their existing 16-character alphanumeric contract. Custom alphabets contain
  2–256 unique characters; cache at most 64 generators per execution.
  SDK `uuid()` uses Go to generate standard UUID v4 values for website protocols
  that require UUID semantics. SDK `hash(text, algorithm)` binds directly to Go in moejs. Do not install custom
  Node/WebCrypto compatibility shims. Keep host console accumulation linear and
  bounded, RSS bodies closed on transform/error paths,
  and temporary selector state bounded and removed even when matching fails.
- JSON extraction uses `@jmespath-community/jmespath` with its native types.
  Backticks must contain valid JSON; migrate existing Feed expressions instead
  of enabling legacy literals. Keep the expression length limit, bounded
  validation cache and protected-property checks when updating the implementation.
- Web draft query keys use submitted parameters. LiveCard reads carry the saved
  request and resolved automatic metadata. Match pushes against the saved inputs
  and use the returned metadata for saved cards and search. Source authoring,
  Radar previews and form feedback use the portable TypeScript helpers.
- SDK/Source fetch uses `@newsnext/sdk/fetch`. ky owns authored Source/SDK
  retries/timeouts; built-in RSS owns its Go request policy. Go owns one shared
  hostname scheduler: one active request and one start per rolling
  500 ms by default. Retries rejoin it; cancellation and selected-browser leases
  span native/browser transports. Keep images in their own queue below; reuse
  the scheduler implementation and do not duplicate ky execution.
  Native and browser requests hold their slot until the response body ends or closes.
  Native Messaging only authenticates a one-use HTTP ticket. Commands use authenticated
  loopback HTTP/SSE; HTTP bodies use bounded raw binary chunks with consumption
  acknowledgements. Keep browser and Web/desktop credentials separate.
- Remote Feed images and collection requests use the same rule matcher and
  outbound dispatcher. The first matching rule wins. Collection requests
  require a `network` match. Images use `imageProxy` and default to `direct`
  when no rule matches.
  App-owned and built-in RSS images
  use the native policy. Direct image requests check the resolved IP on every
  new connection and connect directly to public addresses. Images use a separate
  queue with six active requests per hostname and no start interval. Cache
  reusable responses by URL and rule action, with browser identity and selection
  revision for browser requests. Bound the cache to 128 entries and 32 MiB for
  at most five minutes. Cap pending work at 64 and cancel upstream when all
  waiters leave. Requests that include browser credentials bypass daemon sharing
  and both reusable image caches. Honor upstream private and cache directives,
  and bypass reuse when the response varies on headers outside the cache key.
  Limit images to 16 MiB and 30 seconds overall, with five seconds for native
  requests. Rule updates wait until active browser requests receive response
  headers.
- Source HTTP uses `ctx.fetch` and Feed network rules. Source module imports stay
  within the Source and bundled runtime. Other authorized local scripts use
  `node:fs/promises` for file I/O. Use the SDK `hash` helper. Preserve structured errors,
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
  Server Stop/Restart use daemon IPC. Native-owner IPC forwards browser launches,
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
  `off`). Keep it outside portable Workspace exports and ephemeral runtime data.
  Login launches resume after a previous server Stop. Silent launches keep the
  tray and daemon running. Explicit routes and tray/Dock activation open the
  requested page in the default browser or open the native Settings window.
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
  Require that session for HTTP settings, browser selection, listener management,
  portable data transfer, reset and daemon diagnostics. LAN Board access is
  intended for trusted networks. Keep desktop credentials and Radar tickets out
  of URLs, persistent storage and Widget frames.
- Browser identity uses a per-document challenge with exact top-level HTTP(S)
  origin checks, separate from selected-browser identity. Capture the selected
  browser per execution and reject stale results after switching.
- The extension opens Radar in a new tab on the local daemon and passes a scoped
  discovery ticket to that page. The daemon uses the extension that issued the
  request to inspect the source tab. RSS links open the daemon's HTTP URL with
  `/?add_feed=<encoded-feed-url>`. The shared Radar dialog uses the daemon-owned
  `rss:feed`. The extension action menu opens the daemon's current loopback Web
  address through its authenticated browser HTTP session. Preserve pending native
  cold-start routes and build app links
  with `@newsnext/application/app-link`.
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
  index with focused references and discover Actions through `client.actions.list()`.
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

- Development uses the exact Bun version in root `package.json`,
  Go 1.27.3+, daemon moejs `v0.1.1`, MyGo Go
  `v1.0.0-beta.12`, and MyGo npm tooling `1.0.0-beta.10`.
  Linux desktop builds require GTK 4.14+. Windows builds use the MyGo
  `mygo_nowebview` tag to omit the WebView2 loader.
  Installed Apps need no Bun. Ship Go server/CLI in `Resources/bin` and Web/script
  resources in `Resources/app/daemon`; strip Go binaries before signing.
- The daemon's SQLite driver supports macOS, Linux, and Windows on amd64 and arm64.
- Prepare resources privately. Development atomically publishes changed files and
  retains paths needed by the running process until clean startup; packaged builds
  use a clean tree.
  Separate development, production and verification outputs. Ignore generated/tests
  in watchers, preserve unchanged timestamps, and never rewrite signed App bundles.
  Declare build inputs and dependency edges in `turbo.json`; do not duplicate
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
  outside the checkout/resources. macOS signing/notarization uses
  `NEWSNEXT_MACOS_SIGNING_IDENTITY` and `NEWSNEXT_MACOS_NOTARY_PROFILE` separately.
- Preserve the DMG Finder template's file IDs and update `dmgLayout` with geometry
  changes. Preview with `bun run --cwd apps/desktop preview:dmg`. Verify each target
  platform's artifacts/signatures before explicitly requested publication.
