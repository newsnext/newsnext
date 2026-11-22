import { expect, it } from "bun:test"
import { createPreviewEntryResolver } from "./preview-entry"

it("normalizes item and source metadata once without changing their snapshot", () => {
  const resolve = createPreviewEntryResolver()
  const entry = { value: { title: "Article", url: "https://example.com/article", content: { text: "Body" } }, feedId: "example:feed", metadata: { title: "Source", info: { category: "Tech" } } }
  const before = structuredClone(entry)
  const first = resolve(entry)
  expect(first).toMatchObject({ item: { title: ["Article"], content: { text: "Body" } }, metadata: { title: ["Source"], info: { category: "Tech" } }, feedId: "example:feed" })
  expect(resolve(entry)).toBe(first)
  expect(entry).toEqual(before)
})

it("rejects malformed and double-wrapped entries without throwing through the view", () => {
  const resolve = createPreviewEntryResolver()
  const item = { title: ["Article"], url: "https://example.com/article" }
  for (const entry of [null, [], {}, { value: null }, { value: { ...item, title: [] } }, { value: { value: item } }, { value: item, metadata: { title: [] } }]) {
    expect(resolve(entry)).toBeUndefined()
  }
})
