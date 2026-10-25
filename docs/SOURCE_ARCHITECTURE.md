# Feed execution boundaries

The SDK owns the public Source definitions, author helpers and configuration schemas.
`packages/source-engine` owns definition validation, defaults, parameter resolution,
loaders and normalization. Feed definitions belong to the daemon
configuration, independently of the app's code and build.

`apps/daemon/src/catalog.ts` discovers standalone configuration Sources and plugin
Sources. `apps/daemon/src/app-service.ts` resolves them through the Feed engine. Standalone
Sources replace plugin Sources as a whole. Registry management and
synchronized registry loading are temporarily disabled. Declarative and JavaScript
Sources use the same resolver and output pipeline.

The daemon executes every Feed pipeline. Local module callbacks stay in tracked
JavaScript Workers; `local-source-runner.ts` binds those callbacks to the normal
loader pipeline without serializing executable code into the browser extension.
File dependencies and revisions remain authoritative for reloads. The executable
catalog and local callback/response bridge live under `apps/daemon/src/source`;
they are not public SDK entrypoints. Each application reads its own current
Feed catalog and callback sessions; no process-global catalog, callback host or
duplicate catalog cache is used.

A Feed execution captures its browser Worker. `ctx.fetch` uses that browser's
session by default, guarded by declared network capabilities. Session-secret
reads and request rules use the same browser. Radar previews use the popup's
issuing browser; created cards persist its identity through restart and collection.
If that browser disconnects, requests fail rather than switch to another session.
There is no global request environment setting or Feed environment declaration.
Local Feed modules may explicitly replace `ctx.fetch` with native Bun fetch
per request, without inheriting browser cookies or extension request rules.
Secrets are cached by Source and browser identity only when their Feed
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

A Feed returns `{ metadata?, items }`. Collection identity directly owns
`id/icon/url`, independently of item order. LiveCard and item titles use ordered
arrays of text and entities. Collection titles are declared directly, without
name/label projection. Supplementary `info` values are
scalars, formatted scalars, entities or entity arrays. JSON/HTML extraction mirrors
these structures; repeated entities use bounded `items/fields` projection.
There is no post-load annotation callback or parallel text array. The Web UI
allocates whole entities and values within the current view and owns image loading
fallback and duplicate suppression, independently of relationship names.
Persistent content and cached responses use the current schema directly.
Source inputs accept this contract, with plain strings as title shorthand.
History returns retained facts as recorded, without format repair at read time.
Explicit user overrides remain separate from automatic collection facts.
