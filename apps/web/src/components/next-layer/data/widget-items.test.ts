import { describe, expect, it } from "bun:test"
import { parseWidgetItems, widgetItems } from "./widget-items"

describe("parseWidgetItems", () => {
  const item = { title: ["News"], url: "https://example.com/news", publishedAt: 1788950000000, stats: { score: 42 }, content: { text: "Details" } }

  it("reuses only the exact page the daemon prepared, including the root page", async () => {
    const items = [{ position: 3, value: item }]
    const status = { refreshed: false, refreshedAt: 1 }
    expect(widgetItems({ ...status, data: { items }, liveCardQuery: "" })).toBe(items)
    const data = { feed: { items }, other: { items: [{ position: 1, value: { title: "Missing URL" } }] } }
    const result = { ...status, data, liveCardQuery: "feed" }
    expect(widgetItems(result, "feed")).toBe(items)
    await expect(widgetItems(result, "other")).rejects.toThrow()
    await expect(widgetItems({ ...status, data }, "other")).rejects.toThrow()
  })

  it("validates pasted samples even when they include a field named liveCardQuery", async () => {
    const data = { liveCardQuery: "", items: [{ position: 1, value: { title: "Sample", url: "/sample" } }] }
    expect((await widgetItems({ data, refreshed: false, refreshedAt: 1 }))[0]?.value.title).toEqual(["Sample"])
    expect(data.items[0]?.value.title).toBe("Sample")
  })

  it("preserves original positions and per-row preview information", async () => {
    const row = { position: 3, value: item, cardId: "source", feedId: "source:latest", metadata: { title: ["Source"] } }
    expect(await parseWidgetItems({ items: [row] })).toEqual([row])
    expect(await parseWidgetItems({ items: [] })).toEqual([])
  })
  it("validates the full shared entry contract before native rendering", async () => {
    for (const value of [{ ...item, stats: { likes: -1 } }, { ...item, publishedAt: "yesterday" }, { ...item, position: 2 }]) {
      await expect(parseWidgetItems({ items: [{ position: 1, value }] })).rejects.toThrow()
    }
    for (const position of [undefined, 0, -1, 1.5, "2"]) {
      await expect(parseWidgetItems({ items: [{ value: item, position }] })).rejects.toThrow(".position")
    }
    await expect(parseWidgetItems({ items: [item] })).rejects.toThrow(".position")
    await expect(parseWidgetItems({ items: [{ position: 1 }] })).rejects.toThrow(".value")
    await expect(parseWidgetItems({})).rejects.toThrow("items array")
    await expect(parseWidgetItems({ items: Array.from({ length: 501 }, () => ({ value: {} })) })).rejects.toThrow("at most 500")
  })
  it("does not apply the 50-item Feed metadata limit to aggregated Widget data", async () => {
    const items = Array.from({ length: 80 }, (_, index) => ({ position: index + 1, value: { title: `Item ${index}`, url: `https://example.com/${index}` } }))
    expect(await parseWidgetItems({ items })).toHaveLength(80)
  })
})
