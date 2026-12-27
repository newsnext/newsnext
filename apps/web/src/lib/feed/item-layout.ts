import type { FeedEntry, FeedKind } from "@newsnext/sdk/models"
import { getNewsItemKey } from "@newsnext/sdk/models"

/** Widget rows may come from different cards and Feeds. */
export interface CardEntry extends FeedEntry {
  cardId?: string
  feedId?: string
  metadata?: unknown
}

export interface CardRow extends CardEntry {
  rowKey: string
  primary: boolean
  browserConnectionId?: string
}

/** Keep distinct occurrences mounted, but compare only the first visible one. */
export function getCardRows(items: readonly CardEntry[], scope?: { feedId?: string, browserConnectionId?: string }): CardRow[] {
  const seen = new Map<string, number>()
  return items.map((entry) => {
    const feedId = entry.feedId ?? scope?.feedId
    const key = JSON.stringify([entry.cardId, feedId, getNewsItemKey(entry.value)])
    const occurrence = seen.get(key) ?? 0
    seen.set(key, occurrence + 1)
    return { ...entry, feedId, browserConnectionId: scope?.browserConnectionId, rowKey: `${occurrence}:${key}`, primary: occurrence === 0 }
  })
}

export function getCardRowKey(row: CardRow) {
  return row.rowKey
}

export type NewsItemsPresentation = {
  type: "list"
} | {
  type: "ranking"
} | {
  type: "timeline"
  times: number[]
}
export function getTimelineItemTimes(items: readonly FeedEntry[]): number[] | undefined {
  if (items.length === 0)
    return undefined
  const times: number[] = []
  let previousTimestamp = Number.POSITIVE_INFINITY
  for (const { value: item } of items) {
    const timestamp = item.publishedAt
    if (timestamp === undefined || !Number.isFinite(timestamp) || timestamp > previousTimestamp) {
      return undefined
    }
    times.push(timestamp)
    previousTimestamp = timestamp
  }
  return times
}
export function getNewsItemsPresentation(items: readonly FeedEntry[], declaredType?: FeedKind): NewsItemsPresentation {
  if (declaredType === "ranking" || declaredType === "list") {
    return {
      type: declaredType,
    }
  }
  const times = getTimelineItemTimes(items)
  return times ? { type: "timeline", times } : { type: "list" }
}
