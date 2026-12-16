import { describe, expect, it } from "bun:test"
import { parseWidgetCatalog } from "./widget-manifest"

const SERVER_URL = "http://127.0.0.1:43121"
describe("parseWidgetCatalog", () => {
  it("accepts shared parameter definitions and rejects invalid defaults", () => {
    const widget = {
      id: "feed",
      title: "Feed",
      height: 4,
      minHeight: 1,
      width: 6,
      minWidth: 1,
      view: { preset: "live-card", query: "feed" },
      params: { limit: { type: "number" as const, title: "Limit", default: 10, min: 1, max: 20 } },
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }
    expect(() => parseWidgetCatalog([{
      ...widget,
      params: { limit: { ...widget.params.limit, required: "yes" } },
    }], SERVER_URL)).toThrow("Widget feed.params")
    expect(parseWidgetCatalog([widget], SERVER_URL)[0]?.params).toEqual(widget.params)
    expect(parseWidgetCatalog([widget], SERVER_URL)[0]?.minWidth).toBe(2)
    expect(parseWidgetCatalog([{ ...widget, width: 1 }], SERVER_URL)[0]?.width).toBe(2)
    expect(() => parseWidgetCatalog([{
      ...widget,
      params: { limit: { ...widget.params.limit, default: 30 } },
    }], SERVER_URL)).toThrow("default is invalid")
  })

  it("accepts widgets served by the declared Web origin", () => {
    const widget = {
      height: 4,
      id: "headlines",
      minHeight: 2,
      minWidth: 2,
      title: "Headlines",
      url: `${SERVER_URL}/widgets/headlines/index.html`,
      width: 6,
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }
    const [manifest] = parseWidgetCatalog([widget], SERVER_URL)
    expect(manifest?.view).toBeUndefined()
    for (const path of ["/widgets/other/index.html", "/widgets/headlines/view.mjs", "/index.html"]) {
      expect(() => parseWidgetCatalog([{ ...widget, url: `${SERVER_URL}${path}` }], SERVER_URL)).toThrow("invalid entry URL")
    }
  })

  it("resolves an omitted palette and rejects unsupported colors", () => {
    const widget = {
      height: 4,
      id: "headlines",
      minHeight: 2,
      minWidth: 2,
      title: "Headlines",
      url: `${SERVER_URL}/widgets/headlines/index.html`,
      width: 6,
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }
    expect(parseWidgetCatalog([widget], SERVER_URL)[0]?.color).toBe("slate")
    expect(parseWidgetCatalog([{ ...widget, color: "teal" }], SERVER_URL)[0]?.color).toBe("teal")
    expect(() => parseWidgetCatalog([{ ...widget, color: "invalid" }], SERVER_URL)).toThrow("invalid Widget manifest")
  })

  it("rejects entry URLs from another origin", () => {
    expect(() => parseWidgetCatalog([{
      height: 4,
      id: "headlines",
      minHeight: 2,
      minWidth: 2,
      title: "Headlines",
      url: "https://example.com/widgets/headlines/index.html",
      width: 6,
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }], SERVER_URL)).toThrow("invalid entry URL")
  })

  it("rejects duplicate widget IDs", () => {
    const widget = {
      height: 4,
      id: "headlines",
      minHeight: 2,
      minWidth: 2,
      title: "Headlines",
      url: `${SERVER_URL}/widgets/headlines/index.html`,
      width: 6,
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }
    expect(() => parseWidgetCatalog([widget, widget], SERVER_URL)).toThrow("Duplicate widget ID")
  })

  it("requires the view flag and excludes data-only definitions", () => {
    expect(parseWidgetCatalog([{ id: "pipeline", hasView: false }], SERVER_URL)).toEqual([])
    for (const candidate of [{ id: "old" }, { hasView: "yes" }, null])
      expect(() => parseWidgetCatalog([candidate], SERVER_URL)).toThrow("Invalid Widget view flag")
  })

  it("parses the data flag and rejects invalid or missing data fields", () => {
    const widget = {
      height: 2,
      id: "plain",
      minHeight: 1,
      minWidth: 1,
      title: "Plain",
      url: `${SERVER_URL}/widgets/plain/index.html`,
      width: 2,
      dataFiles: [],
      dataRevision: "rev",
      hasData: true,
      hasView: true,
      viewRevision: "rev",
    }
    expect(parseWidgetCatalog([widget], SERVER_URL)[0]?.hasData).toBe(true)
    expect(parseWidgetCatalog([{ ...widget, hasData: false }], SERVER_URL)[0]?.hasData).toBe(false)
    expect(() => parseWidgetCatalog([{ ...widget, hasData: "yes" }], SERVER_URL)).toThrow("Invalid Widget data flag")
    const { hasData: _hasData, ...missingFlag } = widget
    expect(() => parseWidgetCatalog([missingFlag], SERVER_URL)).toThrow("Invalid Widget data flag")
    const { viewRevision: _viewRevision, ...missingRevision } = widget
    expect(() => parseWidgetCatalog([missingRevision], SERVER_URL)).toThrow("Invalid Widget view revision")
  })
})

describe("built-in Widget UI", () => {
  const widget = { id: "feed", title: "Feed", height: 4, minHeight: 2, width: 4, minWidth: 2, view: { preset: "live-card", query: "items" }, dataFiles: [], dataRevision: "rev", hasData: true, hasView: true, viewRevision: "rev" }
  it("accepts a built-in Widget without an HTML entry", () => {
    const [manifest] = parseWidgetCatalog([widget], SERVER_URL)
    expect(manifest?.view).toEqual({ preset: "live-card", query: "items" })
    expect(manifest?.url).toBeUndefined()
  })
  it("rejects mixed renderers, unknown UIs and invalid presentation options", () => {
    expect(() => parseWidgetCatalog([{ ...widget, url: `${SERVER_URL}/widgets/feed/index.html` }], SERVER_URL)).toThrow("must not declare")
    expect(() => parseWidgetCatalog([{ ...widget, view: { preset: "unknown" } }], SERVER_URL)).toThrow("Invalid Widget UI")
    expect(() => parseWidgetCatalog([{ ...widget, view: { preset: "live-card", query: "items", presentation: "invalid" } }], SERVER_URL)).toThrow("Invalid Widget UI")
  })
})

describe("chart Widget manifests", () => {
  const base = { id: "chart", title: "Chart", height: 2, minHeight: 1, width: 2, minWidth: 1, dataFiles: [], dataRevision: "rev", hasData: true, hasView: true, viewRevision: "rev" }
  it("parses chart mappings and rejects unknown or out-of-range configuration", () => {
    const view = { preset: "word-cloud", query: "stats", label: "day", value: "count", limit: 30 } as const
    expect(parseWidgetCatalog([{ ...base, view }], SERVER_URL)[0]?.view).toEqual(view)
    for (const patch of [{ preset: "unknown" }, { limit: 0 }, { value: "" }, { unknown: true }]) {
      expect(() => parseWidgetCatalog([{ ...base, view: { ...view, ...patch } }], SERVER_URL)).toThrow()
    }
  })
})
