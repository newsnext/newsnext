import type { FeedEntry } from "@newsnext/sdk/models"
import { expect, it } from "bun:test"
import { getCardRows } from "./item-layout"

it("gives each duplicate a stable row while comparing only the first visible entry per Feed", () => {
  const entry: FeedEntry = { position: 1, value: { title: ["Item"], url: "https://example.com/item" } }
  const rows = getCardRows([entry, { ...entry, position: 3 }, { ...entry, feedId: "other:feed" }], { feedId: "one:feed" })
  expect(new Set(rows.map(row => row.rowKey)).size).toBe(3)
  expect(rows.map(row => row.primary)).toEqual([true, false, true])
  const [moved] = getCardRows([{ ...entry, position: 5 }], { feedId: "one:feed" })
  expect(moved?.rowKey).toBe(rows[0]!.rowKey)
})
