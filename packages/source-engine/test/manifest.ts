import type { FeedDescriptor } from "@newsnext/sdk/models"
import type { SourceManifest, StructuredInput } from "@newsnext/sdk/source"
import type { FeedCollector, SourceRuntime } from "./types"
import { Buffer } from "node:buffer"
import { callNative } from "../../../scripts/test-feed-host"
import { readLoaderBytes } from "../src/loaders/response"
import { validateRadarRules } from "../src/radar/validation"
import { resolveSourceUrl } from "../src/source-url"
import { expandFeedConfig } from "../src/source/snippets"
import { compileFeedTemplateValue } from "../src/templates"
import { compileFeedRequest } from "../src/templates/request"

interface FixturePlan {
  descriptor: FeedDescriptor
  module: string
  exportName: string
  custom: boolean
}

// Go owns catalog compilation and parsing. Bun supplies in-memory module exports
// and HTTP/command responses without giving fixtures access to real processes.
export function resolveSourceManifest(sourceId: string, value: unknown, runtime: SourceRuntime, { importModule, inlineCallbacks }: {
  inlineCallbacks?: boolean
  importModule?: (module: string) => Promise<Record<string, unknown>>
} = {}) {
  const callbacks: Record<string, unknown> = {}
  const loaders = new WeakSet<object>()
  const definition = JSON.stringify(value, function (key, value) {
    if (inlineCallbacks && key === "loader" && value && typeof value === "object") loaders.add(value)
    if (typeof value !== "function") return value
    if (!loaders.has(this) || (key !== "load" && key !== "request")) throw new TypeError(`Non-serializable Feed value at ${key}`)
    const name = `callback${Object.keys(callbacks).length}`
    callbacks[name] = value
    return `./test-loaders.js#${name}`
  })
  const plans: Record<string, FixturePlan> = callNative("compileSource", sourceId, definition)
  const manifest: SourceManifest = JSON.parse(definition)
  const feeds = Object.fromEntries(manifest.feeds.map(({ id, ...feed }) => {
    const { descriptor, module, exportName, custom } = plans[`${sourceId}:${id}`]!
    const { params, source: { baseUrl } } = descriptor
    validateRadarRules(descriptor.radar, `${descriptor.id}.radar`, params)
    const loader: FeedCollector = async (values, execution) => {
      let response: Response
      let url = ""
      if (module) {
        const callback = (importModule ? await importModule(module) : callbacks)[exportName]
        if (typeof callback !== "function") throw new TypeError(`Source module must export function '${exportName}'`)
        const output = await callback(values, { ...execution, resolveUrl: (address: string) => resolveSourceUrl(address, baseUrl) })
        if (custom) return output
        response = output
      } else {
        const input = expandFeedConfig(feed, manifest.snippets ?? {}).loader as Exclude<StructuredInput, { request: unknown }>
        const scope = { feed: { params: values } }
        if (input.exec) {
          const [command, ...args] = input.exec
          const argv = compileFeedTemplateValue(args, { location: "loader.exec", slot: "request", params })
          response = await runtime.commandResponse(command, argv.render(scope), execution.signal)
        } else {
          const request = compileFeedRequest(input, "loader", params, baseUrl)
          url = request.renderRequestUrl(scope)
          response = await execution.fetch(url, request.renderFetchOptions(scope))
        }
      }
      const bytes = Buffer.from(await readLoaderBytes(response)).toString("base64")
      return callNative("parseLoader", sourceId, definition, descriptor.id, bytes, url, values)
    }
    return [id, { ...descriptor, loader }]
  }))
  return { feeds }
}
