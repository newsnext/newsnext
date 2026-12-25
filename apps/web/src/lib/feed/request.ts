import type { FeedLoadResponse } from "@newsnext/sdk/models"
import type { DraftFeedQueryTarget } from "./query-target"
import { createId } from "@newsnext/application/id"
import { actions } from "../actions"

export type { FeedLoadResponse, FeedLoadResult } from "@newsnext/sdk/models"
export async function loadFeed({ feedId, browserConnectionId, params }: DraftFeedQueryTarget, signal: AbortSignal): Promise<FeedLoadResponse> {
  signal.throwIfAborted()
  const requestId = createId()
  const cancelRequest = () => {
    void actions.feed.cancel({ requestId }).catch(() => undefined)
  }
  signal.addEventListener("abort", cancelRequest, { once: true })
  try {
    const result = await actions.feed.load({ requestId, feedId, browserConnectionId, params })
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener("abort", cancelRequest)
  }
}
