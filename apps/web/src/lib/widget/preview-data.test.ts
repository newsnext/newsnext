import { expect, it } from "bun:test"
import { createPreviewEntryResolver } from "@/lib/preview/preview-entry"
import { resolveWidgetPreview } from "./preview-data"

const value = { title: ["Article"], url: "https://example.com/article", content: { markdown: "Saved **body**", pictures: ["https://example.com/image.png"] } }
const target = { query: "feed", index: 0, url: value.url }

it("preserves the complete item and Feed identity and reuses its normalization", () => {
  const resolveEntry = createPreviewEntryResolver()
  const resolve = (queries: Record<string, unknown>, target: { query: string, index: number, url: string }) => resolveWidgetPreview(queries, target, resolveEntry)
  const entry = { value, feedId: "rss:feed", metadata: { title: ["Source"], icon: "https://example.com/icon.png", info: { category: "Tech" } } }
  const queries = { feed: { items: [entry] } }
  const first = resolve(queries, target)
  expect(first).toMatchObject({ item: value, feedId: "rss:feed", metadata: entry.metadata })
  expect(resolve(queries, target)).toBe(first)
  const updated = resolve({ feed: { items: [{ value: { ...value, content: { text: "New body" } } }] } }, target)
  expect(updated?.item.content?.text).toBe("New body")
})

it("addresses a large query directly without enumerating or scanning unrelated entries", () => {
  const entries = new Proxy(Array.from({ length: 10000 }), {
    get(_array, key) {
      if (key === "9999") return { value }
      throw new Error(`Unexpected array read: ${String(key)}`)
    },
    ownKeys() {
      throw new Error("Preview must not enumerate entries")
    },
  })
  const queries = new Proxy({ feed: { items: entries } }, {
    ownKeys() {
      throw new Error("Preview must not enumerate queries")
    },
  })
  expect(resolveWidgetPreview(queries, { ...target, index: 9999 }, createPreviewEntryResolver())?.item).toEqual(value)
})

it("rejects missing, malformed, inherited and stale references", () => {
  const resolveEntry = createPreviewEntryResolver()
  const resolve = (queries: Record<string, unknown>, target: { query: string, index: number, url: string }) => resolveWidgetPreview(queries, target, resolveEntry)
  for (const queries of [{}, { feed: null }, { feed: { items: {} } }, { feed: { items: [null] } }, { feed: { items: [{ value: { ...value, title: [] } }] } }, Object.create({ feed: { items: [{ value }] } })]) {
    expect(resolve(queries, target)).toBeUndefined()
  }
  expect(resolve({ feed: { items: [{ value }] } }, { ...target, url: "https://example.com/other" })).toBeUndefined()
  expect(resolve({ feed: { items: [{ value: { ...value, url: "javascript:alert(1)" } }] } }, { ...target, url: "javascript:alert(1)" })).toBeUndefined()
})

it("compares canonical URLs without losing the original read identity", () => {
  const record = resolveWidgetPreview({ feed: { items: [{ value: { ...value, url: "https://example.com" } }] } }, { ...target, url: "https://example.com/" }, createPreviewEntryResolver())
  expect(record?.item.url).toBe("https://example.com")
})

it("accepts a custom Widget's bare article as well as a Feed entry without losing the original snapshot", () => {
  const resolve = createPreviewEntryResolver()
  const queries = { feed: { items: [value, { position: 4, value }] } }
  expect(resolveWidgetPreview(queries, target, resolve)?.item).toEqual(value)
  expect(resolveWidgetPreview(queries, { ...target, index: 1 }, resolve)?.item).toEqual(value)
})
