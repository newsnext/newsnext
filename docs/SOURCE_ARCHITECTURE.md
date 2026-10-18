# Source execution boundaries

The SDK owns the public Provider definitions, author helpers and configuration schemas.
`packages/source-engine` owns definition validation, defaults, parameter resolution,
loaders, normalization and annotation rendering. Source definitions belong to the daemon
configuration, independently of the app's code and build.

`apps/daemon/src/catalog.ts` discovers standalone configuration Sources and plugin
Providers. `apps/daemon/src/app-service.ts` resolves them through the Source engine. Standalone
Providers replace plugin Providers as a whole. Registry management and
synchronized registry loading are temporarily disabled. Declarative and JavaScript
Providers use the same resolver and output pipeline.

The daemon executes every Source pipeline. Local module callbacks stay in tracked
JavaScript Workers; `local-source-runner.ts` binds those callbacks to the normal
loader pipeline without serializing executable code into the browser extension.
File dependencies and revisions remain authoritative for reloads. The executable
catalog and local callback/response bridge live under `apps/daemon/src/source`;
they are not public SDK entrypoints. Each application reads its own current
Source catalog and callback sessions; no process-global catalog, callback host or
duplicate catalog cache is used.

A Source execution captures its browser Worker. `ctx.fetch` uses that browser's
session by default, guarded by declared network capabilities. Session-secret
reads and request rules use the same browser. Radar previews use the popup's
issuing browser; created cards persist its identity through restart and collection.
If that browser disconnects, requests fail rather than switch to another session.
There is no global request environment setting or Source environment declaration.
Local Source modules may explicitly replace `ctx.fetch` with native Bun fetch
per request, without inheriting browser cookies or extension request rules.
Secrets are cached by Provider and browser identity only when their Source
definition permits caching, and are never sent to Web UI clients.
When a card's browser is unavailable, its error state offers explicit takeover
by a connected browser. Desktop WebViews direct the user to the browser; the
desktop host never becomes a cookie-bearing Worker. Popup takeovers use only
the issuing browser. The daemon validates both the expected old binding and
the selected browser's connection; it never switches sessions automatically.
Takeover changes `workerId` while preserving the original `historyWorkerId`.
Collection, search and ranking history continue using that retained identity;
secrets and request protection remain scoped to the actual execution browser.
Existing cards use their `workerId` for history until their first takeover.

The daemon persists protected Source results and LiveCard snapshots in its cache
store. Request identity includes Source ID, version, normalized parameters and browser
identity; different sessions do not share protected results. Foreground and scheduled loads
use the same pipeline. History retention stays on LiveCard paths; previewing a
Source does not retain it. Collection runs with daemon lifetime, independently of
viewing devices and extension UI lifetime.

The Web UI receives descriptors and normalized content over authenticated HTTP.
It owns presentation and transient query state. The extension receives only
browser-environment operations and portable Radar page queries; it owns neither
Provider resolution nor Source output rendering.
