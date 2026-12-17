import type { FeedMetadata, FeedParamSchemaMap, HtmlField, SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, JsonField, LoaderRequestOptions } from "@newsnext/sdk/source"
import type { FeedCollector, LoaderContext, RuntimeFeed, SourceRuntime } from "@newsnext/source-engine/types"

import type { CompiledFeedRequest, StaticFeedRequest } from "../templates/request"

import { prepareFeedLoaderHtml } from "../loaders/content"
import {
  compileHtmlLoaderTemplates,
  compileHtmlProjection,
  loadHtml,
} from "../loaders/html"
import {
  compileJsonLoader,
  compileJsonProjection,
  loadJson,
} from "../loaders/json"
import { loadRss } from "../loaders/rss"
import { validateSortByTimestamp } from "../loaders/shared"
import { resolveFeedParamLabels, validateFeedParamDefinitions } from "../params/index"
import { validateRadarRules } from "../radar/validation"
import { resolveSourceField, resolveSourceUrl } from "../source-url"
import { compileFeedRequest, staticFeedRequest } from "../templates/request"
import { normalizeInformation } from "../information"
import { compileFeedMetadata } from "./metadata"
import { validateFeedNetwork } from "./network"

function compileFeedTemplates(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
  runtime: SourceRuntime,
): CompiledFeedRequest | undefined {
  compileFeedMetadata(config, `${feedId}.metadata`)

  const { loader } = config
  const request = loader.type === "custom"
    ? undefined
    : compileFeedRequest(loader, `${feedId}.loader`, config.params ?? {}, source.baseUrl)

  if (runtime.widgetOutput !== "fields") compileLoaderExtraction(loader, `${feedId}.loader`, config.params ?? {})

  return request
}

function compileLoaderExtraction(loader: FeedConfig["loader"], location: string, params: FeedParamSchemaMap): void {
  if (loader.type === "json") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${location}.sortByTimestamp`,
    )
    compileJsonLoader(loader, location, params)
  } else if (loader.type === "html") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${location}.sortByTimestamp`,
    )
    compileHtmlLoaderTemplates(loader, location, params)
  }
}

type ResolvedFeed<TParams extends FeedParamSchemaMap> = Omit<
  RuntimeFeed<TParams>,
  "source"
>

function resolveFeed<const TParams extends FeedParamSchemaMap = Record<string, never>>(
  feedId: string,
  config: FeedConfig<TParams>,
  request: CompiledFeedRequest | undefined,
  runtime: SourceRuntime,
  source: SourceIdentity,
): ResolvedFeed<TParams> {
  const {
    version: versionInput,
    params,
    radar,
    secrets,
    loader,
    network,
    imageProxy,
    metadata = {},
  } = config
  validateFeedNetwork(feedId, config)
  validateFeedParamDefinitions(params, `${feedId}.params`)
  validateRadarRules(radar, `${feedId}.radar`, params)
  const version = resolveFeedVersion(versionInput, `${feedId}.version`)
  const resolveUrl = (url: string) => resolveSourceUrl(url, source.baseUrl)
  let resolvedLoader: FeedCollector<TParams>
  if (loader.type === "custom") {
    resolvedLoader = async (params, execution) => {
      const result = await loader.load(params, { ...execution, resolveUrl })
      return runtime.widgetOutput === "custom" ? result : prepareFeedLoaderHtml(result, runtime.htmlToMarkdown)
    }
  } else {
    if (!request) throw new Error(`Missing compiled request for ${feedId}`)
    const resolveField = (value: unknown, path: readonly string[]) => resolveSourceField(value, path, source.baseUrl)
    const customRequest = "request" in loader ? loader.request : undefined
    const withRequest = (
      load: (options: { url: string } & LoaderRequestOptions, context: LoaderContext) => Promise<unknown>,
    ): FeedCollector<TParams> => async (loaderParams, context) => {
      const scope = { feed: { params: loaderParams } }
      const url = request.renderRequestUrl(scope)
      const requestOptions = customRequest
        ? { url, request: customRequest }
        : { url, fetchOptions: request.renderFetchOptions(scope) }
      const result = await load(requestOptions, {
        fetch: context.fetch,
        params: loaderParams,
        paramLabels: resolveFeedParamLabels(params, loaderParams),
        signal: context.signal,
        resolveField,
      })
      if (runtime.widgetOutput === "fields") return result
      return prepareFeedLoaderHtml(result, html => runtime.htmlToMarkdown(html, source.baseUrl))
    }
    switch (loader.type) {
      case "json": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        if (runtime.widgetOutput === "fields") {
          const project = compileJsonProjection(options.fields as unknown as Record<string, JsonField>, options.items, params ?? {})
          resolvedLoader = withRequest((requestOptions, context) => project({ ...options, ...requestOptions }, context, runtime))
          break
        }
        resolvedLoader = withRequest((requestOptions, context) => loadJson({ ...options, ...requestOptions }, context, runtime.extractHtml))
        break
      }
      case "html": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        if (runtime.widgetOutput === "fields") {
          const project = compileHtmlProjection(options.fields as unknown as Record<string, HtmlField>, options.items, params ?? {})
          resolvedLoader = withRequest((requestOptions, context) => project({ ...options, ...requestOptions }, context, runtime))
          break
        }
        resolvedLoader = withRequest((requestOptions, context) => loadHtml({ ...options, ...requestOptions }, context, runtime))
        break
      }
      case "rss": {
        resolvedLoader = withRequest(({ url }, context) => loadRss(url, context, runtime))
        break
      }
      default:
        throw new Error(`Unsupported Feed loader: ${(loader as { type?: unknown }).type}`)
    }
  }

  const name = config.name?.trim()
  return {
    name,
    version,
    network,
    ...(imageProxy === undefined ? {} : { imageProxy }),
    metadata: normalizeInformation(name && !metadata.title ? { ...metadata, title: name } : metadata) as FeedMetadata,
    params,
    radar,
    secrets,
    loader: resolvedLoader,
  }
}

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
  const request = compileFeedTemplates(feedId, config, source, runtime)
  const feed = { ...resolveFeed(feedId, config, request, runtime, source), source }
  if (inspectRequest && request && config.loader.type !== "custom") {
    const target = staticFeedRequest(config.loader, request)
    if (target) inspectRequest({ ...target, feedId, network: feed.network, hasSecrets: Boolean(feed.secrets?.length) })
  }
  return feed
}
