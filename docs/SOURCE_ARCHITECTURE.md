# Source execution boundaries

The SDK owns Provider definitions, validation, defaults, parameter resolution,
loaders, normalization and presentation. Source definitions belong to the daemon
configuration, independently of the app's code and build.

`apps/cli/src/catalog.ts` discovers standalone configuration Sources and plugin
Providers. `apps/cli/src/app-service.ts` resolves them through the SDK. Standalone
Providers replace plugin Providers as a whole. Registry management and
synchronized registry loading are temporarily disabled. Declarative and JavaScript
Providers use the same resolver and output pipeline.

The daemon executes every Source pipeline. Local module callbacks stay in tracked
JavaScript Workers; `local-source-runner.ts` binds those callbacks to the normal
loader pipeline without serializing executable code into the browser extension.
File dependencies and revisions remain authoritative for reloads.

A Source execution captures its fetch environment and browser Worker. `ctx.fetch`
is guarded by declared network capabilities. Browser mode delegates actual HTTP
requests, session-secret reads and request rules to the host extension. Daemon mode
uses daemon-side fetch and does not inherit browser cookies. Source modules may
still explicitly use Bun fetch independently of `ctx.fetch`. Browser fetch
failures never switch to daemon networking implicitly. Secrets are cached only when their
Source definition permits caching and are never sent to Web UI clients.

The daemon persists protected Source results and LiveCard snapshots in its cache
store. Request identity includes Source ID, version and normalized parameters;
fetch environments do not share protected results. Foreground and scheduled loads
use the same pipeline. History retention stays on LiveCard paths; previewing a
Source does not retain it. Collection runs with daemon lifetime, independently of
viewing devices and extension UI lifetime.

The Web UI receives descriptors and normalized content over authenticated HTTP.
It owns presentation and transient query state. The extension receives only
browser-environment operations and portable Radar page queries; it owns neither
Provider resolution nor Source output rendering.
