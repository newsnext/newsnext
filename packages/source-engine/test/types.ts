import type { FeedParamSchemaMap, HtmlFieldConfig, InferFeedParams } from "@newsnext/sdk/models"
import type { FeedLoaderContext } from "@newsnext/sdk/source"

export type FeedExecutionContext = Omit<FeedLoaderContext, "resolveUrl">

export type FeedCollector<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (params: InferFeedParams<TParams>, context: FeedExecutionContext) => Promise<unknown>

export interface SourceRuntime {
  commandResponse: (command: string, args: readonly string[], signal: AbortSignal) => Promise<Response>
  extractHtml: (html: string, options: HtmlExtraction) => HtmlExtracted
  htmlToMarkdown: (html: string, baseUrl?: string) => string
}

export type HtmlExtractionField = Omit<HtmlFieldConfig, "transform" | "template"> & {
  rawText?: boolean
}
export interface HtmlExtractionFields {
  fields: Record<string, HtmlExtractionField>
  groups?: Record<string, { items: string, fields: Record<string, HtmlExtractionField> }>
}
export interface HtmlExtraction extends HtmlExtractionFields {
  items?: string
  limit?: number
  metadata?: HtmlExtractionFields
}
export interface HtmlExtractedValues { [key: string]: string | HtmlExtractedValues[] | undefined }
export interface HtmlExtracted { items: HtmlExtractedValues[], metadata?: HtmlExtractedValues }
