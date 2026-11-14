import type { FeedCapabilities, FeedLoaderOutput, FeedMetadata, FeedParamSchemaMap, InferFeedParams, SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, LoaderRequestOptions } from "@newsnext/sdk/source"
import type { FeedCollector, LoaderContext, RuntimeFeed, SourceRuntime } from "@newsnext/source-engine/types"

import type { CompiledFeedRequest } from "../templates/request"

import { withFeedLoaderRuntime } from "@newsnext/sdk/internal/source-loaders"
import { prepareFeedLoaderHtml } from "../loaders/content"
import {
  compileHtmlLoaderTemplates,
  loadHtml,
} from "../loaders/html"
import {
  compileJsonLoaderTemplates,
  loadJson,
  validateJsonExpression,
} from "../loaders/json"
import { loadRss } from "../loaders/rss"
import { validateSortByTimestamp } from "../loaders/shared"
import { parseFeedParamValue, resolveFeedParamLabels, validateFeedParamDefinitions } from "../params/index"
import { validateRadarRules } from "../radar/validation"
import { resolveSourceField, resolveSourceUrl } from "../source/base-url"
import { compileFeedRequest } from "../templates/request"
import { assertNetworkCapability, validateFeedRequestRules } from "./capabilities"
import { normalizeInformation } from "./information"
import { compileFeedMetadata } from "./metadata"

function compileFeedTemplates(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
): CompiledFeedRequest | undefined {
  compileFeedMetadata(config, `${feedId}.metadata`)

  const { loader } = config
  const request = loader.type === "custom"
    ? undefined
    : compileFeedRequest(loader, `${feedId}.loader`, config.params ?? {}, source.baseUrl)

  compileLoaderExtraction(loader, `${feedId}.loader`, config.params ?? {})

  return request
}

function compileLoaderExtraction(loader: FeedConfig["loader"], location: string, params: FeedParamSchemaMap): void {
  if (loader.type === "json") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${location}.sortByTimestamp`,
    )
    if (typeof loader.items === "string") {
      validateJsonExpressionAt(loader.items, `${location}.items`)
    }
    validateJsonFieldExpressions(loader.fields, `${location}.fields`)
    validateJsonFieldExpressions(loader.metadata, `${location}.metadata`)
    compileJsonLoaderTemplates(loader, location, params)
  } else if (loader.type === "html") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${location}.sortByTimestamp`,
    )
    compileHtmlLoaderTemplates(loader, location, params)
  }
}

function validateJsonFieldExpressions(value: unknown, location: string): void {
  if (Array.isArray(value)) {
    value.forEach((part, index) => {
      if (typeof part !== "string") validateJsonFieldExpressions(part, `${location}.${index}`)
    })
    return
  }
  if (typeof value === "string") {
    validateJsonExpressionAt(value, location)
    return
  }
  if (typeof value === "function" || !value || typeof value !== "object") {
    return
  }

  if ("select" in value || "template" in value || "transform" in value) {
    const select = (value as { select?: unknown }).select
    if (typeof select === "string") {
      validateJsonExpressionAt(select, `${location}.select`)
    }
    return
  }

  for (const [key, child] of Object.entries(value)) {
    validateJsonFieldExpressions(child, `${location}.${key}`)
  }
}

function validateJsonExpressionAt(expression: string, location: string): void {
  try {
    validateJsonExpression(expression)
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : ""
    throw new Error(`Invalid JMESPath expression at ${location}${detail}`, { cause: error })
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
    requestRules,
    secrets,
    loader,
    capabilities: capabilityOverrides,
    metadata = {},
  } = config
  validateFeedParamDefinitions(params, `${feedId}.params`)
  validateRadarRules(radar, `${feedId}.radar`, params)
  const capabilities = resolveFeedCapabilities(
    request,
    params,
    capabilityOverrides,
  )
  validateFeedRequestRules(feedId, requestRules, capabilities.network)
  const version = resolveFeedVersion(versionInput, `${feedId}.version`)
  const resolveUrl = (url: string) => resolveSourceUrl(url, source.baseUrl)
  const resolveField = (value: unknown, path: readonly string[]) => resolveSourceField(value, path, source.baseUrl)
  const prepareDeclaredHtml = (value: FeedLoaderOutput): FeedLoaderOutput => prepareFeedLoaderHtml(value, html => runtime.htmlToMarkdown(html, source.baseUrl)) as FeedLoaderOutput
  let resolvedLoader: FeedCollector<TParams>
  if (loader.type === "custom") {
    resolvedLoader = async (params, execution) => {
      const context = { ...execution, resolveUrl }
      const executionContext = (): LoaderContext => ({ fetch: context.fetch, signal: context.signal, params, paramLabels: resolveFeedParamLabels(config.params, params), resolveField })
      const requestUrl = (url: string): string => {
        context.signal.throwIfAborted()
        const resolved = resolveUrl(url)
        assertNetworkCapability(feedId, resolved, capabilities.network)
        return resolved
      }
      return withFeedLoaderRuntime(context, {
        async loadJson(options) {
          const resolved = { ...options, url: requestUrl(options.url) }
          compileLoaderExtraction({ ...resolved, type: "json" }, `${feedId}.loadJson`, config.params ?? {})
          return prepareDeclaredHtml(await loadJson(resolved, executionContext(), runtime.extractHtml))
        },
        async loadHtml(options) {
          const resolved = { ...options, url: requestUrl(options.url) }
          compileLoaderExtraction({ ...resolved, type: "html" }, `${feedId}.loadHtml`, config.params ?? {})
          return prepareDeclaredHtml(await loadHtml(resolved, executionContext(), runtime))
        },
        async loadRss(url) {
          return prepareDeclaredHtml(await loadRss(requestUrl(url), executionContext(), runtime))
        },
      }, () => loader.load(params, context))
    }
  } else {
    if (!request) throw new Error(`Missing compiled request for ${feedId}`)
    const customRequest = "request" in loader ? loader.request : undefined
    const withRequest = (
      load: (options: { url: string } & LoaderRequestOptions, context: LoaderContext) => Promise<FeedLoaderOutput>,
    ): FeedCollector<TParams> => async (loaderParams, context) => {
      const scope = { feed: { params: loaderParams } }
      const url = request.renderRequestUrl(scope)
      assertNetworkCapability(feedId, url, capabilities.network)
      const requestOptions = customRequest
        ? { url, request: customRequest }
        : { url, fetchOptions: request.renderFetchOptions(scope) }
      return prepareDeclaredHtml(await load(requestOptions, {
        fetch: context.fetch,
        params: loaderParams,
        paramLabels: resolveFeedParamLabels(params, loaderParams),
        signal: context.signal,
        resolveField,
      }))
    }
    switch (loader.type) {
      case "json": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        resolvedLoader = withRequest((requestOptions, context) => loadJson({ ...options, ...requestOptions }, context, runtime.extractHtml))
        break
      }
      case "html": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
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

  return {
    version,
    transport: config.transport ?? "browser",
    metadata: normalizeInformation(metadata) as FeedMetadata,
    params,
    radar,
    requestRules,
    secrets,
    capabilities,
    loader: loader.type === "custom"
      ? async (params, context) => prepareFeedLoaderHtml(await resolvedLoader(params, context), runtime.htmlToMarkdown)
      : resolvedLoader,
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

export function resolveRuntimeFeed(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
  runtime: SourceRuntime,
): RuntimeFeed {
  const request = compileFeedTemplates(feedId, config, source)
  const feed = resolveFeed(feedId, config, request, runtime, source)

  const cookieHosts = (feed.secrets ?? [])
    .filter(secret => secret.type === "cookie")
    .map(secret => new URL(secret.origin).hostname)

  return {
    ...feed,
    source,
    capabilities: {
      ...feed.capabilities,
      cookies: [...new Set([...feed.capabilities.cookies, ...cookieHosts])],
    },
  }
}

function resolveDefaultParams<TParams extends FeedParamSchemaMap>(
  params: TParams | undefined,
): InferFeedParams<TParams> {
  return Object.fromEntries(
    Object.entries(params ?? {}).map(([key, param]) => [
      key,
      parseFeedParamValue(param, undefined),
    ]),
  ) as InferFeedParams<TParams>
}

function resolveFeedCapabilities<TParams extends FeedParamSchemaMap>(
  request: CompiledFeedRequest | undefined,
  params: TParams | undefined,
  overrides: Partial<FeedCapabilities> | undefined,
): FeedCapabilities {
  const inferredNetworkHosts: string[] = []

  if (request) {
    const defaultParams = resolveDefaultParams(params)
    const requestUrl = request.renderUrl({ feed: { params: defaultParams } })

    inferredNetworkHosts.push(new URL(requestUrl).hostname)
  }

  return {
    network: [...new Set([...inferredNetworkHosts, ...(overrides?.network ?? [])])],
    cookies: [...new Set(overrides?.cookies ?? [])],
  }
}
