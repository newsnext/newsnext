import type { SourceDescriptor, SourceParamSchemaMap } from "@newsnext/sdk/models"
import type { PreparedSourceRequest } from "@newsnext/source-engine/request"
import type { RuntimeSource } from "@newsnext/source-engine/types"
import { normalizeSourceParams, parseSourceId, SourceRuntimeError, toSourceDescriptor } from "@newsnext/source-engine/request"

export type SourceCatalog = Record<string, RuntimeSource>

/** Read the owning application's current catalog; never cache it across hosts. */
export function createSourceCatalog(read: () => SourceCatalog) {
  async function loadSourceDescriptors(): Promise<SourceDescriptor[]> {
    return Object.entries(read()).map(([id, source]) => toSourceDescriptor(id, source))
  }

  async function resolveSource(sourceId: string): Promise<RuntimeSource<any>> {
    const { provider, source } = parseSourceId(sourceId)
    const sources = read()
    const resolvedSource = sources[sourceId]
    if (!resolvedSource) {
      const hasProvider = Object.keys(sources).some(id => id.startsWith(`${provider}:`))
      throw new SourceRuntimeError(
        hasProvider ? "SOURCE_NOT_FOUND" : "PROVIDER_NOT_FOUND",
        hasProvider
          ? `Source '${source}' not found in provider '${provider}'`
          : `Provider '${provider}' not found`,
      )
    }
    return resolvedSource
  }

  async function loadSourceDescriptor(sourceId: string): Promise<SourceDescriptor> {
    return toSourceDescriptor(sourceId, await resolveSource(sourceId))
  }

  async function prepareSourceRequest<TParams extends SourceParamSchemaMap>(
    sourceId: string,
    queryParams: Record<string, unknown> = {},
  ): Promise<PreparedSourceRequest<TParams>> {
    const source = await resolveSource(sourceId) as RuntimeSource<TParams>
    return { source, params: normalizeSourceParams(source, queryParams) }
  }

  return { loadSourceDescriptors, loadSourceDescriptor, prepareSourceRequest }
}
