# NewsNext App

An independent, private Bun monorepo for a daemon-hosted NewsNext Web application.
The daemon owns Workspace, collection, history, Feeds and Insights. Browsers on
other devices use the same Web app. The host browser extension
provides fetch, session access, request rules and Radar page inspection; its popup
embeds the daemon's Radar page and does not bundle React or LiveCard rendering.

- `apps/desktop`: Electrobun desktop shell, system WebView and bundled Bun runtime.
- `apps/daemon`: Embedded Bun daemon, persistence, collection, Feed execution and LAN server.
- `apps/cli`: Command-line IPC client and browser Native Messaging host.
- `apps/web`: React UI, including the iframe-hosted Radar page.
- `apps/extension`: browser environment Worker and small iframe popup.
- `packages/application`: shared application models, mutations and Radar matching.
- `packages/sdk`, `packages/ui`, and other packages: copied shared code.

The daemon discovers Sources from its configuration's `sources/` directory and
installed plugins. Standalone Feeds override plugin Sources as a whole.
Registry management and synchronized registry loading are temporarily disabled.
The app does not bundle Feed definitions; its build and tests do not require a
configuration checkout. The Web catalog and Radar use the same resolved Feeds.

## Build and run

Bun 1.4.4+ is required for development and production. CLI, daemon, native host,
the subprocess SDK client, and JavaScript Workers run on Bun. The database uses
Bun's built-in SQLite driver with Drizzle and schema v21.

Runtime code uses `Bun.serve` with standard `Request`/`Response` and Web Streams,
`Bun.file` for byte I/O, and `Bun.spawn` for subprocesses. Static Web assets are
served directly from files; RSS/Atom and OPML XML use `Bun.XML` in the daemon, and Insight HTML
stylesheet injection uses `HTMLRewriter`. Event streams have bounded queues and explicit
cancellation. Long RPC requests and SSE override the HTTP idle timeout per
request. Listener changes drain accepted requests before retiring the old port.
Bun's `node:` modules remain appropriate for filesystem permissions and atomic
operations, OS integration, framed IPC and Worker startup message queues; they
do not imply support for a Node.js runtime. Browser and extension code uses Web
APIs and transport-only SDK entries.

History search uses SQLite FTS5 trigram indexes for terms of three or more
characters across multiple streams, and exact substring scans for shorter
terms. Both paths retain exact substring matching. A persistent `.writer-lock`
SQLite file beside each history database holds the writer's OS lock; it releases
automatically on exit or crash. Never remove it while a writer is running.

```sh
bun install
bun run dev
```

The desktop App owns the daemon and includes the CLI and Bun runtime. For a
release bundle, run `bun run build:desktop` and install the generated App.
Choose **NewsNext → Install Command Line Tool…** to install `newsnext` into
`~/.local/bin` (add that directory to your shell's PATH if needed). This launcher
uses the CLI and Bun inside that App, so a separate Bun or CLI installation is
not required. Release Apps select production configuration automatically;
development Apps use the isolated development configuration.

Configure Web access, LAN access, port and LAN password protection in
**Settings → Connections**. Localhost access needs no password. Web pages, APIs,
images and Insights share the configured HTTP port. Disabling Web access keeps
the local HTTP resources needed by the desktop App and Radar available.

The Web app uses browser history routes such as `/board/<id>?layer=next`.
The daemon serves the app entry for Board links, including direct visits and refreshes.

Production defaults use `~/.config/newsnext-app`; development defaults use
`~/.config/newsnext-app.dev`. Both config/IPC namespaces and extension identities
are separate from the original NewsNext checkout. No existing data is copied or
migrated automatically. Use `--config-dir` for additional isolated instances.

In the local wrapper workspace, `~/.config/newsnext-app.dev` links to the private
`app-config.dev` submodule. It tracks development Feeds, plugins, Insights, and
service configuration. Databases, logs, generated runtime files, backups, workspace
state, and credentials remain local and ignored. The app builds independently of
this configuration checkout.

Load `apps/extension/dist/chrome-mv3` as an unpacked extension on the daemon host,
then register **this checkout's** built native host for that browser:

```sh
bun apps/cli/dist/cli.js install-native-host chrome --production
```

Feed context fetch uses the browser session that created the LiveCard through
Radar. The extension declares HTTP/HTTPS and cookie access in its manifest; the
daemon enforces each Feed's `capabilities.network` allowlist. Local Feed
callbacks may explicitly replace context fetch with native Bun fetch. There is
no global request environment setting or fallback to another browser session.
Request rules and automatic secrets use the bound browser. Native Messaging
stays local to the host; LAN clients never connect directly to the extension.

## Desktop

The desktop app uses Electrobun 2.0.5 with Bun 1.4.4 and the system WebView.
Its window loads packaged Web assets locally; application calls, SDK requests,
and events use Electrobun RPC. LAN browsers and extension popups use HTTP, backed
by the same application client. Images and custom Insight resources use HTTP;
desktop resource requests carry a private desktop session.
The desktop window stays hidden until the first Board screen has committed its
layout and fonts. Background startup keeps only the menu bar icon.
The desktop build bundles the CLI, daemon, Workers and host interfaces together
with shared Bun chunks, then packages one copy of the Web UI and Insight assets. Users do not
need to install Bun or Node separately. Chromium/CEF is not bundled.

```sh
bun install
bun run desktop:prepare               # download the pinned build toolchain and generate the SDK
bun run dev                           # Vite HMR and Electrobun's native watch mode
bun run build:desktop                 # build the native app and platform installer
```

The first preparation needs network access. Electrobun's Hutch build tool uses
its own Cottontail runtime; the application main process and daemon run on Bun.
Generated SDKs, icons, bundles and installers are ignored. The macOS build
produces `apps/desktop/build/stable-macos-arm64/NewsNext.app` and
`apps/desktop/artifacts/macos-arm64-NewsNext.dmg` on Apple Silicon. Signing/notarization and automatic
update hosting are not configured yet. Windows and Linux builds need validation
on their target platforms.

On macOS, the native menu bar icon stays visible while the desktop-managed daemon
runs. A browser extension connection starts the bundled desktop app in the
background without a window or Dock icon. Opening the app, the Dock, or the
menu bar's Open NewsNext command shows the main window. Closing the window
returns to the menu bar; Quit NewsNext stops both the configured daemon and app.
The desktop host loads the daemon module in the same Bun process; WebView windows
are optional. Multiple browser connections share one desktop instance per configuration.
An explicit quit or stop pauses automatic extension startup until the app is
opened manually. An unexpected crash can be recovered by an extension reconnect.
Stopping the daemon also exits the background desktop app. Standalone CLI hosts
outside the desktop bundle continue to start a daemon directly.

Standard native menus provide editing, window controls, full screen, zoom, hide
and quit commands. Window size, position and page zoom are restored, including
disconnected-display recovery. Links opening new windows go to the system
browser. The WebView has no privileged RPC bridge.

Development uses `~/.config/newsnext-app.dev`; packaged builds use
`~/.config/newsnext-app`. `NEWSNEXT_CONFIG_DIR` selects an isolated configuration.
To try the desktop with an isolated configuration:

```sh
NEWSNEXT_CONFIG_DIR=/tmp/newsnext-desktop-demo NEWSNEXT_WEB_PORT=0 bun run dev:desktop
```

For integration verification, first build a development bundle with
`bun run --cwd apps/desktop build:dev`, then run `bun run verify:desktop`.
On macOS, `bun run verify:desktop --native` also launches the native app and
checks startup/shutdown. The macOS release launcher can also be exercised with
`bun run --cwd apps/desktop scripts/verify-native.ts /absolute/path/NewsNext.app --production`.
These checks use temporary configuration and a random
local port, and execute the daemon and Workers on the bundle's own Bun runtime.
They do not establish visual correctness of the WebView.

## Development

```sh
bun run dev                         # Vite and desktop together, with named logs and shared shutdown
bun run dev:desktop                 # Electrobun native watch; detects an existing Vite server
bun run dev:web                     # Vite at 127.0.0.1:3012; proxy to the running development daemon
bun run dev:daemon                  # repository-only foreground daemon and built UI, without desktop
bun run dev:extension               # WXT at :3013; development extension/native identity
bun run cli install-native-host chrome
bun run cli status --pretty
```

`dev` runs Web and desktop through `concurrently` with named logs; either
process exiting stops the other, and Ctrl-C stops both. The desktop owns the
daemon, so this command does not run `dev:daemon`. Individual commands remain
available for focused work.

Vite at `http://127.0.0.1:3012` serves both browser and desktop UI with HMR/React
Fast Refresh, including shared UI packages. Desktop actions keep native RPC;
HTTP images and Insights use Vite's proxy, which discovers the daemon port over
development IPC. `NEWSNEXT_CONFIG_DIR` is inherited by both processes; use the
same directory if running them in separate terminals.

`dev:desktop` builds the fallback Web assets once, stops the previous development
App, then uses Electrobun's own `dev --watch`. Its `preBuild` hook regenerates
the bridge, shared daemon runtime and native assets before each build/relaunch.
The watch inputs include daemon/CLI sources and their shared workspace packages;
generated output is excluded to prevent rebuild loops. Web/UI changes stay with
Vite and do not restart the App. SDK workspace imports resolve directly to source,
so development startup does not build the SDK package. This does not start a
second daemon.

Development Apps detect Vite and fall back to bundled Web assets when it is
unavailable. `NEWSNEXT_DEV_WEB_URL` explicitly selects a loopback HTTP origin.
Release Apps ignore this setting and always use bundled assets. The desktop
development console summarizes DOM nodes and bounds object dumps before
Electrobun forwards them to the terminal, preserving warning/error text and
stack traces; release builds do not install this formatter.

Use `bun run cli <args>` for repository development; the installed `newsnext`
command belongs to the desktop App. The public CLI connects to the App rather
than spawning a separate daemon. `bun run dev:daemon` invokes a repository-only script;
it is not a hidden command inside the shipped CLI. Offline database maintenance
also stays in repository tooling:

```sh
bun run --cwd apps/daemon dev:db inspect --db /absolute/path/history.db
bun run --cwd apps/daemon dev:db snapshot --from /absolute/path/history.db --db /absolute/path/copy.db
```

The installed CLI uses citty for command definitions and help. App control and
simple setup/validation have short commands; structured business operations use
`newsnext eval` and the SDK. Insight validation is static; use
`client.liveWidgets.data()` in eval to run a data pipeline with parameters.
The CLI connects to the App through local IPC. Its command help lists supported
options; use
`newsnext <command> --help` for each command's flags. With
LAN password protection enabled, API access uses bearer sessions. Extension iframes always
exchange a short-lived, single-use ticket to bind their Radar context, so
third-party cookies are unnecessary. Custom Insight documents remain
sandboxed and receive a separate read-only SDK bridge, never the UI's session.
Their shared runtime and styles belong to `apps/web/public/insights` and are
included in the Web build. The same HTTP listener serves the app, APIs and
custom Insight files at `/insights/<id>/...`; no separate Insight port or internal proxy is used.

```sh
bun run lint
bun run typecheck
bun run test
bun run sources:validate            # validate the development configuration
bun run sources:validate /path/to/config/sources
```

Browser and device behavior must also be checked in the target environments;
builds and HTTP checks do not establish visual or browser-permission correctness.
