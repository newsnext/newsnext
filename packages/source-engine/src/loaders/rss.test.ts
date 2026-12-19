import { Buffer } from "node:buffer"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { parseRss } from "../../test/runtime"
import { readLoaderBytes } from "./response"

describe("request response bytes", () => {
  it("stops and cancels an oversized stream without a declared length", async () => {
    let cancelled = false
    const chunk = new Uint8Array(1 << 20)
    const response = new Response(new ReadableStream({
      pull(controller) {
        controller.enqueue(chunk)
      },
      cancel() {
        cancelled = true
      },
    }))
    await expect(readLoaderBytes(response)).rejects.toThrow("Loader response exceeds 16 MiB")
    expect(cancelled).toBe(true)
    expect(response.body?.locked).toBe(false)
  })

  it("accepts exactly 16 MiB and preserves bytes across chunks", async () => {
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([255]))
        controller.enqueue(new Uint8Array((16 << 20) - 2))
        controller.enqueue(new Uint8Array([254]))
        controller.close()
      },
    }))
    const data = await readLoaderBytes(response)
    expect(data.byteLength).toBe(16 << 20)
    expect(data[0]).toBe(255)
    expect(data.at(-1)).toBe(254)
  })
})

describe("parseRss", () => {
  it("preserves numeric text, attributes and alternate Atom links", () => {
    expect(parseRss(`<feed xmlns="http://www.w3.org/2005/Atom">
      <title type="text"> 001 </title>
      <entry><title type="text"> 123 </title><link rel="self" href="https://example.com/api"/><link rel="alternate" href="https://example.com/post"/></entry>
    </feed>`)).toMatchObject({ metadata: { title: ["001"] }, items: [{ title: ["123"], url: "https://example.com/post" }] })
  })

  it.each(["utf16le", "latin1"] as const)("decodes XML bytes using their %s declaration", (encoding) => {
    const declaration = encoding === "utf16le" ? "UTF-16" : "ISO-8859-1"
    const xml = `<?xml version="1.0" encoding="${declaration}"?><rss><channel><item><title>Café</title><link>https://example.com/post</link></item></channel></rss>`
    const bytes = encoding === "utf16le" ? Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(xml, encoding)]) : Buffer.from(xml, encoding)
    expect(parseRss(bytes)?.items[0]?.title).toEqual(["Café"])
  })

  it("parses UTF-8 JSON Feed bytes", () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "News", items: [{ title: "新闻", url: "https://example.com/post" }] }))
    expect(parseRss(bytes)?.items[0]?.title).toEqual(["新闻"])
  })

  it("decodes XML link entities exactly once", () => {
    expect(parseRss("<rss><channel><item><title>Post</title><link>https://example.com/?value=&amp;notin;</link></item></channel></rss>")?.items[0]?.url).toBe("https://example.com/?value=&notin;")
  })

  it("rejects malformed XML without a lenient parser fallback", () => {
    expect(parseRss("<rss><channel><item></channel></rss>")).toBeUndefined()
  })

  it.each(["json", "atom"])("preserves every named author in %s entries", (type) => {
    const input = type === "json"
      ? JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title: "Feed", items: [{
          title: "Post",
          url: "https://example.com/post",
          authors: [{ name: "Alice", url: "/alice", avatar: "/alice.png" }, { name: "Bob", url: "/bob" }, { url: "/unnamed" }],
        }] })
      : "<feed><entry><title>Post</title><link href='https://example.com/post'/><author><name>Alice</name><uri>/alice</uri></author><author><name>Bob</name><uri>/bob</uri></author><author><uri>/unnamed</uri></author></entry></feed>"
    expect(parseRss(input)?.items[0]?.info?.author).toEqual([
      { name: "Alice", url: "/alice", ...(type === "json" ? { icon: "/alice.png" } : {}) },
      { name: "Bob", url: "/bob" },
    ])
  })
  it("extracts RSS channel metadata", () => {
    expect(parseRss(`
      <rss version="2.0">
        <channel>
          <title>阮一峰的网络日志</title>
          <description>Technology articles and notes</description>
          <link>https://www.ruanyifeng.com/blog/</link>
          <image>
            <url>/feed-icon.png</url>
          </image>
          <item>
            <title>Latest article</title>
            <link>https://www.ruanyifeng.com/blog/2026/07/example.html</link>
            <pubDate>Fri, 24 Jul 2026 08:12:16 +0800</pubDate>
          </item>
        </channel>
      </rss>
    `)).toEqual({
      items: [{
        title: ["Latest article"],
        url: "https://www.ruanyifeng.com/blog/2026/07/example.html",
        publishedAt: 1784851936000,
      }],
      metadata: { title: ["阮一峰的网络日志"], icon: "/feed-icon.png", url: "https://www.ruanyifeng.com/blog/", description: "Technology articles and notes" },
    })
  })
  it("extracts the Atom feed title", () => {
    expect(parseRss(`
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Example Atom Feed</title>
        <subtitle>Example Atom description</subtitle>
        <link rel="self" href="https://example.com/feed.xml" />
        <link rel="alternate" href="https://example.com/" />
        <entry>
          <title>Latest entry</title>
          <link href="https://example.com/entry" />
          <updated>2026-07-24T00:12:16Z</updated>
        </entry>
      </feed>
    `)).toMatchObject({
      items: [{
        title: ["Latest entry"],
        url: "https://example.com/entry",
        publishedAt: 1784851936000,
      }],
      metadata: { title: ["Example Atom Feed"], url: "https://example.com/", description: "Example Atom description" },
    })
  })
  it.each([undefined, "not a date"])("uses JSON Feed modification time when publication is %s", (published) => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Feed",
      items: [{
        title: "Entry",
        url: "https://example.com/entry",
        date_published: published,
        date_modified: "2026-07-24T00:12:16Z",
      }],
    }))?.items).toEqual([{
      title: ["Entry"],
      url: "https://example.com/entry",
      publishedAt: 1784851936000,
    }])
  })
  it("decodes HTML entities preserved inside XML CDATA", () => {
    expect(parseRss(`
      <rss version="2.0">
        <channel>
          <title><![CDATA[AI &amp; Technology]]></title>
          <description><![CDATA[News about &quot;AI&quot;]]></description>
          <item>
            <title><![CDATA[Launch &quot;Project Star&quot;]]></title>
            <link>https://example.com/project-star</link>
          </item>
        </channel>
      </rss>
    `)).toEqual({
      items: [{
        title: ["Launch \"Project Star\""],
        url: "https://example.com/project-star",
      }],
      metadata: { title: ["AI & Technology"], description: "News about \"AI\"" },
    })
  })
  it("converts RSS description content to Markdown", () => {
    expect(parseRss(`
      <rss version="2.0">
        <channel>
          <title>Example Feed</title>
          <item>
            <title>HTML article</title>
            <link>https://example.com/html-article</link>
            <description><![CDATA[<p>Hello <strong>from RSS</strong>.</p>]]></description>
          </item>
        </channel>
      </rss>
    `)?.items).toEqual([{
      title: ["HTML article"],
      url: "https://example.com/html-article",
      content: { markdown: "Hello **from RSS**." },
    }])
  })
  it("uses publication time when both publication and update times exist", () => {
    expect(parseRss(`
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Newer publication</title>
          <link href="https://example.com/newer" />
          <published>2026-07-24T00:00:00Z</published>
          <updated>2026-07-25T00:00:00Z</updated>
        </entry>
        <entry>
          <title>Older publication</title>
          <link href="https://example.com/older" />
          <published>2026-07-23T00:00:00Z</published>
          <updated>2026-07-26T00:00:00Z</updated>
        </entry>
      </feed>
    `)?.items).toEqual([
      {
        title: ["Newer publication"],
        url: "https://example.com/newer",
        publishedAt: 1784851200000,
      },
      {
        title: ["Older publication"],
        url: "https://example.com/older",
        publishedAt: 1784764800000,
      },
    ])
  })
  it("reorders update-sorted feeds by publication time", () => {
    expect(parseRss(`
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Recently updated</title>
          <link href="https://example.com/recently-updated" />
          <published>2026-07-23T00:00:00Z</published>
          <updated>2026-07-26T00:00:00Z</updated>
        </entry>
        <entry>
          <title>Previously updated</title>
          <link href="https://example.com/previously-updated" />
          <published>2026-07-24T00:00:00Z</published>
          <updated>2026-07-25T00:00:00Z</updated>
        </entry>
      </feed>
    `)?.items).toEqual([
      {
        title: ["Previously updated"],
        url: "https://example.com/previously-updated",
        publishedAt: 1784851200000,
      },
      {
        title: ["Recently updated"],
        url: "https://example.com/recently-updated",
        publishedAt: 1784764800000,
      },
    ])
  })
  it("retains timestamps when feed order expresses a different ranking", () => {
    expect(parseRss(`
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>First ranked entry</title>
          <link href="https://example.com/first" />
          <published>2026-07-23T00:00:00Z</published>
          <updated>2026-07-25T00:00:00Z</updated>
        </entry>
        <entry>
          <title>Second ranked entry</title>
          <link href="https://example.com/second" />
          <published>2026-07-24T00:00:00Z</published>
          <updated>2026-07-26T00:00:00Z</updated>
        </entry>
      </feed>
    `)?.items).toEqual([
      {
        title: ["First ranked entry"],
        url: "https://example.com/first",
        publishedAt: 1784764800000,
      },
      {
        title: ["Second ranked entry"],
        url: "https://example.com/second",
        publishedAt: 1784851200000,
      },
    ])
  })
  it.each([
    ["descending updates", [30, 20, 10], ["Second", "Third", "First"]],
    ["equal updates", [30, 30, 30], ["Second", "Third", "First"]],
    ["unordered updates", [20, 30, 10], ["First", "Second", "Third"]],
    ["missing updates", [30, undefined, 10], ["First", "Second", "Third"]],
    ["invalid updates", [30, "invalid", 10], ["First", "Second", "Third"]],
  ])("handles JSON Feed %s", (_description, updates, expected) => {
    const items = [
      { title: "First", publication: 1 },
      { title: "Second", publication: 3 },
      { title: "Third", publication: 3 },
    ].map(({ title, publication }, index) => {
      const update = updates[index]
      return {
        title,
        url: `https://example.com/${title}`,
        date_published: new Date(publication * 1000).toISOString(),
        date_modified: typeof update === "number" ? new Date(update * 1000).toISOString() : update,
      }
    })
    const result = parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Feed",
      items,
    }))
    expect(result?.items.map(item => feedText(item.title))).toEqual(expected)
    expect(result?.items.every(item => !("updatedAt" in item))).toBe(true)
  })
  it("uses update time as publication time for undated entries when sorting", () => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Feed",
      items: [{
        title: "Older publication",
        url: "https://example.com/older",
        date_published: "2026-07-23T00:00:00Z",
        date_modified: "2026-07-26T00:00:00Z",
      }, {
        title: "Update only",
        url: "https://example.com/update-only",
        date_modified: "2026-07-25T00:00:00Z",
      }],
    }))?.items).toEqual([{
      title: ["Update only"],
      url: "https://example.com/update-only",
      publishedAt: 1784937600000,
    }, {
      title: ["Older publication"],
      url: "https://example.com/older",
      publishedAt: 1784764800000,
    }])
  })
  it("filters invalid entries and omits invalid timestamps", () => {
    expect(parseRss(`
      <rss version="2.0">
        <channel>
          <item>
            <title>Valid article</title>
            <link>https://example.com/valid</link>
            <pubDate>not a date</pubDate>
          </item>
          <item>
            <title>Missing link</title>
          </item>
        </channel>
      </rss>
    `)?.items).toEqual([{
      title: ["Valid article"],
      url: "https://example.com/valid",
    }])
  })
  it("uses the feed home and guid when an RSS item has no link", () => {
    expect(parseRss(`
      <rss version="2.0">
        <channel>
          <link>https://example.com/news</link>
          <item>
            <title>Linkless flash</title>
            <link />
            <guid isPermaLink="false">flash:index:123</guid>
          </item>
          <item>
            <title>Linkless item without a guid</title>
          </item>
        </channel>
      </rss>
    `)?.items).toEqual([
      {
        id: "flash:index:123",
        title: ["Linkless flash"],
        url: "https://example.com/news#guid=flash%3Aindex%3A123",
      },
      {
        title: ["Linkless item without a guid"],
        url: "https://example.com/news",
      },
    ])
  })
  it("extracts JSON Feed metadata, authors, and publication timestamps", () => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Example JSON Feed",
      description: "Example description",
      home_page_url: "https://example.com/",
      icon: "/icon.png",
      items: [{
        id: "1",
        url: "https://example.com/newer",
        title: "Newer item",
        date_published: "2026-07-24T00:00:00Z",
        date_modified: "2026-07-26T00:00:00Z",
        authors: [{ name: "Ada", avatar: "/ada.png" }],
      }, {
        id: "2",
        external_url: "https://example.com/older",
        title: "Older item",
        date_published: "2026-07-23T00:00:00Z",
      }],
    }))).toEqual({
      items: [{
        id: "1",
        title: ["Newer item"],
        url: "https://example.com/newer",
        publishedAt: 1784851200000,
        info: {
          author: [{
            name: "Ada",
            icon: "/ada.png",
          }],
        },
      }, {
        id: "2",
        title: ["Older item"],
        url: "https://example.com/older",
        publishedAt: 1784764800000,
      }],
      metadata: { title: ["Example JSON Feed"], icon: "/icon.png", url: "https://example.com/", description: "Example description" },
    })
  })
  it("keeps an untitled JSON Feed post in the title once and accepts an HTTP item id as its URL", () => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1",
      title: "Example JSON Feed",
      items: [{
        id: "https://example.com/text",
        content_text: `  ${"word ".repeat(60)}  `,
      }, {
        id: "2",
        url: "https://example.com/html",
        content_html: "<p>Hello <strong>from HTML</strong></p>",
      }],
    }))?.items).toEqual([{
      id: "https://example.com/text",
      title: ["word ".repeat(60).trim()],
      url: "https://example.com/text",
    }, {
      id: "2",
      title: ["Hello from HTML"],
      url: "https://example.com/html",
      content: { markdown: "Hello **from HTML**" },
    }])
  })
  it("keeps distinct bodies and pictures without copying the title into content", () => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Feed",
      items: [
        { url: "/one", title: "One", content_text: "One", image: "/photo" },
        { url: "/two", summary: "Two", content_text: "Two paragraphs\n\nMore" },
        { url: "/three", title: "Three", summary: "A separate summary" },
        { url: "/four", content_html: "<p>Four</p>", image: "/picture" },
      ],
    }))?.items).toEqual([
      { url: "/one", title: ["One"], content: { pictures: "/photo" } },
      { url: "/two", title: ["Two"], content: { text: "Two paragraphs\n\nMore" } },
      { url: "/three", title: ["Three"], content: { text: "A separate summary" } },
      { url: "/four", title: ["Four"], content: { pictures: "/picture" } },
    ])
    expect(parseRss("<rss><channel><item><title>Same</title><link>/post</link><description>Same</description></item></channel></rss>")?.items)
      .toEqual([{ title: ["Same"], url: "/post" }])
  })
  it("rejects unsupported JSON versions and uses the JSON Feed home as a fallback URL", () => {
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/2",
      title: "Future feed",
      items: [],
    }))).toBeUndefined()
    expect(parseRss(JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: "Example feed",
      home_page_url: "https://example.com/",
      items: [
        { id: "urn:uuid:1", title: "No item URL" },
        { id: "2", url: "https://example.com/valid", summary: "Valid item" },
      ],
    }))?.items).toEqual([
      {
        id: "urn:uuid:1",
        title: ["No item URL"],
        url: "https://example.com/#guid=urn%3Auuid%3A1",
      },
      {
        id: "2",
        title: ["Valid item"],
        url: "https://example.com/valid",
      },
    ])
  })
})
