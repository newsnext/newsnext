import type { FeedMetadata, SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig } from "@newsnext/sdk/source"
import type { FeedCollector, RuntimeFeed, SourceRuntime } from "@newsnext/source-engine/types"
import type { StaticFeedRequest } from "../templates/request"
import { prepareFeedLoaderHtml } from "../loaders/content"
import { compileLoaderFormat } from "../loaders/format"
import { compileLoaderInput } from "../loaders/input"
import { resolveFeedParamLabels, validateFeedParamDefinitions } from "../params/index"
import { validateRadarRules } from "../radar/validation"
import { resolveSourceField, resolveSourceUrl } from "../source-url"
import { normalizeInformation } from "../information"
import { compileFeedMetadata } from "./metadata"
import { validateFeedNetwork } from "./network"

export const DEFAULT_FEED_VERSION = 2
// WHY: version partitions snapshots/datasets; bump only on behavioral or result-shape change, never for copy edits.

export function resolveFeedVersion(value: unknown, location: string): number {
  if (value === undefined) return DEFAULT_FEED_VERSION
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${location} must be a positive safe integer`)
  }
  return value
}

export interface FeedRequestCandidate extends StaticFeedRequest {
  feedId: string
  network: RuntimeFeed["network"]
  hasSecrets: boolean
}

export function resolveRuntimeFeed(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
  runtime: SourceRuntime,
  inspectRequest?: (request: FeedRequestCandidate) => void,
): RuntimeFeed {
  const { loader, params = {}, network, radar, secrets, metadata = {}, imageProxy } = config
  compileFeedMetadata(config, `${feedId}.metadata`)
  validateFeedNetwork(feedId, config)
  validateFeedParamDefinitions(config.params, `${feedId}.params`)
  validateRadarRules(radar, `${feedId}.radar`, config.params)
  const version = resolveFeedVersion(config.version, `${feedId}.version`)
  let collect: FeedCollector
  const resolveUrl = (url: string) => resolveSourceUrl(url, source.baseUrl)
  if (loader.type === "custom") {
    collect = async (values, execution) => {
      const result = await loader.load(values, { ...execution, resolveUrl })
      return runtime.widgetOutput === "custom" ? result : prepareFeedLoaderHtml(result, runtime.htmlToMarkdown)
    }
  } else {
    const location = `${feedId}.loader`
    const input = compileLoaderInput(loader, location, params, source.baseUrl, config.exec, runtime)
    const parse = compileLoaderFormat(loader, location, params, runtime, runtime.widgetOutput === "fields")
    if (inspectRequest) {
      const target = input.inspect?.()
      if (target) inspectRequest({ ...target, feedId, network, hasSecrets: Boolean(secrets?.length) })
    }
    const resolveField = (value: unknown, path: readonly string[]) => resolveSourceField(value, path, source.baseUrl)
    collect = async (values, execution) => {
      const { response, requestUrl } = await input.open(values, { ...execution, resolveUrl })
      const result = await parse(response, {
        requestUrl,
        params: values,
        paramLabels: resolveFeedParamLabels(config.params, values),
        resolveField,
      })
      if (runtime.widgetOutput === "fields") return result
      return prepareFeedLoaderHtml(result, html => runtime.htmlToMarkdown(html, source.baseUrl))
    }
  }
  const name = config.name?.trim()
  return {
    source,
    name,
    version,
    network,
    ...(config.exec === undefined ? {} : { exec: config.exec }),
    ...(imageProxy === undefined ? {} : { imageProxy }),
    metadata: normalizeInformation(name && !metadata.title ? { ...metadata, title: name } : metadata) as FeedMetadata,
    params: config.params,
    radar,
    secrets,
    loader: collect,
  }
}
