import { describe, expect, it } from "bun:test"
import { parseWidgetItems } from "./widget-items"

describe("parseWidgetItems", () => {
  const item = { title: ["News"], url: "https://example.com/news", publishedAt: 1788950000000, stats: { score: 42 }, content: { text: "Details" } }

  it("preserves original positions and per-row preview information", () => {
    const row = { position: 3, value: item, cardId: "source", feedId: "source:latest", metadata: { title: ["Source"] } }
    expect(parseWidgetItems({ items: [row] })).toEqual([row])
    expect(parseWidgetItems({ items: [] })).toEqual([])
  })
  it("validates the full shared entry contract before native rendering", () => {
    for (const value of [{ ...item, stats: { likes: -1 } }, { ...item, publishedAt: "yesterday" }, { ...item, position: 2 }]) {
      expect(() => parseWidgetItems({ items: [{ position: 1, value }] })).toThrow()
    }
    for (const position of [undefined, 0, -1, 1.5, "2"]) {
      expect(() => parseWidgetItems({ items: [{ value: item, position }] })).toThrow(".position")
    }
    expect(() => parseWidgetItems({ items: [item] })).toThrow(".position")
    expect(() => parseWidgetItems({ items: [{ position: 1 }] })).toThrow(".value")
    expect(() => parseWidgetItems({})).toThrow("items array")
    expect(() => parseWidgetItems({ items: Array.from({ length: 501 }, () => ({ value: {} })) })).toThrow("at most 500")
  })
  it("does not apply the 50-item Feed metadata limit to aggregated Widget data", () => {
    const items = Array.from({ length: 80 }, (_, index) => ({ position: index + 1, value: { title: `Item ${index}`, url: `https://example.com/${index}` } }))
    expect(parseWidgetItems({ items })).toHaveLength(80)
  })
})
