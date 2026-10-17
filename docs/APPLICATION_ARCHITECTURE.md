# Application boundaries

The daemon owns durable Workspace, shared settings, collection, Source execution,
Source snapshots, history and Insights. `packages/application` provides the
portable data model and mutation definitions used by both the UI and daemon.
`workspace.json` is atomically replaced through a serialized mutation queue;
browser storage contains device UI preferences only. There is no Workspace merge
or ownership takeover between extension Workers.

The desktop host loads the daemon module in the same Bun process and owns the
native menu bar and optional WebView windows. The daemon has no dependency on
Electrobun and remains independently runnable through the headless CLI. Packaged
Native Messaging hosts bridge each browser connection to the shared daemon and
request background desktop startup. Closing windows preserves the service;
explicit quit/stop records a pause that blocks automatic startup until the user
opens the app. A crash leaves no pause and permits reconnection recovery.
CLI restart delegates to an active desktop host and restarts its daemon in place.

The Web app calls authenticated `/api/rpc` operations and receives SSE updates
through `/api/events`. API sessions never enter URLs. The local extension obtains
one-use popup tickets over Native Messaging; the iframe exchanges its ticket for
an in-memory bearer session. No third-party cookie is required.

Browser Workers execute browser fetch, session reads, request rules and portable
Radar page queries. Source definitions, callbacks, business Actions and UI are
never sent to them. A Source execution captures its selected fetch environment
and browser Worker. Native Messaging protocol 42 exchanges browser identity and
environment operations only; it carries no Workspace or UI catalogs. Native
Messaging is local-only; LAN devices use the Web app.

Web Actions call the daemon HTTP API directly. Connection status and Insight
catalog queries refresh on SSE changes and reconnection; a lost SSE connection
marks the daemon unavailable. LiveCard collection always uses the daemon loader,
which selects its configured daemon or browser fetch environment.

Custom Insight resources are served directly at `/insights/<id>/...` and remain
sandboxed with opaque origins. Their MessagePort SDK bridge forwards read-only
history and Insight data requests to `/api/insight`, without exposing the parent's
session. The embedded Radar page uses the normal Web UI and renders LiveCards
there; the extension popup contains only an iframe and site-authorization controls.

## Hosted Web client

`apps/web` can also run as a static client at `https://web.newsnext.app`.
Build it with `bun run --cwd apps/web build:hosted`, or build and publish it
with `bun run --cwd apps/web deploy`. Its own Wrangler configuration deploys
Cloudflare static assets with SPA navigation fallback; the local daemon's
normal `dist` build remains independent.

The hosted client asks for a daemon HTTP(S) origin on first use and remembers
it in the browser. Requests, images, SDK calls and the fetch-based event stream
go directly from the browser to that daemon. No daemon data is proxied through
Cloudflare. Sessions and device state are scoped to the backend origin.
Settings → Integration allows switching servers; switching reloads the page to
discard the previous server's event stream, queries and application state.
`/?connect=1` also opens the connection screen if the saved server is offline.

The daemon allows API CORS only for the exact hosted origin and validates
preflight methods and headers. Existing token authentication, client headers
and Host validation still apply. Enable `requireToken` in the daemon's
`web-server.json` when access-token authentication is needed.

Chrome requires local network access permission for the hosted client. Other
browsers may require HTTPS on the daemon. `127.0.0.1` addresses the browsing
device itself; phones must use the daemon computer's LAN IP, with the daemon
listening on the LAN interface (`bun run cli web serve --host 0.0.0.0`).
