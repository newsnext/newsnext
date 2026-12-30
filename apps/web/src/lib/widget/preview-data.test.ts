import { expect, it } from "bun:test"
import { resolveWidgetPreview } from "./preview-data"

const value = { title: ["Article"], url: "https://example.com/article", content: { markdown: "Saved **body**", pictures: ["https://example.com/image.png"] } }
const target = { path: ["report", "sources", "0", "article"], url: value.url }

it("resolves a nested entry and reuses the checked record on later hovers", () => {
  const entry = { value, feedId: "rss:feed", browserConnectionId: "profile", metadata: { title: ["Source"] } }
  const data = { report: { sources: [{ article: entry }] } }
  const record = resolveWidgetPreview(data, target)
  expect(record).toEqual(entry)
  expect(resolveWidgetPreview(data, target)).toBe(record)
  expect(resolveWidgetPreview(data, { ...target, url: "https://example.com/other" })).toBeUndefined()
})

it("accepts bare items and distinguishes entries with identical URLs", () => {
  const later = { ...value, title: "Other", content: { text: "Second body" } }
  const data = { news: [value, later] }
  expect(resolveWidgetPreview(data, { ...target, path: ["news", "1"] })?.value).toEqual({ ...later, title: ["Other"] })
  expect(resolveWidgetPreview(value, { ...target, path: [] })?.value).toEqual(value)
})

it("reads only the requested path, ignoring unavailable, inherited or invalid entries", () => {
  const rows = new Proxy({ 9999: { value } }, {
    get(object, key, receiver) {
      if (key !== "9999") throw new Error("Unrelated entry read")
      return Reflect.get(object, key, receiver)
    },
    ownKeys() {
      throw new Error("Unexpected enumeration")
    },
  })
  expect(resolveWidgetPreview(rows, { ...target, path: ["9999"] })?.value).toEqual(value)
  const path = ["story"]
  for (const data of [null, {}, Object.create({ story: value }), { story: null }, { story: { ...value, stats: { likes: -1 } } }, { story: { ...value, url: "/relative" } }])
    expect(resolveWidgetPreview(data, { ...target, path })).toBeUndefined()
})

it("compares canonical URLs without losing the original read identity", () => {
  const record = resolveWidgetPreview({ value: { ...value, url: "https://example.com" } }, { path: [], url: "https://example.com/" })
  expect(record?.value.url).toBe("https://example.com")
})
