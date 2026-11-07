import type { FeedDescriptor, FeedLoaderOutput, FeedParamSchemaMap, FeedTemplateVars, InferFeedParams } from "@newsnext/sdk/models"
import type { FeedLoaderContext, LoaderFetchContext } from "@newsnext/sdk/source"

export interface CollectedFeed {
  result: unknown
  baseUrl?: string
}
export type FeedCollector<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> = (params: InferFeedParams<TParams>, context: FeedLoaderContext) => Promise<CollectedFeed>

export interface RuntimeFeed<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> extends Omit<FeedDescriptor<TParams>, "id"> {
  loader: FeedCollector<TParams>
}
export interface SourceDefinition {
  feeds: Record<string, RuntimeFeed<any>>
}

export interface LoaderContext extends Partial<LoaderFetchContext> {
  vars?: FeedTemplateVars
  params?: Record<string, unknown>
}

export interface SourceRuntime {
  decodeText: (data: Uint8Array, encoding: string) => string
  fetchRss: (url: string, context: LoaderContext) => Promise<{ result: FeedLoaderOutput | undefined, baseUrl: string }>
}
