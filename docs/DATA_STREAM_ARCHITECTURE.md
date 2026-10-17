# Data streams

The daemon owns acquisition scheduling, normalized Source results, LiveCard
snapshots and history retention. Source previews share result protection but do
not create history observations. Foreground LiveCard loads and automatic
collection retain the same normalized content with the stable daemon Worker
identity; collection does not depend on an open UI or a connected browser when
a Source uses daemon-side acquisition.

Workspace mutations are serialized and persisted before being published. Every
Web client receives authoritative Workspace/settings updates through SSE. Source
loads publish normalized card responses to update each client's query cache.
After reconnecting, clients re-read persisted state and invalidate queries.
Device preferences such as current Board selection remain in that device's local
storage.

The browser extension is an environment Worker. It provides fetch, session access,
request rules and Radar inspection. Browser-dependent loads fail explicitly when
the Worker or its required site authorization is unavailable. A viewing device's
cookies and permissions never determine acquisition on the daemon host.
