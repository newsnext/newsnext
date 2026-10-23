import type { FeedLoadResponse } from "@newsnext/sdk/models"
import { createId } from "@/lib/id"
import { actions } from "../actions"

export type { FeedLoadResponse, FeedLoadResult } from "@newsnext/sdk/models"

export async function loadLiveCard(
  cardId: string,
  signal?: AbortSignal,
): Promise<FeedLoadResponse> {
  signal?.throwIfAborted()
  const response = await actions.liveCard.load({ cardId })
  signal?.throwIfAborted()
  return response
}

export async function readLiveCardSnapshot(
  cardId: string,
  signal?: AbortSignal,
): Promise<FeedLoadResponse | null> {
  signal?.throwIfAborted()
  const response = await actions.liveCard.readSnapshot({ cardId })
  signal?.throwIfAborted()
  return response
}

export async function loadFeed(
  feedId: string,
  queryParams: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<FeedLoadResponse> {
  signal?.throwIfAborted()
  const requestId = createId()
  const cancelRequest = () => {
    void actions.feed.cancel({ requestId }).catch(() => undefined)
  }
  signal?.addEventListener("abort", cancelRequest, { once: true })

  try {
    signal?.throwIfAborted()
    const result = await actions.feed.load({
      requestId,
      feedId,
      params: queryParams,
    })

    signal?.throwIfAborted()
    return result
  } finally {
    signal?.removeEventListener("abort", cancelRequest)
  }
}
