import type { FeedParamSchemaMap, HtmlField } from "@newsnext/sdk/models"
import type { JsonField, LoaderFormat } from "@newsnext/sdk/source"
import type { LoaderContext, LoaderProcessing } from "../types"
import { parseEmbeddedJson } from "./embedded-json"
import { compileHtmlLoaderTemplates, compileHtmlProjection, extractHtml } from "./html"
import { compileJsonLoader, compileJsonProjection, extractJson } from "./json"
import { extractRss, readRssBytes } from "./rss"

type Parser = (response: Response, context: LoaderContext) => Promise<unknown>

export function compileLoaderFormat(
  format: LoaderFormat,
  location: string,
  params: FeedParamSchemaMap,
  runtime: LoaderProcessing,
  projectFields: boolean,
): Parser {
  switch (format.type) {
    case "json": {
      const project = projectFields
        ? compileJsonProjection(format.fields as unknown as Record<string, JsonField>, format.items, params)
        : undefined
      if (!project) compileJsonLoader(format, location, params)
      return async (response, context) => {
        const json = format.embeddedJson
          ? parseEmbeddedJson(await response.text(), format.embeddedJson, runtime.extractHtml)
          : await response.json()
        return project ? project(json, context) : extractJson(json, format, context)
      }
    }
    case "html": {
      const project = projectFields
        ? compileHtmlProjection(format.fields as unknown as Record<string, HtmlField>, format.items, params)
        : undefined
      if (!project) compileHtmlLoaderTemplates(format, location, params)
      return async (response, context) => {
        const html = format.decoding && format.decoding.toLowerCase() !== "utf-8"
          ? runtime.decodeText(new Uint8Array(await response.arrayBuffer()), format.decoding)
          : await response.text()
        return project ? project(html, context, runtime) : extractHtml(html, format, context, runtime)
      }
    }
    case "rss":
      return async (response, context) => extractRss(runtime.parseRss(await readRssBytes(response)), context)
  }
}
