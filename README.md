# NewsNext App

An independent, private Bun monorepo for a daemon-hosted NewsNext Web application.
The daemon owns Workspace, collection, history, Sources and Insights. Browsers on
other devices use the same Web app. The host browser extension
provides fetch, session access, request rules and Radar page inspection; its popup
embeds the daemon's Radar page and does not bundle React or LiveCard rendering.

- `apps/cli`: TypeScript CLI, daemon, LAN server and native host.
- `apps/web`: React UI, including the iframe-hosted Radar page.
- `apps/extension`: browser environment Worker and small iframe popup.
- `packages/application`: shared application models, mutations and Radar matching.
- `packages/sdk`, `packages/ui`, and other packages: copied shared code.

The daemon discovers Providers from its configuration's `sources/` directory and
installed plugins. Standalone Sources override plugin Providers as a whole.
Registry management and synchronized registry loading are temporarily disabled.
The app does not bundle Source definitions; its build and tests do not require a
configuration checkout. The Web catalog and Radar use the same resolved Sources.

## Build and run

```sh
bun install
bun run build
bun run start --host 0.0.0.0
```

Open `http://<host-ip>:7331` from a device on the LAN. Access-token login is
temporarily disabled by default, so the Web app opens directly. The bind address
is saved in `web-server.json` under the configuration directory. The default bind
address is loopback; `--host 0.0.0.0` enables LAN access. This HTTP listener is intended for a trusted LAN.

To restore token login, set `"requireToken": true` in `web-server.json` and restart
the daemon. It will use the `web-access-token` file in that configuration directory.

The Web app uses browser history routes such as `/board/<id>?layer=next`.
The daemon serves the app entry for Board links, including direct visits and refreshes.

Production defaults use `~/.config/newsnext-app`; development defaults use
`~/.config/newsnext-app.dev`. Both config/IPC namespaces and extension identities
are separate from the original NewsNext checkout. No existing data is copied or
migrated automatically. Use `--config-dir` for additional isolated instances.

In the local wrapper workspace, `~/.config/newsnext-app.dev` links to the private
`app-config.dev` submodule. It tracks development Sources, plugins, Insights, and
service configuration. Databases, logs, generated runtime files, backups, workspace
state, and credentials remain local and ignored. The app builds independently of
this configuration checkout.

Load `apps/extension/dist/chrome-mv3` as an unpacked extension on the daemon host,
then register **this checkout's** built native host for that browser:

```sh
node apps/cli/dist/cli.js install-native-host chrome --production --create
```

The default Source fetch environment is **Browser**. The extension requires access
to all HTTP/HTTPS sites through its manifest; it never requests host permissions
at runtime. The daemon enforces each Source's declarative `capabilities.network`
allowlist before delegating requests to the browser.
Cookie access is also declared in the manifest. The extension does not check or
request permissions at runtime; the daemon selects session reads from Source
secret declarations.
For anonymous daemon-side requests, explicitly choose **Node**
in Settings → CLI. The environment is captured for each Source execution; failed
browser requests never silently fall back to Node. Request rules and automatic
browser secrets require Browser mode. Native Messaging stays local to the host;
LAN clients never connect directly to the extension.

## Development

```sh
bun run dev                         # foreground daemon at :7332 and built UI, development config
bun run dev:web                     # Vite at 127.0.0.1:3012; proxy to development daemon :7332
bun run dev:extension               # WXT at :3013; development extension/native identity
bun run cli install-native-host chrome --create
bun run cli status --pretty
```

Do not use the global `newsnext` development wrapper for this repository. With
token login enabled, API access uses bearer sessions. Extension iframes always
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
