import type { FeedCapabilities, FeedLoaderOutput, FeedParamSchemaMap, FeedTemplateVars, FeedTemplateVarValue, InferFeedParams, SourceIdentity } from "@newsnext/sdk/models"
import type { FeedConfig, FeedLoader, FeedLoaderDefinition, LoaderRequestOptions } from "@newsnext/sdk/source"
import type { LoaderContext, RuntimeFeed } from "@newsnext/source-engine/types"

import type { CompiledFeedRequest } from "./request-templates"
import { createDefu } from "defu"

import {
  parseFeedBaseUrl,
  resolveFeedLoaderResultUrls,
  resolveFeedMetadataUrls,
} from "./base-url"
import { assertNetworkCapability, validateFeedRequestRules } from "./capabilities"
import {
  validateFeedLoaderOutput,
} from "./loader-result"
import {
  compileHtmlLoaderTemplates,
  loadHtml,
} from "./loaders/html"
import {
  compileJsonLoaderTemplates,
  loadJson,
  validateJsonExpression,
} from "./loaders/json"
import { loadRss } from "./loaders/rss"
import { validateSortByTimestamp } from "./loaders/shared"
import { parseFeedParamValue, validateFeedParamDefinitions } from "./params"
import { validateRadarRules } from "./radar"
import { compileFeedRequest } from "./request-templates"
import {
  createFeedTemplateScope,
  isTemplate,
} from "./template"

interface CompiledFeedTemplates {
  request: CompiledFeedRequest | undefined
}

function compileFeedTemplates(
  feedId: string,
  config: FeedConfig,
): CompiledFeedTemplates {
  validateStaticMetadata(config.metadata, `${feedId}.metadata`)

  const { loader } = config
  const request = loader.type === "custom"
    ? undefined
    : compileFeedRequest(loader, `${feedId}.loader`)

  if (loader.type === "json") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${feedId}.loader.sortByTimestamp`,
    )
    if (typeof loader.items === "string") {
      validateJsonExpressionAt(loader.items, `${feedId}.loader.items`)
    }
    validateJsonFieldExpressions(loader.fields, `${feedId}.loader.fields`)
    validateJsonFieldExpressions(loader.metadata, `${feedId}.loader.metadata`)
    compileJsonLoaderTemplates(loader, `${feedId}.loader`)
  } else if (loader.type === "html") {
    validateSortByTimestamp(
      loader.sortByTimestamp,
      `${feedId}.loader.sortByTimestamp`,
    )
    compileHtmlLoaderTemplates(loader, `${feedId}.loader`)
  }

  validateRadarRules(config.radar, `${feedId}.radar`)
  return { request }
}

function validateStaticMetadata(
  metadata: FeedConfig["metadata"],
  location: string,
): void {
  function visit(value: unknown, path: string): void {
    if (typeof value === "string" && isTemplate(value)) throw new TypeError(`Feed templates are not allowed at ${path}; use Radar or loader metadata for dynamic values`)
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) visit(child, `${path}.${key}`)
    }
  }
  visit(metadata, location)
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
  const baseUrl = baseUrlInput === undefined
    ? undefined
    : parseFeedBaseUrl(baseUrlInput, `${feedId}.baseUrl`)
  const resolvedMetadata = resolveFeedMetadataUrls(metadata, baseUrl)
  const capabilities = resolveFeedCapabilities(
    templates.request,
    params,
    vars,
    baseUrl,
    capabilityOverrides,
  )
  validateFeedRequestRules(feedId, requestRules, capabilities.network)
  const version = resolveFeedVersion(versionInput, `${feedId}.version`)
  let resolvedLoader: FeedLoaderDefinition<TParams>
  if (loader.type === "custom") {
    resolvedLoader = loader.load
  } else {
    const requestTemplates = templates.request
    if (!requestTemplates) throw new Error(`Missing compiled request for ${feedId}`)
    const customRequest = "request" in loader ? loader.request : undefined
    const withRequest = (
      load: (options: { url: string } & LoaderRequestOptions, context: LoaderContext) => Promise<FeedLoaderOutput>,
    ): FeedLoaderDefinition<TParams> => async (loaderParams, context) => {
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
        resolvedLoader = withRequest((requestOptions, context) => loadJson({ ...options, ...requestOptions }, context))
        break
      }
      case "html": {
        const { type: _type, url: _url, query: _query, fetchOptions: _fetchOptions, request: _request, ...options } = loader
        resolvedLoader = withRequest((requestOptions, context) => loadHtml({ ...options, ...requestOptions }, context))
        break
      }
      case "rss": {
        resolvedLoader = withRequest(({ url }, context) => loadRss({ url }, context))
        break
      }
      default:
        throw new Error(`Unsupported Feed loader: ${(loader as { type?: unknown }).type}`)
    }
  }

  return {
    version,
    metadata: resolvedMetadata,
    baseUrl,
    vars,
    params,
    radar,
    requestRules,
    secrets,
    capabilities,
    loader: withValidatedLoaderResult(resolvedLoader, baseUrl),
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

function withValidatedLoaderResult<TParams extends FeedParamSchemaMap>(
  loader: FeedLoaderDefinition<TParams>,
  baseUrl: string | undefined,
): FeedLoader<TParams> {
  return async (params, context) => {
    const result = validateFeedLoaderOutput(await loader(params, context), baseUrl)
    const resolvedResult = baseUrl === undefined
      ? result
      : resolveFeedLoaderResultUrls(result, baseUrl)
    return resolvedResult
  }
}

export const assignFeedDefaults = createDefu((object, key, value) => {
  if (Array.isArray(value) && Array.isArray(object[key])) {
    object[key] = value
    return true
  }
})

export function mergeFeedVars(
  sourceVars: FeedTemplateVars | undefined,
  feedVars: FeedTemplateVars | undefined,
): FeedTemplateVars | undefined {
  return mergeFeedVarValues(sourceVars, feedVars) as
    | FeedTemplateVars
    | undefined
}

function mergeFeedVarValues(
  defaultValue: FeedTemplateVarValue | undefined,
  feedValue: FeedTemplateVarValue | undefined,
): FeedTemplateVarValue | undefined {
  if (feedValue === undefined) {
    return defaultValue
  }
  if (!isRecord(defaultValue) || !isRecord(feedValue)) {
    return feedValue
  }

  const keys = new Set([...Object.keys(defaultValue), ...Object.keys(feedValue)])
  const merged: Record<string, FeedTemplateVarValue> = {}
  for (const key of keys) {
    const value = mergeFeedVarValues(
      defaultValue[key] as FeedTemplateVarValue | undefined,
      feedValue[key] as FeedTemplateVarValue | undefined,
    )
    if (value !== undefined) {
      merged[key] = value
    }
  }
  return merged
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function resolveRuntimeFeed(
  feedId: string,
  config: FeedConfig,
  source: SourceIdentity,
): RuntimeFeed {
  const templates = compileFeedTemplates(feedId, config)
  const feed = resolveFeed(feedId, config, templates)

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
