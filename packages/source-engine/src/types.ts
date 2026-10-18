import type { SourceDescriptor, SourceParamSchemaMap, SourceTemplateVars } from "@newsnext/sdk/models"
import type { LoaderFetchContext, SourceLoader } from "@newsnext/sdk/source"

export interface RuntimeSource<TParams extends SourceParamSchemaMap = SourceParamSchemaMap> extends Omit<SourceDescriptor<TParams>, "id"> {
  loader: SourceLoader<TParams>
}
export interface ProviderDefinition {
  sources: Record<string, RuntimeSource<any>>
}

export interface LoaderContext extends Partial<LoaderFetchContext> {
  vars?: SourceTemplateVars
  params?: Record<string, unknown>
}
