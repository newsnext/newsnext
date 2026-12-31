import * as Value from "typebox/value"
import { describe, expect, it } from "bun:test"
import { createClient as createWidgetClient } from "../widget.js"
import { actionContracts } from "./index.js"

it("keeps loader debugging outside Widget frames", () => {
  const frame = createWidgetClient()
  expect(Object.keys(frame.feed).sort()).toEqual(["get", "list"])
  expect(Object.keys(frame.board).sort()).toEqual(["get", "list"])
  expect(Object.keys(frame.widget).sort()).toEqual(["list", "load", "readSnapshot"])
})

describe("collected Feed results", () => {
  const feed = { id: "demo:feed", version: 1, source: { color: "slate", title: "Demo" } }
  const summary = { id: "card", inputKey: "", revision: 1, definitionStatus: "available", feed }
  const item = { title: ["A", { name: "Alice" }], url: "https://example.test" }

  function checkItem(value: unknown, valid: boolean) {
    const collection = { kind: "ranking", items: [{ position: 2, value }], blockedCount: 1 }
    const snapshot = { ...summary, refreshed: false, content: { ...collection, params: {}, feedVersion: 1, fetchedAt: 1 } }
    const load = {
      params: {},
      fetchedAt: 1,
      loadedAt: 1,
      refreshed: true,
      content: { ...collection, feed: { ...feed, network: [], metadata: {} }, defaultedFields: ["title"] },
    }
    expect(Value.Check(actionContracts["feed.load"].result, load)).toBe(valid)
    expect(Value.Check(actionContracts["feed.debug"].result, {
      items: [value],
      fetches: [],
      execution: { durationMs: 1, loadedAt: 1, params: {}, sourceId: "demo", feedId: feed.id, feedVersion: 1 },
    })).toBe(valid)
    expect(Value.Check(actionContracts["liveCard.load"].result, snapshot)).toBe(valid)
    expect(Value.Check(actionContracts["liveCard.readSnapshot"].result, snapshot)).toBe(valid)
  }

  it("accepts normalized items and preserves gaps in filtered rankings", () => {
    checkItem(item, true)
    checkItem({ ...item, content: { thumbnail: "cover" } }, true)
    checkItem({
      ...item,
      stats: { score: -2, views: 0 },
      content: { markdown: "Post", pictures: ["picture"] },
      info: { authors: [{ name: "Alice" }], price: { value: 0, hidden: true } },
      mark: { src: "icon" },
    }, true)
  })

  it("rejects missing fields, unnormalized inputs and invalid nested item values", () => {
    for (const value of [
      {},
      { title: ["Post"] },
      { url: item.url },
      { ...item, title: "Post" },
      { ...item, url: " " },
      { ...item, title: [] },
      { ...item, title: [{ name: " " }] },
      { ...item, stats: { likes: -1 } },
      { ...item, stats: {} },
      { ...item, stats: { invalid: 1 } },
      { ...item, content: { html: "raw" } },
      { ...item, content: { markdown: "a", text: "b" } },
      { ...item, content: { pictures: [] } },
      { ...item, info: { constructor: true } },
      { ...item, info: { "bad.key": false } },
      { ...item, mark: { label: "missing" } },
    ]) checkItem(value, false)
  })

  it("checks the same presentation for summaries and snapshots without content", () => {
    for (const [value, valid] of [
      [summary, true],
      [{ ...summary, feed: null, definitionStatus: "missing" }, true],
      [{ ...summary, feed: { ...feed, source: {} } }, false],
      [{ ...summary, metadata: { title: "raw" } }, false],
    ] as const) {
      expect(Value.Check(actionContracts["liveCard.readSummaries"].result, [value])).toBe(valid)
      expect(Value.Check(actionContracts["liveCard.readSnapshot"].result, { ...value, refreshed: false, content: null })).toBe(valid)
    }
  })
})

const widgetList = actionContracts["widget.list"].result

const entry = {
  color: "slate",
  dataRevision: "rev",
  hasData: true,
  height: 2,
  id: "plain",
  minHeight: 1,
  minWidth: 2,
  params: {},
  title: "Plain",
  url: "/widgets/plain/index.html",
  viewRevision: "rev",
  width: 2,
}

describe("widget.list result", () => {
  it("accepts custom entries without a view and built-in entries with a preset", () => {
    expect(() => Value.Parse(widgetList, [{ ...entry, hasData: false }])).not.toThrow()
    const { url: _url, ...builtin } = entry
    expect(() => Value.Parse(widgetList, [{ ...builtin, view: { preset: "live-card", query: "feed" } }])).not.toThrow()
  })

  it("rejects catalog entries without the data flag and view revision", () => {
    const { hasData: _hasData, viewRevision: _viewRevision, ...stripped } = entry
    expect(() => Value.Parse(widgetList, [stripped])).toThrow()
  })

  it("uses the manifest constraints for resolved Widget catalog fields", () => {
    for (const patch of [
      { color: "invalid" },
      { width: 1 },
      { height: 101 },
      { minWidth: 1 },
      { view: null },
      { view: { preset: "unknown" } },
      { view: { preset: "live-card", type: "auto" } },
      { params: { count: { type: "number", title: "Count", default: "10" } } },
    ]) expect(Value.Check(widgetList, [{ ...entry, ...patch }])).toBe(false)
    const { url: _url, ...dataOnly } = entry
    expect(Value.Check(widgetList, [dataOnly])).toBe(true)
  })
})
