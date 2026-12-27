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
  hasView: true,
  viewRevision: "rev",
}
const custom = { ...manifest, url: `${SERVER_URL}/widgets/feed/index.html` }

describe("parseWidgetCatalog", () => {
  it("accepts shared parameter definitions and rejects invalid defaults", () => {
    const widget = {
      ...manifest,
      view: { preset: "live-card", query: "feed" },
      params: { limit: { type: "number" as const, title: "Limit", default: 10, min: 1, max: 20 } },
    }
    expect(() => parseWidgetCatalog([{
      ...widget,
      params: { limit: { ...widget.params.limit, required: "yes" } },
    }], SERVER_URL)).toThrow("Widget feed.params")
    expect(parseWidgetCatalog([widget], SERVER_URL)[0]?.params).toEqual(widget.params)
    expect(() => parseWidgetCatalog([{
      ...widget,
      params: { limit: { ...widget.params.limit, default: 30 } },
    }], SERVER_URL)).toThrow("default is invalid")
  })

  it("requires the daemon's resolved color and supported dimensions", () => {
    expect(parseWidgetCatalog([custom], SERVER_URL)[0]?.color).toBe("slate")
    for (const patch of [{ color: undefined }, { color: "invalid" }, { width: 1 }, { minWidth: 1 }, { minWidth: 7 }, { width: 13 }]) {
      expect(() => parseWidgetCatalog([{ ...custom, ...patch }], SERVER_URL)).toThrow("invalid Widget manifest")
    }
  })

  it("accepts only entry documents served under the Widget's own path", () => {
    const [parsed] = parseWidgetCatalog([custom], SERVER_URL)
    expect(parsed?.url).toBe(custom.url)
    expect(parsed?.view).toBeUndefined()
    for (const url of [
      "https://example.com/widgets/feed/index.html",
      `${SERVER_URL}/widgets/other/index.html`,
      `${SERVER_URL}/widgets/feed/other.html`,
      `${SERVER_URL}/widgets/feed/view.js`,
      `${SERVER_URL}/index.html`,
    ]) {
      expect(() => parseWidgetCatalog([{ ...custom, url }], SERVER_URL)).toThrow("invalid entry URL")
    }
  })

  it("rejects duplicate widget IDs", () => {
    expect(() => parseWidgetCatalog([custom, custom], SERVER_URL)).toThrow("Duplicate widget ID")
  })

  it("requires the view flag and excludes data-only definitions", () => {
    expect(parseWidgetCatalog([{ id: "pipeline", hasView: false }], SERVER_URL)).toEqual([])
    for (const candidate of [{ id: "old" }, { hasView: "yes" }, null])
      expect(() => parseWidgetCatalog([candidate], SERVER_URL)).toThrow("Invalid Widget view flag")
  })

  it("parses the data flag and rejects invalid or missing data fields", () => {
    expect(parseWidgetCatalog([custom], SERVER_URL)[0]?.hasData).toBe(true)
    expect(parseWidgetCatalog([custom], SERVER_URL)[0]?.usesBrowser).toBeUndefined()
    expect(parseWidgetCatalog([{ ...custom, usesBrowser: true }], SERVER_URL)[0]?.usesBrowser).toBe(true)
    expect(parseWidgetCatalog([{ ...custom, hasData: false }], SERVER_URL)[0]?.hasData).toBe(false)
    for (const hasData of ["yes", undefined])
      expect(() => parseWidgetCatalog([{ ...custom, hasData }], SERVER_URL)).toThrow("Invalid Widget data flag")
    expect(() => parseWidgetCatalog([{ ...custom, viewRevision: undefined }], SERVER_URL)).toThrow("Invalid Widget view revision")
  })
})

describe("built-in Widget UI", () => {
  const widget = { ...manifest, view: { preset: "live-card", query: "items" } } as const
  it("accepts a built-in Widget without a frame URL", () => {
    const [parsed] = parseWidgetCatalog([widget], SERVER_URL)
    expect(parsed?.view).toEqual(widget.view)
    expect(parsed?.url).toBeUndefined()
  })
  it("rejects mixed renderers, unknown UIs and invalid presentation options", () => {
    expect(() => parseWidgetCatalog([{ ...widget, url: `${SERVER_URL}/widgets/feed/index.html` }], SERVER_URL)).toThrow("must not declare")
    expect(() => parseWidgetCatalog([{ ...widget, view: { preset: "unknown" } }], SERVER_URL)).toThrow("Invalid Widget UI")
    expect(() => parseWidgetCatalog([{ ...widget, view: { preset: "live-card", query: "items", presentation: "invalid" } }], SERVER_URL)).toThrow("Invalid Widget UI")
  })
})

describe("chart Widget manifests", () => {
  it("parses chart mappings and rejects unknown or out-of-range configuration", () => {
    const view = { preset: "word-cloud", query: "stats", label: "day", value: "count", limit: 30 } as const
    expect(parseWidgetCatalog([{ ...manifest, view }], SERVER_URL)[0]?.view).toEqual(view)
    for (const patch of [{ preset: "unknown" }, { limit: 0 }, { value: "" }, { unknown: true }]) {
      expect(() => parseWidgetCatalog([{ ...manifest, view: { ...view, ...patch } }], SERVER_URL)).toThrow()
    }
  })
})
