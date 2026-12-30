import type { WidgetCatalogEntry } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { parseWidgetCatalog } from "./widget-manifest"

const SERVER_URL = "http://127.0.0.1:43121"
const manifest = {
  id: "feed",
  title: "Feed",
  color: "slate",
  width: 6,
  minWidth: 2,
  height: 4,
  minHeight: 1,
  dataRevision: "rev",
  hasData: true,
  viewRevision: "rev",
  params: {},
} satisfies WidgetCatalogEntry
const custom = { ...manifest, url: "/widgets/feed/index.html" }

describe("parseWidgetCatalog", () => {
  it("separates ordinary parameters from LiveCard selections and excludes data-only Widgets", () => {
    const params = {
      limit: { type: "number" as const, title: "Limit", default: 10, min: 1, max: 20 },
      cards: { type: "liveCards" as const, title: "Cards", default: { type: "board" as const } },
    }
    const view = { preset: "live-card" as const, query: "feed" }
    const entries = parseWidgetCatalog([
      { ...manifest, id: "data" },
      { ...manifest, view, params, usesBrowser: true },
    ], SERVER_URL)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      id: "feed",
      view,
      usesBrowser: true,
      params: { limit: params.limit },
      cardParams: { cards: { title: "Cards", default: { type: "board" } } },
    })
    expect(entries[0]?.url).toBeUndefined()
    expect(entries[0]?.params).not.toHaveProperty("cards")
    expect(entries[0]?.params?.limit).toBe(params.limit)
  })

  it("accepts only entry documents served under the Widget's own path", () => {
    const [parsed] = parseWidgetCatalog([custom], SERVER_URL)
    expect(parsed?.url).toBe(`${SERVER_URL}${custom.url}`)
    expect(parsed?.view).toBeUndefined()
    for (const url of [
      "https://example.com/widgets/feed/index.html",
      `${SERVER_URL}${custom.url}`,
      "/widgets/other/index.html",
      "/widgets/feed/other.html",
      "/widgets/feed/view.js",
      "/index.html",
    ]) {
      expect(() => parseWidgetCatalog([{ ...custom, url }], SERVER_URL)).toThrow("invalid entry path")
    }
  })

  it("confines icon and frame URLs to the selected Widget and origin", () => {
    const icon = "/widgets/feed/assets/icon.png"
    expect(parseWidgetCatalog([{ ...custom, icon }], SERVER_URL)[0]?.icon).toBe(`${SERVER_URL}${icon}`)
    for (const icon of [`https://example.com${custom.url}`, "/widgets/other/icon.png", "/widgets/feed/../other/icon.png"]) {
      expect(() => parseWidgetCatalog([{ ...custom, icon }], SERVER_URL)).toThrow("Invalid Widget icon")
    }
    expect(() => parseWidgetCatalog([{ ...custom, id: "../other" }], SERVER_URL)).toThrow("Invalid Widget ID")
    expect(() => parseWidgetCatalog([{ ...custom, view: { preset: "live-card" } }], SERVER_URL)).toThrow("must not declare")
  })
})
