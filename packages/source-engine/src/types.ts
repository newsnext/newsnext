import type { FeedDescriptor, FeedLoaderOutput, FeedParamSchemaMap, HtmlFieldConfig, InferFeedParams } from "@newsnext/sdk/models"
import type { FeedLoaderContext, LoaderFetchContext } from "@newsnext/sdk/source"

export type FeedExecutionContext = Omit<FeedLoaderContext, "resolveUrl">

export type FeedCollector<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (params: InferFeedParams<TParams>, context: FeedExecutionContext) => Promise<unknown>

export interface RuntimeFeed<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> extends Omit<FeedDescriptor<TParams>, "id"> {
  loader: FeedCollector<TParams>
}
export interface SourceDefinition {
  feeds: Record<string, RuntimeFeed<any>>
}

export interface LoaderContext extends LoaderFetchContext {
  paramLabels?: Record<string, string>
  params?: Record<string, unknown>
  resolveField?: (value: unknown, path: readonly string[]) => unknown
}

export interface SourceRuntime {
  /** Custom Widget results have no NewsItem semantics. */
  widgetOutput?: "custom" | "fields"
  decodeText: (data: Uint8Array, encoding: string) => string
  htmlToMarkdown: (html: string, baseUrl?: string) => string
  extractHtml: (html: string, options: HtmlExtraction) => HtmlExtracted
  fetchRss: (url: string, context: LoaderContext) => Promise<FeedLoaderOutput | null>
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
