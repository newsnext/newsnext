# Vendored bundles and contracts

`bun run vendor:sync` reads the transport-only SDK runtime bundle from the sibling web SDK's
`dist/newsnext-sdk.mjs` and local Source helpers from `dist/newsnext-source-runtime.mjs`,
plus its native protocol and generated manifest schemas. Both bundles are built
by the SDK; synchronization only copies artifacts. Build the SDK first after
SDK changes. `bun run vendor:check` detects drift; independent CLI checkouts can
build the committed copies without a web checkout.

Only runtime bundles and JSON schemas are copied to `dist/vendor`. The native
protocol is compiled into the CLI. CLI-owned Insight HTTP assets and scaffolds
live in `assets` and are copied to `dist/assets`. The database baseline is owned
by `src/database/schema.sql`; synchronization never rewrites it.

`src/tasks/worker.mjs` imports the SDK and Source helpers and calls shared
application services through MessagePort. Local Sources retain browser-backed
fetch/secrets operations and execution tokens. The worker pool is bounded;
unchanged Sources can reuse their module graph while other scripts run in fresh
Workers. Executable Source paths stay daemon-side.
