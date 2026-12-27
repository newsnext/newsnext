import type { FeedEntry } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { getCardRows, getNewsItemsPresentation, getTimelineItemTimes } from "./item-layout"

function createItem({ publishedAt }: {
  publishedAt?: number
} = {}): FeedEntry {
  return {
    position: 1,
    value: { title: ["Item"], url: "https://example.com/item", publishedAt },
  }
}

describe("getTimelineItemTimes", () => {
  it("identifies items ordered from newest to oldest as a timeline", () => {
    expect(getTimelineItemTimes([
      createItem({ publishedAt: 3 }),
      createItem({ publishedAt: 2 }),
      createItem({ publishedAt: 2 }),
      createItem({ publishedAt: 1 }),
    ])).toEqual([3, 2, 2, 1])
  })

  it("identifies a single timestamped item as a timeline", () => {
    expect(getTimelineItemTimes([createItem({ publishedAt: 1 })])).toEqual([1])
  })

  it.each([
    ["an empty list", []],
    ["an item without a timestamp", [createItem()]],
    ["partially timestamped items", [createItem({ publishedAt: 2 }), createItem()]],
    ["items not ordered newest first", [
      createItem({ publishedAt: 1 }),
      createItem({ publishedAt: 3 }),
      createItem({ publishedAt: 2 }),
    ]],
    ["items with a non-finite timestamp", [createItem({ publishedAt: Number.NaN })]],
  ])("does not return timeline times for %s", (_description, items) => {
    expect(getTimelineItemTimes(items)).toBeUndefined()
  })
})

describe("getNewsItemsPresentation", () => {
  it("uses an inferred timeline only when no type is declared", () => {
    const items = [createItem({ publishedAt: 2 }), createItem({ publishedAt: 1 })]

    expect(getNewsItemsPresentation(items)).toEqual({ type: "timeline", times: [2, 1] })
    expect(getNewsItemsPresentation(items, "ranking")).toEqual({ type: "ranking" })
    expect(getNewsItemsPresentation(items, "list")).toEqual({ type: "list" })
  })

  it("uses an unordered list for non-chronological items by default", () => {
    expect(getNewsItemsPresentation([createItem()])).toEqual({ type: "list" })
  })
})

it("gives each duplicate a stable row while comparing only the first visible entry per Feed", () => {
  const entry = createItem()
  const rows = getCardRows([entry, { ...entry, position: 3 }, { ...entry, feedId: "other:feed" }], { feedId: "one:feed" })
  expect(new Set(rows.map(row => row.rowKey)).size).toBe(3)
  expect(rows.map(row => row.primary)).toEqual([true, false, true])
  const [moved] = getCardRows([{ ...entry, position: 5 }], { feedId: "one:feed" })
  expect(moved?.rowKey).toBe(rows[0]!.rowKey)
})
