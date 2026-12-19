import type { FeedNetworkRule, FeedSecrets } from "@newsnext/sdk/models"
import type { FeedRequestCandidate } from "@newsnext/source-engine/feed/resolver"
import type { SourceRuntime } from "@newsnext/source-engine/types"
import { Buffer } from "node:buffer"
import { firstJsonSchemaIssue, rssConfigDefinition } from "@newsnext/sdk/schemas"
import { validateRequestRoutes } from "@newsnext/source-engine/feed/network"
import { createFetch } from "@newsnext/sdk/fetch"
import { callHost, fetchThroughHost } from "@newsnext/sdk/internal/host"
import { toFeedDescriptor } from "@newsnext/source-engine/request"
import { inspectSourceFeed, resolveSourceManifest } from "@newsnext/source-engine/source"

declare const __newsnextProcessing: Pick<SourceRuntime, "decodeText" | "extractHtml" | "htmlToMarkdown" | "parseRss">

const runtime: SourceRuntime = {
  decodeText: (data, encoding) => __newsnextProcessing.decodeText(data, encoding),
  extractHtml: (html, options) => __newsnextProcessing.extractHtml(html, options),
  htmlToMarkdown: (html, baseUrl) => __newsnextProcessing.htmlToMarkdown(html, baseUrl),
  async commandResponse(command, args, signal) {
    const { stdout, exitCode } = await callHost("source.exec", { command, args, binary: true }, { signal })
    if (exitCode !== 0) throw new Error(`${command} exited with code ${exitCode}`)
    return new Response(Buffer.from(stdout, "base64"))
  },
  parseRss: data => __newsnextProcessing.parseRss(data),
}

interface SourceInput {
  sourceId: string
  source: unknown
  widgetOutput?: SourceRuntime["widgetOutput"]
}

export function validateRssConfig(input: { network?: FeedNetworkRule[] }) {
  const issue = firstJsonSchemaIssue(rssConfigDefinition, input)
  if (issue) throw new TypeError(`${issue.instancePath}: ${issue.message}`)
  const network = input.network ?? []
  validateRequestRoutes("network", network)
  return network
}

export function inspect(input: SourceInput & { feedKey: string }) {
  return inspectSourceFeed(input.sourceId, input.source, input.feedKey)
}

export function catalog(input: SourceInput) {
  const source = resolveSourceManifest(input.sourceId, input.source, { ...runtime, widgetOutput: input.widgetOutput })
  return Object.entries(source.feeds).map(([key, feed]) => toFeedDescriptor(`${input.sourceId}:${key}`, feed))
}

export async function validate(input: SourceInput) {
  const candidates: FeedRequestCandidate[] = []
  const { feeds } = resolveSourceManifest(input.sourceId, input.source, runtime, { inspectRequest: candidate => candidates.push(candidate) })
  const fetch = createFetch()
  const requests = []
  for (const { feedId, url, fetchOptions, network, hasSecrets } of candidates) {
    let target: Pick<Request, "url" | "method"> | undefined
    // Use the runtime fetch implementation to normalize Ky options without sending HTTP.
    await fetch(url, {
      ...fetchOptions,
      fetch: async (input, init) => {
        const { url, method } = new Request(input, init)
        target = { url, method }
        return new Response(null, { status: 204 })
      },
    })
    if (!target) throw new Error(`Could not inspect ${feedId}.loader.url`)
    requests.push({ feedId, ...target, network, hasSecrets })
  }
  return { feedCount: Object.keys(feeds).length, requests }
}

interface LoadInput extends SourceInput {
  feedKey: string
  modules?: Record<string, string>
  params?: Record<string, unknown>
  secrets?: Record<string, string>
}
export async function loadWidget(input: LoadInput & { context: Record<string, unknown> }) {
  const { client } = await import("@newsnext/sdk")
  if (!input.context.liveWidgetId) return (await runLoader(input, { ...input.context, client })).result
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
  const { result } = await runLoader(input, { ...identity, client, params: input.params, storage }, { payload })
  return { result: result ?? null, values }
}

export function load(input: LoadInput) {
  return runLoader(input)
}

async function runLoader(input: LoadInput, context?: Record<string, unknown>, action?: { payload: unknown }) {
  const source = resolveSourceManifest(input.sourceId, input.source, { ...runtime, widgetOutput: input.widgetOutput }, {
    feedKey: input.feedKey,
    importModule: async (module) => {
      const path = input.modules?.[module]
      if (!path) throw new Error(`Unresolved Source module '${module}'`)
      return import(path)
    },
  })
  const feed = source.feeds[input.feedKey]
  if (!feed) throw new Error("Feed not found")
  const params = input.params ?? {}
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
  let result: Awaited<ReturnType<typeof feed.loader>>
  try {
    result = await feed.loader(action ? action.payload as Record<string, unknown> : params, {
      ...context,
      fetch,
      exec: (command, args = []) => callHost("source.exec", { command, args }, { signal }),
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
  const fetchedAt = Date.now()
  return { params, result, fetchedAt, loadedAt: fetchedAt, fetchProtected: false }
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
