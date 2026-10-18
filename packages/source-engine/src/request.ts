import type { InferSourceParams, SourceDescriptor, SourceParamSchemaMap } from "@newsnext/sdk/models"
import type { RuntimeSource } from "./types"
import { SourceParamValueError } from "@newsnext/sdk/models"
import { parseSourceParams } from "./core/params"
import { parseRegistrySourceId } from "./provider/validation"

export type SourceErrorCode
  = | "SOURCE_NOT_FOUND"
    | "INVALID_PARAMS"
    | "INVALID_FORMAT"
    | "PROVIDER_NOT_FOUND"

export class SourceRuntimeError extends Error {
  readonly code: SourceErrorCode

  constructor(code: SourceErrorCode, message: string) {
    super(message)
    this.name = "SourceRuntimeError"
    this.code = code
  }
}

export interface ParsedSourceId {
  provider: string
  source: string
}

export interface PreparedSourceRequest<TParams extends SourceParamSchemaMap = SourceParamSchemaMap> {
  source: RuntimeSource<TParams>
  params: InferSourceParams<TParams>
}

export function parseSourceId(sourceId: string): ParsedSourceId {
  try {
    const [provider, source] = parseRegistrySourceId(sourceId)
    return { provider, source }
  } catch {
    throw new SourceRuntimeError("INVALID_FORMAT", "Invalid source ID format. Expected 'provider:source'")
  }
}

export function normalizeSourceParams<TParams extends SourceParamSchemaMap>(
  source: Pick<RuntimeSource<TParams>, "params">,
  queryParams: Record<string, unknown> = {},
) {
  try {
    return parseSourceParams(source.params, queryParams)
  } catch (error) {
    if (error instanceof SourceParamValueError) {
      throw new SourceRuntimeError("INVALID_PARAMS", error.message)
    }

    throw error
  }
}

export function toSourceDescriptor(id: string, source: RuntimeSource): SourceDescriptor {
  const { loader: _loader, ...descriptor } = source
  return {
    ...descriptor,
    id,
  }
}
