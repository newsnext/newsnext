import type { FeedDescriptor, FeedLoaderOutput, FeedParamSchemaMap, HtmlFieldConfig, InferFeedParams } from "@newsnext/sdk/models"
import type { FeedLoaderContext } from "@newsnext/sdk/source"

export type FeedExecutionContext = Omit<FeedLoaderContext, "resolveUrl">

export type FeedCollector<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (params: InferFeedParams<TParams>, context: FeedExecutionContext) => Promise<unknown>

export interface RuntimeFeed<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> extends Omit<FeedDescriptor<TParams>, "id"> {
  loader: FeedCollector<TParams>
}
export interface SourceDefinition {
  feeds: Record<string, RuntimeFeed<any>>
}

export interface LoaderContext {
  requestUrl?: string
  paramLabels?: Record<string, string>
  params?: Record<string, unknown>
  resolveField?: (value: unknown, path: readonly string[]) => unknown
}

export interface LoaderTransport {
  commandResponse: (command: string, args: readonly string[], signal: AbortSignal) => Promise<Response>
}

export interface LoaderProcessing {
  decodeText: (data: Uint8Array, encoding: string) => string
  extractHtml: (html: string, options: HtmlExtraction) => HtmlExtracted
  parseRss: (data: Uint8Array) => FeedLoaderOutput
}

export interface SourceRuntime extends LoaderTransport, LoaderProcessing {
  /** Custom Widget results have no NewsItem semantics. */
  widgetOutput?: "custom" | "fields"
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
