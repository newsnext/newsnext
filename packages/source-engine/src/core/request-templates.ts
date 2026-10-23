import type { Options } from "ky"
import type { CompiledFeedTemplateValue } from "./template"
import { resolveFeedQuery, resolveFeedUrl } from "./base-url"
import { compileFeedTemplate, compileFeedTemplateValue, TemplateRenderError } from "./template"
import { compileFeedJsonTemplate } from "./template-json"
import { compileTemplateTree } from "./template-tree"

/** Headers/body text stay strings. Only fetchOptions.json preserves whole-expression types. */
export function compileFeedFetchOptions(value: Options | undefined, location: string): CompiledFeedTemplateValue<Options | undefined> {
  if (value?.json === undefined) return compileRequestOptions(value, location)
  const { json, ...textOptions } = value
  const text = compileRequestOptions(textOptions, location)
  const data = compileFeedJsonTemplate(json, { location: `${location}.json`, slot: "request" })
  return {
    render: context => ({ ...text.render(context), json: data.render(context) }),
  }
}

function compileRequestOptions<T>(value: T, location: string): CompiledFeedTemplateValue<T> {
  const tree = compileTemplateTree(value, { location, slot: "request" as const }, compileFeedTemplate)
  return tree as CompiledFeedTemplateValue<T>
}

interface FeedRequestConfig {
  url: string
  query?: Record<string, string | number | boolean | null>
  fetchOptions?: Options
}

export interface CompiledFeedRequest {
  /** Capability inference needs only the URL, without optional query/body values. */
  readonly renderUrl: (context: object, baseUrl: string | undefined) => string
  readonly renderRequestUrl: (context: object, baseUrl: string | undefined) => string
  readonly renderFetchOptions: (context: object) => Options | undefined
}

/** Compile once when resolving a Feed; execution only supplies its parameter scope. */
export function compileFeedRequest(config: FeedRequestConfig, location: string): CompiledFeedRequest {
  validateFeedQuery(config.query, `${location}.query`)
  const url = compileFeedTemplate(config.url, { location: `${location}.url`, slot: "request" })
  const query = compileFeedTemplateValue(config.query, { location: `${location}.query`, slot: "request" })
  const fetchOptions = compileFeedFetchOptions(config.fetchOptions, `${location}.fetchOptions`)
  const renderUrl = (context: object, baseUrl: string | undefined): string => {
    const value = url.render(context)
    if (value.trim() === "") throw new TemplateRenderError(`${location}.url`, "request", new Error("Request URL is missing"))
    return resolveFeedUrl(value, baseUrl)
  }
  return {
    renderUrl,
    renderRequestUrl: (context, baseUrl) => resolveFeedQuery(renderUrl(context, baseUrl), query.render(context)),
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
