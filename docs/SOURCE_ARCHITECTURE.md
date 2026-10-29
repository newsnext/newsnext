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

The first connected browser is automatically selected for every Feed execution. A Feed captures that
connection; `ctx.fetch`, automatic secrets and request rules use it together.
Multiple extensions can connect; new connections do not replace a connected
selection. Disconnect falls back to another connected browser. Settings can change
the selection explicitly. Radar reads the issuing browser's page; previews and created cards use
the application-selected browser. Ordinary Workspace Actions do not require one.
Local callbacks may explicitly replace `ctx.fetch` with native Bun fetch. Browser
capabilities are required only when used, so daemon-only acquisition works offline.
Selection changes cancel browser calls and reject stale execution results.
Secrets remain cached by Source and browser identity and never reach Web clients.

Cards have no browser binding or takeover operation. Their stable `historyScopeId`
keeps collection, search and ranking on the retained history namespace when the
selected browser changes. New cards use the application history scope.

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
