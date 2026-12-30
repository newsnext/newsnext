import type { FeedLoaderResult } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { validateFeedLoaderOutput } from "../../test/runtime"
import { validateNewsItems } from "./result"

describe("Web and Go item validation", () => {
  const post = { title: "Post", url: "/post" }
  it.each([
    [{ title: "\uFEFF\u3000\v" }, "title[0]"],
    [{ url: "\u2028\u00A0" }, "url"],
    [{ publishedAt: Infinity }, "publishedAt"],
    [{ stats: { score: -Infinity } }, "stats.score"],
    [{ info: { constructor: 1 } }, "info contains an invalid key"],
    [{ info: { 1: { value: Number.NaN } } }, "info.1.value"],
    [{ info: { price: { value: 42, zzz: true } } }, "info.price.zzz"],
    [{ content: { pictures: "\u3000" } }, "content.pictures[0]"],
    [{ content: { text: "post", markdown: "post" } }, "content cannot contain both"],
  ] as const)("rejects %o at the same path", (patch, path) => {
    const items = [{ ...post, ...patch }]
    expect(() => validateNewsItems(items)).toThrow(`items[0].${path}`)
    expect(() => validateFeedLoaderOutput({ items } as unknown as FeedLoaderResult)).toThrow(`items[0].${path}`)
  })
  it("preserves normalized values across both consumers", () => {
    const items = [{ ...post, stats: { score: -1, views: 0 }, content: { thumbnail: "/thumb" }, info: { price: { value: false, text: "" } } }]
    expect(validateNewsItems(items)).toEqual(validateFeedLoaderOutput({ items }).items)
  })
})

describe("feed loader result", () => {
  it("rejects color in loader metadata", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Item"], url: "https://example.com" }],
      metadata: {
        color: "teal",
      },
    } as unknown as FeedLoaderResult)).toThrow("metadata.color is not supported")
  })
  it("preserves valid loader results", () => {
    const result = {
      items: [{ title: ["Example"], url: "https://example.com" }],
      metadata: {
        title: [{ name: "Feed", icon: "https://example.com/avatar.png" }],
        icon: "https://example.com/avatar.png",
      },
    }
    expect(validateFeedLoaderOutput(result)).toEqual(result)
  })
  it("preserves grouped source information and raw numeric values", () => {
    const result = { items: [{ title: ["Item"], url: "https://example.com", info: {
      author: {
        name: "Alice",
        icon: "/avatar",
      },
      team: {
        name: "Team",
        icon: "/team",
      },
      price: 0,
      available: false,
    } }] }
    expect(validateFeedLoaderOutput(result)).toEqual(result)
  })
  it("rejects the removed detached item icon at the Feed boundary", () => {
    expect(() => validateFeedLoaderOutput({ items: [{ title: ["Item"], url: "https://example.com", icon: { src: "/icon" } }] })).toThrow("items[0].icon is not supported")
  })
  it.each([
    ["updatedAt", 1000],
    ["mobileUrl", "https://m.example.com/item"],
  ])("rejects removed item field %s at the loader boundary", (field, value) => {
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Example"], url: "https://example.com", [field]: value }],
    })).toThrow(`items[0].${field} is not supported`)
  })
  it.each([
    "https://example.com/embed",
    { src: "https://example.com/embed" },
  ])("rejects removed iframe content at the loader boundary", (iframe) => {
    expect(() => validateFeedLoaderOutput({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        content: { text: "Preview", iframe },
      }],
    })).toThrow("items[0].content.iframe is not supported")
  })
  it("keeps all validated candidates for type-specific selection", () => {
    const items = Array.from({ length: 51 }, (_, index) => ({
      title: [`Item ${index + 1}`],
      url: `https://example.com/${index + 1}`,
    }))
    expect(validateFeedLoaderOutput({ items }).items).toEqual(items)
  })
  it("validates every item before limiting the result", () => {
    const items = Array.from({ length: 51 }, (_, index) => ({
      title: [index === 50 ? "" : `Item ${index + 1}`],
      url: `https://example.com/${index + 1}`,
    }))
    expect(() => validateFeedLoaderOutput({ items })).toThrow("items[50].title must be a non-empty title array")
  })
  it("rejects empty loader results", () => {
    expect(() => validateFeedLoaderOutput({ items: [] })).toThrow("Invalid Feed loader result: No Feed items. Refresh to try again.")
  })
  it("rejects loader configuration in execution output", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Example"], url: "https://example.com" }],
      annotation: "{{ item.author.name }}",
    })).toThrow("Feed loader output.annotation is not supported")
  })
  it("rejects invalid news items", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{ title: [""], url: "https://example.com" }],
    })).toThrow("items[0].title must be a non-empty title array")
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Example"], url: "https://example.com", publishedAt: Number.NaN }],
    })).toThrow("items[0].publishedAt must be a finite number")
  })
  it("rejects invalid semantic content", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        content: { text: "Text", html: "<p>Text</p>" },
      }],
    })).toThrow("content must contain only one of markdown, text, or html")
  })
  it("rejects source-controlled picture presentation", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        mark: { src: "https://example.com/avatar.png", radius: 999 },
      }],
    })).toThrow("items[0].mark.radius is not supported")
    expect(() => validateFeedLoaderOutput({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        content: {
          pictures: [{ src: "https://example.com/picture.png", href: "https://example.com" }],
        },
      }],
    })).toThrow("items[0].content.pictures[0] must be a non-empty string")
  })
  it("normalizes absent optional item fields after loading", () => {
    expect(validateFeedLoaderOutput({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        stats: { likes: 0, comments: undefined, stars: 12 },
        content: { text: undefined, pictures: [] },
        info: {
          author: {
            name: undefined,
          },
          featured: false,
          topic: "",
        },
      }],
    })).toEqual({
      items: [{
        title: ["Example"],
        url: "https://example.com",
        stats: { likes: 0, stars: 12 },
        info: {
          featured: false,
        },
      }],
    })
  })
  it("accepts omitted optional metadata values from custom loaders", () => {
    const result = {
      items: [{ title: ["Example"], url: "https://example.com" }],
      metadata: {
        title: [{ name: "Feed", icon: undefined, url: undefined }, "Example"],
        icon: undefined,
        type: undefined,
        url: undefined,
      },
    }
    expect(validateFeedLoaderOutput(result)).toEqual(result)
  })
  it("rejects invalid metadata", () => {
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Example"], url: "https://example.com" }],
      metadata: {
        title: [{ name: 42 }],
      },
    })).toThrow("metadata.title[0].name must be a non-empty string")
    expect(() => validateFeedLoaderOutput({
      items: [{ title: ["Example"], url: "https://example.com" }],
      metadata: {
        type: "auto",
      },
    } as unknown as FeedLoaderResult)).toThrow("metadata.type must be \"list\", \"ranking\" or \"timeline\"")
  })
  it.each(["author", "attributes", "icon"])("rejects the removed %s item shape", (field) => {
    expect(() => validateFeedLoaderOutput({ items: [{ title: ["Post"], url: "/post", [field]: {} }] })).toThrow(`${field} is not supported`)
  })
  it.each([NaN, Infinity, {}, []].map(value => ({ value })))("rejects invalid raw info values", ({ value }) => {
    expect(() => validateFeedLoaderOutput({ items: [{ title: ["Post"], url: "/post", info: { price: { value } } }] })).toThrow()
  })
})

it("normalizes plain-text collector titles and preserves structured title entities", () => {
  const entity = { id: "package:vue", name: "Vue", url: "/vue" }
  const result = validateFeedLoaderOutput({ items: [
    { title: "Plain title", url: "/plain" },
    { title: [entity, "3.6 released"], url: "/release" },
  ] })
  expect(result.items.map(item => item.title)).toEqual([["Plain title"], [entity, "3.6 released"]])
  expect(() => validateFeedLoaderOutput({ items: [{ title: [{ name: "Vue", text: "Wrong shape" }], url: "/release" }] })).toThrow("text is not supported")
  expect(() => validateFeedLoaderOutput({ items: [{ title: [], url: "/empty" }] })).toThrow("title must be a non-empty title array")
})
