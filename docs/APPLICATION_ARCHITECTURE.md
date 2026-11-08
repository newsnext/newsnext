# Application boundaries

The daemon owns durable Workspace, shared settings, collection, Feed execution,
Feed snapshots, history and Insights. `packages/application` provides the
portable data model and mutation definitions used by both the UI and daemon.
`workspace.json` is atomically replaced through a serialized mutation queue;
browser storage contains device UI preferences only. There is no Workspace merge
between extensions. Browser identity and connection state are separate from Workspace ownership.

The Go Workspace store persists the canonical `ApplicationData` model directly and
checks entity relationships before committing a mutation. Existing files must
contain the complete current format; invalid files are rejected without rewriting.
Internal collection,
history and Insight consumers use that same model; transport-specific entity IDs
are projected only when needed. HTTP reads and SSE updates share
`{ revision, data, settings }`. The Web client coalesces state reads and rejects
older revisions, retaining structural sharing for unchanged entities. Both Web
entrypoints initialize this state once; a read-only Solid store reconciles cloned
snapshots without a second persistence adapter. Device preferences remain in
browser storage.

Shared settings are validated field patches, merged into the daemon's latest
settings inside its mutation queue. Optimistic edits are queued per client and
removed on failure without discarding later edits or newer authoritative state;
the settings UI reports failed saves. Client normalization never writes a full
settings object back during initialization. Registered Actions provide both
their descriptors and handlers, with the same input, custom and result validation.

`app.invalidateFeedRequests` changes the current Feed request-reuse generation.
It does not delete persisted snapshots or retained history.

The Go daemon uses `database/sql` pools with modernc SQLite for history and
persistent caches. A configuration-scoped writer lease spans initialization,
transactions and cleanup; writes serialize complete transactions. Read queries
use the pools concurrently. Startup validates the current schema before accepting
requests, and shutdown closes connections before releasing the lease. Interrupted
writes fail without automatic replay because their commit outcome may be unknown.

The mygo Go desktop shell owns native menus, tray, windows and App-only settings.
Foreground startup loads the hidden main page while the owned server initializes.
Only the trusted main page may wait for that server's connection; the window is
shown after the server is ready and its first screen has rendered. Background
startup creates no main window.
It supervises the native Go server over a bounded JSON-lines lifecycle channel.
Parent pipe EOF cancels the server and drains its resources. The daemon remains independently runnable
through repository development scripts. The Go Native Messaging host bridges
each browser connection to the shared daemon.
Closing windows preserves the service; explicit quit/stop records a pause that
blocks automatic startup until the user opens the app or runs `newsnext start`.
The Go shell owns the configuration-scoped native lock and desktop control
endpoint. An unexpected server exit keeps the shell, tray and control endpoint
alive. The tray shows the NewsNext Server's starting/running/restarting/stopped
status and always offers Restart Server, disabled while busy. Tray, application-menu
and CLI restarts share one Go-supervised path that drains and replaces even a
healthy Go server process while preserving the native shell. Opening the App, Restart
Server, CLI start and CLI restart can replace a failed child; concurrent requests
share one attempt. A successful replacement supplies a new private session and
reloads the main page. Background browser/SDK requests report an unavailable
backend instead of repeatedly spawning it. CLI stop also shuts down a failed
shell. The Go server child retains a separate resource lease until its databases finish
draining, including after parent EOF; a replacement must wait for that lease.
The CLI launch lock serializes launches, the Go lock identifies the native owner,
and the server lease protects resource cleanup. They have different lifetimes.
Explicit CLI startup opens the window; SDK startup remains in the background.
The App bundles a standalone Go CLI and the Go server with embedded moejs. Its
Install Command Line Tool menu links `~/.local/bin/newsnext` directly to the bundled Go
executable on Unix. The browser host is another entry into the same Go program,
registered directly from the App without configuration-directory launchers or
connection files. Each App keeps its build's development or production identity.
CLI startup delegates to the App. Foreground daemon startup and offline database
maintenance are repository-only development scripts, excluded from the shipped
CLI's imports.
The Go CLI strictly validates commands, required arguments, presets and flags.
Public commands cover App control, diagnostics and simple Insight
scaffolding/static validation. Structured business operations use `eval`
and the SDK; internal SDK and Native Messaging entrypoints stay hidden. CLI
restart delegates to an active desktop host and replaces its Go server child.

The desktop integrates mygo's native updater UI. Production builds include the
public GitHub Releases feed only when their update signing public key is supplied;
development and isolated verification builds omit it. Updates replace the whole
App, including its server, script libraries, CLI and static UI, while data
remains in the configuration root. User-triggered quit pauses automatic startup.
On update relaunch the new App opens in the foreground and clears that pause;
the native quit event stays uncanceled and `OnQuit` waits for the owned backend
to release its databases and instance lock before mygo starts the replacement.

Desktop and Web clients call authenticated `/api/rpc` operations and receive SSE
updates through `/api/events`. Generated mygo bindings provide native actions,
readiness and the desktop's private session; business requests use HTTP directly
rather than native bindings. API sessions never enter URLs. The local extension authenticates through Native Messaging and exchanges its one-use ticket
for an in-memory HTTP bearer session. Radar opens in the desktop main window with its own
short-lived session. No third-party cookie is required.

Browser extensions provide fetch, session reads, request rules and portable Radar
page queries. The Go browser manager owns their connections and a persisted selection
in `runtime/browser.json`. The first successful connection is selected for all
Feeds. New connections do not replace a connected selection. Disconnect falls back
to the earliest remaining connection; reconnecting the old browser does not take
over. Settings → Connections allows explicit switching when several are online.
The daemon owns Feed definitions, callbacks, Actions, Workspace and UI catalogs.
Radar reads the issuing extension's page, while Feed previews use the selected
browser. Cards have no browser ownership; history uses stable `historyScopeId`.
Native Messaging protocol 47 carries browser identity and one-use HTTP bootstrap tickets
only. Its host replies with a ready ticket or an authentication error; it carries no startup
progress, business RPC or HTTP bodies. The daemon owns a private loopback HTTP
listener independent of LAN Web settings. Ticket exchange expires after 30 seconds, and the
Native connection and SSE stream jointly own the authenticated browser session: losing either
revokes its credential and cancels pending work. HTTP bearer tokens are distinct from Web,
desktop and Radar sessions and never enter URLs or persistent storage.

Commands and cancellation use authenticated SSE; replies, badge and Radar requests use HTTP.
Browser responses upload raw binary chunks of at most 256 KiB, sequentially acknowledged only
after Go consumes each chunk. Total request and response bodies are limited to 16 MiB.
Go exposes the response as a streamed moejs `Response`, and holds the shared hostname slot
until EOF or cancellation. No response base64 decoding or JSON body envelope remains.
Request uploads are bounded and buffered because browser streaming uploads cannot use the
local HTTP/1.1 transport. Node SDK fetch exchanges small metadata through its normal SDK
transport, then uses a separate one-request HTTP credential for binary upload and streamed
response download.

The extension also provides targeted login opening in the selected browser profile and
read-only extraction from one already open, exact-URL matching tab. Selectors and returned
text are bounded; missing, ambiguous or navigated tabs fail. It exposes no supplied JavaScript,
clicking, typing, CDP or general automation API. LAN devices use the Web application.

Web Actions call the daemon HTTP API directly. Connection status and Insight
catalog queries refresh on SSE changes and reconnection; a lost SSE connection
marks the daemon unavailable. LiveCard collection always uses the daemon loader,
with `ctx.fetch` bound to the selected browser. Local callbacks may explicitly
use the VM's native Go-backed `fetch` for individual requests. The SDK and Source
context use one ky factory. Both transports enforce the Source's declared network
capabilities and join the daemon's shared hostname queue: one active request and
one request start per rolling 500 ms window by default. Different hostnames proceed
independently, and retries rejoin the queue.

Custom Insight resources are served directly at `/insights/<id>/...` and remain
sandboxed with opaque origins. Their MessagePort SDK bridge forwards read-only
history and Insight data requests to `/api/insight`, without exposing the parent's
session. Radar uses the normal Web UI in the desktop main window, bound to the issuing
extension and its scoped session; the extension action requests that window.

## Feed execution

The SDK owns the public Source definitions, author helpers and configuration schemas.
`packages/source-engine` owns definition validation, defaults, parameter resolution,
loaders and normalization. Feed definitions belong to the daemon
configuration, independently of the app's code and build.

`apps/daemon/internal/server/catalog.go` discovers standalone configuration Sources
and plugin Sources. The adjacent `feeds.go` resolves them through the portable Feed engine.
Standalone Sources replace plugin Sources as a whole. Registry management and
synchronized registry loading are temporarily disabled. Declarative and JavaScript
Sources use the same resolver and output pipeline.

Startup discovers Source entries without reading or executing their definitions.
Feed reads and collection resolve only the requested Source, coalescing concurrent
initialization per Source while allowing unrelated Sources to proceed independently.
Full Feed/Source listings and global Radar matching resolve the complete catalog on
demand. Loaded definitions retain dependency-based invalidation and precedence.
Snapshot and summary reads remain script-free; a snapshot response omits `definition`
while its Source is unresolved, uses `null` for an unavailable definition, and
continues to return compatible retained content. Live loading resolves the Source
before execution, validation and retention.

`apps/daemon/internal/script` runs Source, SDK, Action and Insight scripts in fresh
moejs VMs. The Go host supplies filesystem, HTTP, XML, text decoding and crypto
capabilities. Portable TypeScript libraries provide Source processing and presentation helpers.
Their moejs entrypoints and SDK host bridges live in `apps/daemon/src/runtime`.
Development and verification clients live separately in `apps/daemon/dev`;
`apps/daemon/scripts` contains build and generation commands.
Each VM has a 256 MiB budget. The server permits four active executions and up to
64 queued executions; nested calls fail with overload rather than waiting on all
occupied slots. Go contexts cancel execution, timers and host calls. Imported-file
hashes track dependencies and invalidate changed modules. Browser fetch retains
the selected browser's session and cancellation lease.

The daemon persists protected Feed results and LiveCard snapshots in its cache
store. Request identity includes Feed ID, version, normalized parameters and browser
identity; different sessions do not share protected results. Foreground and scheduled loads
use the same pipeline. History retention stays on LiveCard paths; previewing a
Feed does not retain it. Collection runs with daemon lifetime, independently of
viewing devices and extension UI lifetime.

The Web UI receives descriptors and normalized content over authenticated HTTP.
It owns presentation and transient query state. The extension receives only
browser-environment operations and portable Radar page queries; it owns neither
Source resolution nor Feed output rendering.

Output structures and metadata precedence are defined in the
[Source and Feed authoring guide](SOURCE_GUIDELINE.md). Persistent content uses
the current schema; history returns retained facts without read-time repair.
Explicit user overrides remain separate from automatic collection facts.

Foreground reads refresh the current cache without directly inserting History.
Automatic daemon collection retains fresh
results, including unchanged content. It may retain a cached foreground result
at its original fetch time; dataset/timestamp uniqueness prevents duplicates.
Widget data is computed when viewed or manually refreshed, with 60-second
request protection; it has no separate background schedule.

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
Settings → Connections allows switching servers; switching reloads the page to
discard the previous server's event stream, queries and application state.
`/?connect=1` also opens the connection screen if the saved server is offline.

The daemon allows API CORS only for the exact hosted origin and validates
preflight methods and headers. Session authentication, client headers and Host
validation still apply. Configure LAN password protection in Settings → Connections.

Chrome requires local network access permission for the hosted client. Other
browsers may require HTTPS on the daemon. `127.0.0.1` addresses the browsing
device itself; phones must use the daemon computer's LAN IP and enable LAN access
in Settings → Connections.

## Web access settings

Settings → Connections exposes a Web access master switch, a LAN access switch,
reachable IPv4 addresses, and optional LAN password protection. Loopback
requests to localhost/127.0.0.0/8/::1 are password-free only when the socket
peer is also loopback; proxy headers do not establish local trust. Sessions
issued without a password over loopback remain local-only. `/api/auth` reports
the policy for the requesting connection. Switches apply immediately; passwords
have a separate Set password / Change password action. First-time protection is
enabled atomically when the password is submitted. LAN access changes the
listener between loopback and all IPv4 interfaces on the same port without
restarting the daemon. An explicit `NEWSNEXT_WEB_HOST` override owns the
listening address and disables that switch. The configuration remains in
`web-server.json`; password hashes use Argon2id and stay in the ignored
`runtime/web/password-hash` file with owner-only permissions. Passwords are
never returned to clients. Password protection requires a configured password
hash. Changing password protection revokes Web login and anonymous sessions and reconnects event streams; desktop and ticket-bound popup
sessions remain valid. Radar popups cannot change Web access settings.

Disabling Web access blocks the main Web routes, browser authentication and
ordinary Web API sessions, and revokes existing Web logins. The internal HTTP
listener remains available on loopback for desktop requests, images, Insights and
Radar; desktop and ticket-bound popup sessions retain API access. LAN and password
preferences survive disabling, restart and re-enabling. An explicit host
environment override retains its bind address while the access restrictions
still apply. Re-enable Web access through the desktop app or local IPC.

The Web port is configurable (1–65535) with a separate Apply port action.
Editing a port probes availability without reserving it or changing the service;
Apply stays disabled until that candidate passes. Changing it binds the new
listener before retiring the previous port; occupied ports or persistence
failures leave the old service available. An explicit nonzero
`NEWSNEXT_WEB_PORT` owns the port and disables editing. The selected port is
persisted in `web-server.json` and updates local/LAN addresses and popup
tickets. A transport event announces the new port before SSE streams close:
browser clients reconnect at the new backend, desktop clients reload with
updated resource and Insight origins, and extension popups request a new
native-bound ticket.
