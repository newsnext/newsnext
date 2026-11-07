import type { FeedDescriptor, FeedParamSchemaMap } from "@newsnext/sdk/models"
import type { RuntimeFeed } from "./types"
import { FeedParamValueError } from "@newsnext/sdk/models"
import { parseFeedParams } from "./params/index"

class FeedRuntimeError extends Error {
  readonly code = "INVALID_PARAMS"

  constructor(message: string) {
    super(message)
    this.name = "FeedRuntimeError"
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
      throw new FeedRuntimeError(error.message)
    }

    throw error
  }
}

export function toFeedDescriptor(id: string, feed: Omit<RuntimeFeed, "loader"> & { loader: unknown }): FeedDescriptor {
  const { loader: _loader, ...descriptor } = feed
  return {
    ...descriptor,
    id,
  }
}
