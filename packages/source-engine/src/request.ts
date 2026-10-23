import type { FeedDescriptor, FeedParamSchemaMap, InferFeedParams } from "@newsnext/sdk/models"
import type { RuntimeFeed } from "./types"
import { FeedParamValueError } from "@newsnext/sdk/models"
import { parseFeedParams } from "./core/params"
import { parseQualifiedFeedId } from "./source/validation"

export type FeedErrorCode
  = | "FEED_NOT_FOUND"
    | "INVALID_PARAMS"
    | "INVALID_FORMAT"
    | "SOURCE_NOT_FOUND"

export class FeedRuntimeError extends Error {
  readonly code: FeedErrorCode

  constructor(code: FeedErrorCode, message: string) {
    super(message)
    this.name = "FeedRuntimeError"
    this.code = code
  }
}

export interface ParsedFeedId {
  source: string
  feed: string
}

export interface PreparedFeedRequest<TParams extends FeedParamSchemaMap = FeedParamSchemaMap> {
  feed: RuntimeFeed<TParams>
  params: InferFeedParams<TParams>
}

export function parseFeedId(feedId: string): ParsedFeedId {
  try {
    const [source, feed] = parseQualifiedFeedId(feedId)
    return { source, feed }
  } catch {
    throw new FeedRuntimeError("INVALID_FORMAT", "Invalid Feed ID format. Expected 'source:feed'")
  }
}

export function normalizeFeedParams<TParams extends FeedParamSchemaMap>(
  feed: Pick<RuntimeFeed<TParams>, "params">,
  queryParams: Record<string, unknown> = {},
) {
  try {
    return parseFeedParams(feed.params, queryParams)
  } catch (error) {
    if (error instanceof FeedParamValueError) {
      throw new FeedRuntimeError("INVALID_PARAMS", error.message)
    }

    throw error
  }
}

export function toFeedDescriptor(id: string, feed: RuntimeFeed): FeedDescriptor {
  const { loader: _loader, ...descriptor } = feed
  return {
    ...descriptor,
    id,
  }
}
