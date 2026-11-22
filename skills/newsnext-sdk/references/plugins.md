# Local Actions and plugins

## Run installed Actions

```js
const [actions, plugins] = await Promise.all([
  client.localActions.list(),
  client.plugins.list(),
])
return { actions, plugins, pluginActions: await client.plugins.actions() }
```

Invoke the selected Action with inputs matching its descriptor:

```js
return await client.localActions.execute("greet", { name: "Ada" })
// Plugin Action names are qualified by plugin ID:
// return await client.plugins.execute("example.greet", { name: "Ada" })
```

For an uninstalled local Action, use
`client.localActions.runDirectory("/absolute/path/actions/greet", input)`.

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
export default async function greet({ name }, { client, signal }) {
  return { message: `Hello, ${name}` }
}
```

The second argument supplies the current SDK client and AbortSignal. Inputs
and outputs are checked against the manifest's schemas. Trusted JavaScript or
TypeScript modules execute in the daemon's moejs runtime. Use ESM, relative imports
and installed dependencies; the host supplies `@newsnext/sdk/analytics`.
Exercise the Action with representative input before delivery.

The host provides `fetch`, Web request/response APIs, timers, `AbortController`,
supported `node:fs` / `node:fs/promises` operations and `node:buffer`.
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
