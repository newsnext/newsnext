import type { FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { HttpInput } from "@newsnext/sdk/source"
import type { CompiledFeedTemplateValue } from "./index"
import { resolveSourceUrl } from "../source-url"
import { compileFeedTemplate, compileFeedTemplateValue, TemplateRenderError } from "./index"
import { compileFeedJsonTemplate } from "./json"
import { resolveFeedQuery } from "./query"
import { compileTemplateTree } from "./tree"

type Options = NonNullable<HttpInput["fetchOptions"]>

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

/** Compile once when resolving a Feed; execution only supplies its parameter scope. */
export function compileFeedRequest(config: HttpInput, location: string, params?: FeedParamSchemaMap, baseUrl?: string) {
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
    renderRequestUrl: (context: object) => completeUrl(resolveFeedQuery(renderRawUrl(context), query.render(context))),
    renderFetchOptions: (context: object) => fetchOptions.render(context),
  }
}
