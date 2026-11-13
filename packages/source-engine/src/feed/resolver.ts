import type { FeedCapabilities, FeedMetadata, FeedParamSchemaMap, FeedTemplateVars, InferFeedParams, SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, LoaderRequestOptions, SourceManifestFeedConfig } from "@newsnext/sdk/source"
import type { CollectedFeed, FeedCollector, LoaderContext, RuntimeFeed, SourceRuntime } from "@newsnext/source-engine/types"

import type { CompiledFeedRequest } from "../templates/request"

import { withFeedLoaderRuntime } from "@newsnext/sdk/internal/source-loaders"
import { collectFeedOutput } from "../loaders/content"
import {
  compileHtmlLoaderTemplates,
  loadHtml,
} from "../loaders/html"
import {
  compileJsonLoaderTemplates,
  loadJson,
  validateJsonExpression,
} from "../loaders/json"
import { validateSortByTimestamp } from "../loaders/shared"
import { parseFeedParamValue, validateFeedParamDefinitions } from "../params/index"
import { validateRadarRules } from "../radar/validation"
import { createFeedTemplateScope } from "../templates/index"
import { compileFeedRequest } from "../templates/request"
import {
  parseFeedBaseUrl,
  resolveFeedUrl,
} from "./base-url"
import { assertNetworkCapability, validateFeedRequestRules } from "./capabilities"
import { normalizeInformation } from "./information"
import { compileFeedMetadata } from "./metadata"

interface CompiledFeedTemplates {
  request: CompiledFeedRequest | undefined
}

function compileFeedTemplates(
  feedId: string,
  config: FeedConfig,
): CompiledFeedTemplates {
  compileFeedMetadata(config, `${feedId}.metadata`)

  const { loader } = config
  const request = loader.type === "custom"
    ? undefined
    : compileFeedRequest(loader, `${feedId}.loader`)

  compileLoaderExtraction(loader, `${feedId}.loader`)

  return { request }
}

function compileLoaderExtraction(loader: FeedConfig["loader"], location: string): void {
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
    compileJsonLoaderTemplates(loader, location)
  } else if (loader.type === "html") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${location}.sortByTimestamp`,
    )
    compileHtmlLoaderTemplates(loader, location)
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
  templates: CompiledFeedTemplates,
  runtime: SourceRuntime,
): ResolvedFeed<TParams> {
  const {
    version: versionInput,
    baseUrl: baseUrlInput,
    vars,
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
  const baseUrl = baseUrlInput === undefined
    ? undefined
    : parseFeedBaseUrl(baseUrlInput, `${feedId}.baseUrl`)
  const capabilities = resolveFeedCapabilities(
    templates.request,
    params,
    vars,
    baseUrl,
    capabilityOverrides,
  )
  validateFeedRequestRules(feedId, requestRules, capabilities.network)
  const version = resolveFeedVersion(versionInput, `${feedId}.version`)
  let resolvedLoader: FeedCollector<TParams>
  if (loader.type === "custom") {
    resolvedLoader = async (params, execution) => {
      const context = { ...execution }
      const executionContext = (): LoaderContext => ({ fetch: context.fetch, signal: context.signal, params })
      const requestUrl = (url: string): string => {
        context.signal.throwIfAborted()
        const resolved = resolveFeedUrl(url, baseUrl)
        assertNetworkCapability(feedId, resolved, capabilities.network)
        return resolved
      }
      return collectFeedOutput(await withFeedLoaderRuntime(context, {
        async loadJson(options) {
          const resolved = { ...options, url: requestUrl(options.url) }
          compileLoaderExtraction({ ...resolved, type: "json" }, `${feedId}.loadJson`)
          return loadJson(resolved, executionContext(), runtime.extractHtml)
        },
        async loadHtml(options) {
          const resolved = { ...options, url: requestUrl(options.url) }
          compileLoaderExtraction({ ...resolved, type: "html" }, `${feedId}.loadHtml`)
          return loadHtml(resolved, executionContext(), runtime)
        },
        async loadRss(url) {
          const { result } = await runtime.fetchRss(requestUrl(url), executionContext())
          if (!result?.items.length) throw new Error("Cannot fetch RSS data")
          return result
        },
      }, () => loader.load(params, context)), runtime.htmlToMarkdown, baseUrl)
    }
  } else {
    const requestTemplates = templates.request
    if (!requestTemplates) throw new Error(`Missing compiled request for ${feedId}`)
    const customRequest = "request" in loader ? loader.request : undefined
    const withRequest = (
      load: (options: { url: string } & LoaderRequestOptions, context: LoaderContext) => Promise<CollectedFeed>,
    ): FeedCollector<TParams> => async (loaderParams, context) => {
      const scope = createFeedTemplateScope(vars, { params: loaderParams })
      const url = requestTemplates.renderRequestUrl(scope, baseUrl)
      assertNetworkCapability(feedId, url, capabilities.network)
      const requestOptions = customRequest
        ? { url, request: customRequest }
        : { url, fetchOptions: requestTemplates.renderFetchOptions(scope) }
      return load(requestOptions, {
        fetch: context.fetch,
        vars,
        params: loaderParams,
        signal: context.signal,
      })
    }
    switch (loader.type) {
      case "json": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        resolvedLoader = withRequest(async (requestOptions, context) => collectFeedOutput(await loadJson({ ...options, ...requestOptions }, context, runtime.extractHtml), runtime.htmlToMarkdown, baseUrl))
        break
      }
      case "html": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        resolvedLoader = withRequest(async (requestOptions, context) => collectFeedOutput(await loadHtml({ ...options, ...requestOptions }, context, runtime), runtime.htmlToMarkdown, baseUrl))
        break
      }
      case "rss": {
        resolvedLoader = withRequest(async ({ url }, context) => {
          const { result, baseUrl } = await runtime.fetchRss(url, context)
          if (!result?.items.length) throw new Error("Cannot fetch RSS data")
          return collectFeedOutput(result, runtime.htmlToMarkdown, baseUrl, null)
        })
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
    baseUrl,
    vars,
    params,
    radar,
    requestRules,
    secrets,
    capabilities,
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

/** Objects inherit missing keys; arrays and explicit null replace defaults. */
export function assignFeedDefaults(feed: SourceManifestFeedConfig, defaults: SourceManifestFeedConfig): SourceManifestFeedConfig {
  const merge = (fallback: unknown, value: unknown): unknown => {
    if (value === undefined) return fallback
    const record = (input: unknown): input is Record<string, unknown> => input !== null && typeof input === "object" && !Array.isArray(input)
    if (!record(fallback) || !record(value)) return value
    return Object.fromEntries([...new Set([...Object.keys(fallback), ...Object.keys(value)])].map(key => [key, merge(fallback[key], value[key])]))
  }
  const result = merge(defaults, feed) as SourceManifestFeedConfig
  if (defaults.loader?.type !== undefined && feed.loader?.type !== undefined && defaults.loader.type !== feed.loader.type) result.loader = feed.loader
  return result
}

export function resolveRuntimeFeed(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
  runtime: SourceRuntime,
): RuntimeFeed {
  const templates = compileFeedTemplates(feedId, config)
  const feed = resolveFeed(feedId, config, templates, runtime)

  const secrets = feed.secrets
  const cookieHosts = (secrets ?? [])
    .filter(secret => secret.type === "cookie")
    .map(secret => new URL(secret.origin).hostname)

  return {
    ...feed,
    source,
    secrets,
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
  vars: FeedTemplateVars | undefined,
  baseUrl: string | undefined,
  overrides: Partial<FeedCapabilities> | undefined,
): FeedCapabilities {
  const inferredNetworkHosts: string[] = []

  if (request) {
    const defaultParams = resolveDefaultParams(params)
    const requestUrl = request.renderUrl(createFeedTemplateScope(vars, { params: defaultParams }), baseUrl)

    inferredNetworkHosts.push(new URL(requestUrl).hostname)
  }

  return {
    network: [...new Set([...inferredNetworkHosts, ...(overrides?.network ?? [])])],
    cookies: [...new Set(overrides?.cookies ?? [])],
  }
}
