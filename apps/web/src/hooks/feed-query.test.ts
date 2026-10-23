import { describe, expect, it, vi } from "vitest"
import {
  createLiveCardQueryTarget,
  getFeedQueryKey,
} from "./feed-query"

vi.mock("@/lib/feed", () => ({
  loadFeed: vi.fn(() => Promise.reject(new Error("Unexpected Feed load"))),
  FEED_QUERY_REFETCH_INTERVAL_MS: 300_000,
  FEED_QUERY_STALE_TIME_MS: 70_000,
}))

describe("source queries", () => {
  it("includes the Feed version in query identity", () => {
    const target = {
      params: { range: "daily" },
      feedId: "github:trending",
      version: 3,
    }

    expect(getFeedQueryKey(target)).toEqual([
      "feed",
      "github:trending",
      3,
      { range: "daily" },
    ])
  })

  it("identifies configured queries only by LiveCard", () => {
    expect(
      getFeedQueryKey(createLiveCardQueryTarget("personal")),
    ).toEqual(["card", "personal"])
    expect(
      getFeedQueryKey(createLiveCardQueryTarget("work")),
    ).toEqual(["card", "work"])
  })
})
