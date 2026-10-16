# Application boundaries

The daemon owns durable Workspace, shared settings, collection, Source execution,
Source snapshots, history and Insights. `packages/application` provides the
portable data model and mutation definitions used by both the UI and daemon.
`workspace.json` is atomically replaced through a serialized mutation queue;
browser storage contains device UI preferences only. There is no Workspace merge
or ownership takeover between extension Workers.

The Web app calls authenticated `/api/rpc` operations and receives SSE updates
through `/api/events`. API sessions never enter URLs. The local extension obtains
one-use popup tickets over Native Messaging; the iframe exchanges its ticket for
an in-memory bearer session. No third-party cookie is required.

Browser Workers execute browser fetch, session reads, request rules and portable
Radar page queries. Source definitions, callbacks, business Actions and UI are
never sent to them. A Source execution captures its selected fetch environment
and browser Worker. Native Messaging is local-only; LAN devices use the Web app.

Custom Insight resources use document-scoped URL capabilities, distinct from API
sessions, and remain sandboxed with opaque origins. Their MessagePort SDK bridge
allows read-only history and Insight data requests, without exposing the parent's
session. The embedded Radar page uses the normal Web UI and renders LiveCards
there; the extension popup contains only an iframe and site-authorization controls.
