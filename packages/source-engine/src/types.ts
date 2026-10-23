import type { FeedDescriptor, FeedParamSchemaMap, FeedTemplateVars } from "@newsnext/sdk/models"
import type { FeedLoader, LoaderFetchContext } from "@newsnext/sdk/source"

export interface RuntimeFeed<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> extends Omit<FeedDescriptor<TParams>, "id"> {
  loader: FeedLoader<TParams>
}
export interface SourceDefinition {
  feeds: Record<string, RuntimeFeed<any>>
}

export interface LoaderContext extends Partial<LoaderFetchContext> {
  vars?: FeedTemplateVars
  params?: Record<string, unknown>
}
