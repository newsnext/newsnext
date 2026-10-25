import type { FeedLoaderResult } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import { parseFeedBaseUrl, resolveFeedLoaderResultUrls, resolveFeedMetadataUrls, resolveFeedUrl } from "./base-url"

describe("source base URL", () => {
  it("accepts absolute HTTP(S) URLs and rejects unsafe bases", () => {
    expect(parseFeedBaseUrl("https://example.com/news/", "test.baseUrl"))
      .toBe("https://example.com/news/")
    expect(() => parseFeedBaseUrl("/news", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL")
    expect(() => parseFeedBaseUrl("file:///news", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL without credentials")
    expect(() => parseFeedBaseUrl("https://user:secret@example.com", "test.baseUrl"))
      .toThrow("test.baseUrl must be an absolute HTTP(S) URL without credentials")
  })
  it("uses standard URL resolution semantics", () => {
    expect(resolveFeedUrl("items", "https://example.com/news/"))
      .toBe("https://example.com/news/items")
    expect(resolveFeedUrl("/items", "https://example.com/news/"))
      .toBe("https://example.com/items")
    expect(resolveFeedUrl("https://cdn.example.com/items", "https://example.com/"))
      .toBe("https://cdn.example.com/items")
    expect(resolveFeedUrl("/items", undefined)).toBe("/items")
  })
  it("resolves source and loader metadata URLs", () => {
    expect(resolveFeedMetadataUrls({
      title: [{ name: "Latest", url: "/latest" }],
      url: "/latest",
      info: {
        feed: {
          name: "Feed",
          icon: "/badge.png",
        },
      },
    }, "https://example.com/")).toEqual({
      url: "https://example.com/latest",
      title: [{ name: "Latest", url: "https://example.com/latest" }],
      info: {
        feed: {
          name: "Feed",
          icon: "https://example.com/badge.png",
        },
      },
    })
    const output: FeedLoaderResult = {
      items: [],
      metadata: {
        title: [{ name: "Feed", icon: "/account.png", url: "/account" }, "Account"],
        icon: "/account.png",
        url: "/account",
      },
    }
    expect(resolveFeedLoaderResultUrls(output, "https://example.com/")).toEqual({
      items: [],
      metadata: {
        title: [{ name: "Feed", icon: "https://example.com/account.png", url: "https://example.com/account" }, "Account"],
        icon: "https://example.com/account.png",
        url: "https://example.com/account",
      },
    })
  })
  it("resolves every URL-bearing news item field", () => {
    const output = resolveFeedLoaderResultUrls({
      items: [{
        title: ["Item"],
        url: "/item",
        mark: { src: "/mark.png", label: "Hot" },
        content: {
          text: "Preview",
          pictures: [
            "/preview.png",
            "/preview-2.png",
          ],
        },
        info: {
          author: {
            name: "Author",
            url: "/authors/author",
          },
          feed: {
            name: "Feed",
            icon: "/icon.png",
            url: "/source",
          },
        },
      }],
    }, "https://example.com/")
    expect(output.items[0]).toMatchObject({
      url: "https://example.com/item",
      info: {
        author: {
          name: "Author",
          url: "https://example.com/authors/author",
        },
        feed: {
          name: "Feed",
          icon: "https://example.com/icon.png",
          url: "https://example.com/source",
        },
      },
      mark: {
        src: "https://example.com/mark.png",
      },
      content: {
        pictures: [
          "https://example.com/preview.png",
          "https://example.com/preview-2.png",
        ],
      },
    })
  })
})
