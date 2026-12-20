# Local Actions and plugins

A plugin packages Sources, Widgets and Actions together. Each can also be
installed independently. A Source produces Feed data. A Widget can consume
LiveCard snapshots or history and call an Action to process that data. A Widget
can use a plugin Action even when they come from different packages.

## Run installed Actions

Use `client.plugins.list()` for package contents. Use `client.actions.list()`
to find callable Actions, including their input and output schemas.

```js
const local = await client.actions.list({ origin: "local" })
const plugin = await client.actions.list({ origin: "plugin", prefix: "example." })
return [...local, ...plugin].map(({ name, description }) => ({ name, description }))
```

Call a standalone Action by its directory name, or qualify a plugin Action
with its plugin ID. Built-in names take precedence over exact name collisions.

```js
return await client.actions.execute("greet", { name: "Ada" })
```

```js
return await client.actions.execute("example.greet", { name: "Ada" })
```

Review the installed code and its `action.json` before calling it. Each
Action uses its own network and command rules, including when invoked by a Widget or eval.
Eval and Widgets cannot run arbitrary Action directories.

Query NewsNext and combine operations in the Widget or eval script. Pass the
data the Action needs as JSON. For example, in eval:

```js
const [card] = await client.actions.liveCard.list()
if (!card) return null
const { content } = await client.actions.liveCard.readSnapshot({ cardId: card.cardId })
if (!content?.items.length) return null
return client.actions.execute("example.summarize", { items: content.items })
```

## Author an Action

Use `paths.actions` from `client.status()` for independent Actions. Each
`<action-id>/` contains `action.json` and `index.mjs`.

Use the generated [Action schema](schemas/action.json) for manifest fields:

```json
{
  "description": "Return a greeting",
  "inputSchema": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"], "additionalProperties": false },
  "outputSchema": { "type": "object", "properties": { "message": { "type": "string" } }, "required": ["message"], "additionalProperties": false }
}
```

```js
export default async function greet({ name }, ctx) {
  return { message: `Hello, ${name}` }
}
```

The second argument supplies `ctx.signal` for cancellation,
[`ctx.fetch`](sdk.md#http-requests) for HTTP and `ctx.exec` for local commands.
The host checks inputs and outputs against the manifest's schemas.

### Local commands

An Action can run commands only when its own `action.json` declares matching
[`exec` rules](source-authoring.md#local-commands). For example, add this field
to allow one exact invocation of the GitHub CLI.

```json
{
  "exec": [{ "command": "gh", "args": ["api", "notifications"] }]
}
```

```js
export default async function notifications(_, ctx) {
  const { stdout, exitCode } = await ctx.exec("gh", ["api", "notifications"])
  if (exitCode !== 0) throw new Error(`gh exited with code ${exitCode}`)
  return { notifications: JSON.parse(stdout) }
}
```

Prefer exact arguments. An empty `args` array permits only a command with
no arguments. Omitting `args` allows arbitrary arguments. Commands run as
the daemon user and can access files and networks independently of the
script's restrictions. Review the command before installing the Action.

### Network and imports

Omit `network` or set it to `[]` to deny HTTP through `ctx.fetch`. To use HTTP, add
[network rules](source-authoring.md#network-rules) to that Action's own
`action.json`. For example, the following field permits a single POST route.

```json
{
  "network": [{ "host": "api.example.com", "path": "/v1/summarize", "methods": ["POST"] }]
}
```

```js
export default async function summarize({ items }, ctx) {
  return ctx.fetch("https://api.example.com/v1/summarize", { method: "POST", json: { items } }).json()
}
```

The first matching rule chooses direct HTTP (default), `extension.fetch` or
`extension.render`. Browser credentials require an explicit rule. Requests
cannot follow redirects. Each execution allows 64 attempts including retries.
Global `fetch` and browser secret bindings are unavailable.

Standalone and plugin Actions have no `ctx.client` or application transport.
Imported clients cannot query NewsNext, run built-ins or invoke another
Action, even in the same plugin. Put shared code in ordinary ESM modules
such as `lib/translate.mjs` and import them from each entry point.

JavaScript and TypeScript modules execute in the daemon's moejs runtime.
Keep imports and dependencies inside the plugin package or, for a standalone
Action, inside its own directory. Import static data with
`import schema from "./schema.json" with { type: "json" }`. Filesystem APIs
such as `node:fs` and `node:fs/promises` are unavailable.
The host supplies `@newsnext/sdk/analytics`.
Exercise the Action with representative input before delivery.

The host provides Web request/response APIs, timers, `AbortController` and `node:buffer`.
Use `hash(text, algorithm)`, `nanoid(size, alphabet?)` and `uuid()` from `@newsnext/sdk/source`
for hashing and secure random identifiers. Use SDK helpers for HTML parsing and
transformations. Other Node built-ins and Bun APIs are unavailable.

## Bundle capabilities

Place a package in `<plugin-id>/` under `paths.plugins` from `client.status()`.
Its `plugin.json` follows the [Plugin schema](schemas/plugin.json):

```json
{ "name": "Example" }
```

Capabilities are discovered relative to the plugin directory, with no
per-capability manifest list:

| Directory                | Contents                                                                  |
| ------------------------ | ------------------------------------------------------------------------- |
| `actions/<action-name>/` | `action.json` and `index.mjs`, as above                                   |
| `widgets/<widget-id>/`   | [Widget files](widget-authoring.md)                                       |
| `sources/`               | [Source manifests and callback modules](source-authoring.md#source-files) |

Include at least one capability. Plugin IDs and Action names use letters,
digits, underscores, and hyphens; names are qualified as `<plugin-id>.<action-name>`.
Standalone capabilities work without a plugin. A standalone Source takes
priority over a plugin Source with the same ID and replaces the entire Source;
removing it restores the lower-priority definition.

Action execution validates its manifest, input and output on each call. Missing
Actions return `ACTION_NOT_AVAILABLE`; script failures preserve structured error
codes such as `JAVASCRIPT_FAILED`. Invalid plugins are omitted from discovery.
