import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { Options } from "ky"
import type { CompiledFeedTemplateValue } from "./index"
import { resolveSourceUrl } from "../source-url"
import { compileFeedTemplate, compileFeedTemplateValue, TemplateRenderError } from "./index"
import { compileFeedJsonTemplate } from "./json"
import { resolveFeedQuery } from "./query"
import { compileTemplateTree, isTemplate } from "./tree"

/** Headers/body text stay strings. Only fetchOptions.json preserves whole-expression types. */
export function compileFeedFetchOptions(value: Options | undefined, location: string, params?: FeedParamSchemaMap): CompiledFeedTemplateValue<Options | undefined> {
  if (value?.json === undefined) return compileRequestOptions(value, location, params)
  const { json, ...textOptions } = value
  const text = compileRequestOptions(textOptions, location, params)
  const data = compileFeedJsonTemplate(json, { location: `${location}.json`, slot: "request", params })
  return {
    render: context => ({ ...text.render(context), json: data.render(context) }),
  }
}

function compileRequestOptions<T>(value: T, location: string, params?: FeedParamSchemaMap): CompiledFeedTemplateValue<T> {
  const tree = compileTemplateTree(value, { location, slot: "request" as const, params }, compileFeedTemplate)
  return tree as CompiledFeedTemplateValue<T>
}

interface FeedRequestConfig {
  url: string
  query?: Record<string, string | number | boolean | null>
  fetchOptions?: Options
}

export interface CompiledFeedRequest {
  /** Static routing needs only the URL, without optional query/body values. */
  readonly renderUrl: (context: object) => string
  readonly renderRequestUrl: (context: object) => string
  readonly renderFetchOptions: (context: object) => Options | undefined
}

export interface StaticFeedRequest {
  url: string
  fetchOptions: Pick<Options, "method" | "baseUrl" | "prefix">
}

export function staticFeedRequest(config: FeedRequestConfig & { request?: unknown }, request: CompiledFeedRequest): StaticFeedRequest | undefined {
  if (config.request !== undefined || isTemplate(config.url)) return undefined
  const { method, baseUrl, prefix } = config.fetchOptions ?? {}
  if ([method, baseUrl, prefix].some(value => value !== undefined && (typeof value !== "string" || isTemplate(value)))) return undefined
  const dynamicQuery = Object.values(config.query ?? {}).some(value => typeof value === "string" && isTemplate(value))
  // A query can keep trailing URL whitespace from being stripped by the URL parser.
  if (dynamicQuery && /\s(?:[?#]|$)/.test(config.url)) return undefined
  const url = dynamicQuery ? request.renderUrl({}) : request.renderRequestUrl({})
  return { url, fetchOptions: { method, baseUrl, prefix } }
}

/** Compile once when resolving a Feed; execution only supplies its parameter scope. */
export function compileFeedRequest(config: FeedRequestConfig, location: string, params?: FeedParamSchemaMap, baseUrl?: string): CompiledFeedRequest {
  validateFeedQuery(config.query, `${location}.query`)
  const url = compileFeedTemplate(config.url, { location: `${location}.url`, slot: "request", params })
  const query = compileFeedTemplateValue(config.query, { location: `${location}.query`, slot: "request", params })
  const fetchOptions = compileFeedFetchOptions(config.fetchOptions, `${location}.fetchOptions`, params)
  const renderRawUrl = (context: object): string => {
    const value = url.render(context)
    if (value.trim() === "") throw new TemplateRenderError(`${location}.url`, "request", new Error("Request URL is missing"))
    return value
  }
  const completeUrl = (value: string): string => {
    try {
      return new URL(resolveSourceUrl(value, baseUrl)).href
    } catch (error) {
      throw new TemplateRenderError(`${location}.url`, "request", error)
    }
  }
  return {
    renderUrl: context => completeUrl(renderRawUrl(context)),
    renderRequestUrl: context => completeUrl(resolveFeedQuery(renderRawUrl(context), query.render(context))),
    renderFetchOptions: context => fetchOptions.render(context),
  }
}

function validateFeedQuery(value: unknown, location: string): void {
  if (value === undefined) return
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some(item =>
    item !== null && typeof item !== "string" && typeof item !== "boolean"
    && !(typeof item === "number" && Number.isFinite(item)),
  )) {
    throw new TypeError(`${location} must contain string, finite number, boolean, or null values`)
  }
}
