# Data streams

The daemon owns acquisition scheduling, normalized Feed results, LiveCard
snapshots and history retention. Feed previews share result protection but do
not create history observations. Foreground LiveCard loads and automatic
collection retain the same normalized content with the card's stable history scope; collection does not depend on an open UI or a connected browser when
a Feed uses daemon-side acquisition.

Workspace mutations are serialized and persisted before being published. Every
Web client receives authoritative Workspace/settings updates through SSE. Feed
loads publish normalized card responses to update each client's query cache.
After reconnecting, clients re-read persisted state and invalidate queries.
Device preferences such as current Board selection remain in that device's local
storage.

Application state reads and SSE publications carry the persisted mutation
revision. A single client state store rejects older responses and overlays only
pending settings patches. Independent device edits to different settings fields
merge in the daemon's serialized mutation queue.

Multiple extensions provide browser capabilities. Settings selects one browser for
Feed fetch, credentials and request rules; Radar page inspection stays with its
issuing extension. Browser-dependent loads fail explicitly when the selected
browser or its required site authorization is unavailable. A viewing device's
cookies and permissions never determine acquisition on the daemon host.
