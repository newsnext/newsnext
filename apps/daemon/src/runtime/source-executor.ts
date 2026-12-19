import type { FeedSecrets } from "@newsnext/sdk/models"
import { createFetch } from "@newsnext/sdk/fetch"
import { callHost, fetchThroughHost } from "@newsnext/sdk/internal/host"
import { readLoaderBytes } from "@newsnext/source-engine/loaders/response"
import { resolveSourceUrl } from "@newsnext/source-engine/source"

interface LoadInput {
  module: string
  exportName: string
  baseUrl?: string
  params: unknown
  secrets?: Record<string, string>
}

export async function loadWidget(input: LoadInput & { context: Record<string, unknown> }) {
  const { client } = await import("@newsnext/sdk")
  if (!input.context.liveWidgetId) return load(input, { ...input.context, client })
  const { input: payload, values: initial, ...identity } = input.context
  const values = Object.assign(Object.create(null), initial)
  const copy = (value: unknown) => JSON.parse(JSON.stringify(value))
  const storage = {
    async get(key: string) {
      return copy(values[key] ?? null)
    },
    async set(key: string, value: unknown) {
      values[key] = copy(value)
    },
    async delete(key: string) {
      delete values[key]
    },
  }
  const result = await load({ ...input, params: payload }, { ...identity, client, params: input.params, storage })
  return { result: result ?? null, values }
}

export async function load(input: LoadInput, context?: Record<string, unknown>) {
  const signal = new AbortController().signal
  const send = globalThis.fetch
  Object.defineProperty(globalThis, "fetch", { value: undefined, writable: false, configurable: false })
  const fetch = createFetch({ signal, fetch: (input, init) => fetchThroughHost(send, input, init) })
  const updates: Record<string, string> = Object.create(null)
  const values = new Set<string>()
  const secrets = new Proxy(Object.assign(Object.create(null) as FeedSecrets, input.secrets), {
    // Ordinary assignment and Object.assign both enter defineProperty. Keep every
    // written value for error redaction, including values overwritten later.
    defineProperty(target, key, descriptor) {
      if (typeof key !== "string" || "get" in descriptor || "set" in descriptor
        || ("value" in descriptor && descriptor.value !== undefined && typeof descriptor.value !== "string")) {
        throw new TypeError("Secret values must be strings or undefined")
      }
      if (!Reflect.defineProperty(target, key, descriptor)) return false
      if ("value" in descriptor) {
        updates[key] = descriptor.value ?? ""
        if (typeof descriptor.value === "string") values.add(descriptor.value)
      }
      return true
    },
    deleteProperty(target, key) {
      if (!Reflect.deleteProperty(target, key)) return false
      if (typeof key === "string") updates[key] = ""
      return true
    },
  })
  try {
    const callback = (await import(input.module))[input.exportName]
    if (typeof callback !== "function") throw new TypeError(`Source module must export function '${input.exportName}'`)
    return await callback(input.params, {
      ...context,
      fetch,
      resolveUrl: (url: string) => resolveSourceUrl(url, input.baseUrl),
      exec: (command: string, args: string[] = []) => callHost("source.exec", { command, args }, { signal }),
      signal,
      get secrets() {
        return secrets
      },
    })
  } finally {
    // A refreshed login remains useful even if a later request fails. Await the
    // browser acknowledgement before the execution result or error can escape.
    if (Object.keys(updates).length) await callHost("source.secrets", { updates, values: [...values] })
  }
}

export async function request(input: LoadInput & { context?: Record<string, unknown> }) {
  const context = input.context && { ...input.context, client: (await import("@newsnext/sdk")).client }
  const result = await load(input, context)
  if (!(result instanceof Response)) throw new TypeError("request must return a Response")
  return readLoaderBytes(result)
}

export async function radar(input: { feeds: any[], context: any, inspect?: boolean }) {
  const { createRadarMatcher } = await import("@newsnext/application/radar/matcher")
  const matcher = createRadarMatcher(input.feeds)
  if (input.inspect) return { pageQueries: matcher.getPageQueries(input.context), pageParams: matcher.getPageParams(input.context), count: matcher.getSuggestions(input.context).length }
  return matcher.getSuggestions(input.context).flatMap((suggestion) => {
    const feed = input.feeds.find(feed => feed.id === suggestion.feedId)
    return feed ? [{ ...suggestion, feed }] : []
  })
}

export async function validateRadar(feeds: Pick<import("@newsnext/sdk/models").FeedDescriptor, "id" | "params" | "radar">[]) {
  const { validateRadarRules } = await import("@newsnext/source-engine/radar/validation")
  for (const feed of feeds) validateRadarRules(feed.radar, `${feed.id}.radar`, feed.params ?? {})
}
