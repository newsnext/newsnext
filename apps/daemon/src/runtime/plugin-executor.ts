import type { CallOptions, PluginActionContract, PluginDefinition, PluginHandler } from "@newsnext/sdk"
import { argumentsHint, exampleInput, resultHint } from "@newsnext/sdk/internal/help"
import { NewsNextError } from "@newsnext/sdk"
import { installPluginInvoker, pluginFetch, scriptContext } from "@newsnext/sdk/internal/host"

interface PluginHost {
  names: string[]
  open: (request: string) => { module: string, id: string, request: { input: object }, error?: Failure }
  close: (id: string, result?: string) => { result?: unknown, error?: Failure } | undefined
}
interface Failure { code: string, message: string }

// The same registration code describes the Plugin at discovery and resolves
// its handlers lazily in each Widget or eval execution.
async function register(module: string, discover = false) {
  const handlers = new Map<string, PluginHandler<object>>()
  const definition: PluginDefinition = (await import(module)).default
  if (typeof definition?.setup !== "function") throw new TypeError("Expected a default Plugin with setup()")
  let registering = true
  const actions: Array<PluginActionContract & { name: string, args: string, example: string, result: string }> = []
  const result = definition.setup({
    registerActions(entries) {
      if (!registering) throw new Error("Plugin registration is closed")
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) throw new TypeError("Expected an object of Plugin Actions")
      for (const [name, handler] of Object.entries(entries)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || name === "then" || Object.hasOwn(Object.prototype, name))
          throw new TypeError(`Invalid Plugin Action name: ${name}`)
        if (typeof handler !== "function" || handlers.has(name)) throw new TypeError(`Invalid or duplicate Plugin Action: ${name}`)
        if (handlers.size >= 64) throw new RangeError("Too many Plugin Actions")
        handlers.set(name, handler)
        if (discover) {
          const { description = name, inputSchema = { type: "object" }, outputSchema = {} } = handler.contract ?? {}
          actions.push({
            name,
            description,
            inputSchema,
            outputSchema,
            args: argumentsHint(inputSchema),
            example: exampleInput(inputSchema),
            result: resultHint(outputSchema),
          })
        }
      }
    },
  })
  registering = false
  if (result !== undefined) throw new TypeError("Plugin setup must register synchronously and return nothing")
  return { handlers, network: definition.network ?? [], actions }
}

// Discovery and direct daemon requests do not have a calling script.
export async function plugin({ module, name, input = {} }: { module: string, name?: string, input?: object }) {
  const { fetch, signal } = scriptContext()
  const { handlers, network, actions } = await register(module, !name)
  if (!name) return { network, actions }
  const handler = handlers.get(name)
  if (!handler) throw new Error(`Unknown Plugin Action: ${name}`)
  return handler(input, { fetch, signal })
}

export function installPlugins(fetch: typeof globalThis.fetch) {
  const globals = globalThis as { __newsnextPlugins?: PluginHost }
  const host = globals.__newsnextPlugins
  delete globals.__newsnextPlugins
  if (!host) return
  const names = new Set(host.names)
  const modules = new Map<string, ReturnType<typeof register>>()

  const invoke = async (name: string, serialized: string, { signal, timeoutMs = 60_000 }: CallOptions) => {
    const { id, module, request, error } = host.open(serialized)
    if (error) throw new NewsNextError(error.code, error.message)
    const controller = new AbortController()
    const abort = () => controller.abort(signal?.reason)
    const timer = setTimeout(() => controller.abort(new NewsNextError("TIMEOUT", `${name} timed out`)), timeoutMs)
    signal?.addEventListener("abort", abort, { once: true })
    let result: string | undefined
    let response: ReturnType<PluginHost["close"]>
    try {
      let loaded = modules.get(module)
      if (!loaded) {
        loaded = register(module)
        modules.set(module, loaded)
      }
      const active = controller.signal
      const run = loaded.then(({ handlers }) => {
        active.throwIfAborted()
        const handler = handlers.get(name.slice(name.indexOf(".") + 1))
        if (!handler) throw new NewsNextError("ACTION_NOT_AVAILABLE", `Unknown Plugin Action: ${name}`)
        return handler(request.input, { signal: active, fetch: pluginFetch(fetch, active, id) })
      })
      const cancelled = new Promise<never>((_, reject) => {
        active.addEventListener("abort", () => reject(active.reason), { once: true })
      })
      const value = await Promise.race([run, cancelled])
      active.throwIfAborted()
      result = JSON.stringify(value ?? null)
      if (result === undefined) throw new NewsNextError("INVALID_ACTION_RESULT", "Expected JSON")
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      response = host.close(id, result)
    }
    if (response?.error) throw new NewsNextError(response.error.code, response.error.message)
    return response?.result
  }

  installPluginInvoker((name, request, options) => names.has(name) ? invoke(name, request, options) : undefined)
}
