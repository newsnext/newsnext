# Plugin Actions

Use a Plugin to share an operation across Widgets, eval and the Console.
For a single interactive Widget, use [instance Actions](widget-authoring.md#livewidget-state-and-actions).

## Register

Find the Plugins directory in `(await client.status()).paths.plugins`.
Each subdirectory names one Action namespace. For example, create
`plugins/words/index.ts` with the following code.

```ts
import { definePlugin } from "@newsnext/sdk"

function count({ text }: { text: string }) {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export default definePlugin({
  setup(ctx) {
    ctx.registerActions({ count })
  },
})
```

The key `count` registers `client.plugins.words.count`. Plain functions accept an object and return a JSON
value or a promise for one.

## Add validation

When callers need a discoverable contract, replace the function above with a
callable Action. Import `Type` from the daemon's bundled TypeBox entry.

```ts
import { defineAction, Type } from "@newsnext/sdk/plugin"

const count = defineAction({
  description: "Count whitespace-separated words.",
  params: Type.Object({ text: Type.String() }, { additionalProperties: false }),
  result: Type.Integer({ minimum: 0 }),
  run({ text }) {
    return text.trim().split(/\s+/).filter(Boolean).length
  },
})
```

The daemon checks `params` and `result` at the Action boundary. Keep schemas
self-contained. Inside another handler call `count({ text }, ctx)` directly.
This uses the same VM and context and skips a second SDK request and validation.

## Call

```js
const { words } = client.plugins
return await words.count({ text: "Hello world" })
```

Call `client.plugins[id][method](input)` for dynamic names. Discover Plugins
with `client.help({ path: "plugins" })` and list their methods with `client.help({ path: "plugins.words" })`.
For an optional dependency, check `await client.help({ path: "plugins.words.count" })`.
Exact help derives `signature`, `example` and `returns` from the registered
contract. An undeclared result appears as `JSON`. Use
`client.help({ path: "plugins.words.count", schema: true })` to inspect the schemas.
Method properties are created on demand even when the Plugin is missing.

In TypeScript, use the same object for registration and client types. Include the
declaration in the caller's type environment.

```ts
import type { PluginMethods } from "@newsnext/sdk"

const methods = { count }
declare module "@newsnext/sdk" {
  interface PluginActions {
    words: PluginMethods<typeof methods>
  }
}
```

Trusted SDK clients, Widget loaders and instance Action handlers can invoke
Plugin Actions. Source loaders and HTML frames cannot.

## Runtime

Use exactly one entry, `index.js` or `index.ts`. Follow the
[script import rules](sdk.md#script-imports) for setup and all Actions.
Choose a namespace outside the built-in domains and avoid `then` and prototype names.
Declare 1–64 unique Action names using letters, digits and underscores,
starting with a letter or underscore. Failed registration excludes the entire
Plugin. Check the server log for diagnostics.

Install only trusted local code. The host runs `setup` during discovery and
on first use in each Widget or eval execution. Register synchronously and
deterministically. Keep side effects in handlers. Only the handlers of a Plugin
used by the current script are loaded into its VM. Repeated calls in that
execution reuse the same functions. Module state expires when the script ends.

Plugin code shares the caller's JS globals and execution deadline. Keep state
local to the module, handle cancellation and avoid blocking the event loop.
The Plugin SDK exposes helpers without the caller's application client. Keep
inputs and results JSON-compatible. Direct daemon requests without a calling
script run in their own temporary VM.

For HTTP, declare top-level `network` using [Source network rules](source-authoring.md#network-rules).
Handlers receive `(input, { fetch, signal })`. Pass the signal to requests.
The Plugin uses its own rules independently of the calling Widget.
Plugin Actions have no Workspace client, command binding or instance storage.
