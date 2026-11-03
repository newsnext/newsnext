import { join } from "node:path"
import { expect, it } from "vitest"
import { encodeFeedResponse } from "../src/source/local/index"
import { browser, fixture, write } from "./helpers"

it("discovers RSS, counts unique feeds in the badge and creates a readable RSS card", async () => {
  await fixture(async ({ daemon, endpoint }) => {
    const feedRequests: string[] = []
    const client = await browser(endpoint, "rss-browser", async (_method, params) => {
      const { request } = params as { request: { name: string, input: { url: string, discoverFeeds?: boolean } } }
      if (request.name === "browser.radar") {
        expect(request.input.discoverFeeds).toBe(true)
        return { pageSelections: {}, pageParamValues: {}, pageFeeds: [{ url: "https://example.com/feed", title: "Native feed" }, { url: "https://example.com/feed#duplicate" }] }
      }
      expect(request.name).toBe("browser.fetch")
      feedRequests.push(request.input.url)
      return encodeFeedResponse(new Response("<rss version=\"2.0\"><channel><title>Loaded feed</title><link>https://example.com</link><item><title>First</title><link>https://example.com/first</link></item></channel></rss>", { headers: { "Content-Type": "application/rss+xml" } }))
    })
    try {
      const context = { tabId: 7, url: "https://example.com/blog" }
      const suggestions = await daemon.application.app.radar("rss-browser", context)
      expect(suggestions).toHaveLength(1)
      expect(suggestions[0]).toMatchObject({ kind: "rss", feedId: "rss:feed", patch: { params: { url: "https://example.com/feed" }, metadata: { title: ["Native feed"] } } })
      const badge = await client.peer.call("browser.badge", { ...context, pageFeeds: [{ url: "https://example.com/feed" }, { url: "https://example.com/feed#duplicate" }] })
      expect(badge).toEqual({ count: 1 })
      const boards = await daemon.application.app.action("board.list", {}) as { id: string }[]
      const suggestion = suggestions[0]!
      const { cardId } = await daemon.application.app.action("liveCard.create", { boardId: boards[0]!.id, feedId: suggestion.feedId, initialMetadata: suggestion.patch.metadata, patch: { params: suggestion.patch.params } }) as { cardId: string }
      const loaded = await daemon.application.app.loadCard(cardId)
      expect(loaded.snapshot.result.items[0]?.title).toEqual(["First"])
      expect(feedRequests).toEqual(["https://example.com/feed"])
    } finally {
      client.peer.destroy()
    }
  }, { setup: root => write(join(root, "sources/rss.json"), {
    title: "RSS",
    color: "orange",
    feeds: { feed: {
      params: { url: { type: "url", title: "Feed URL", default: "https://example.com/feed" } },
      capabilities: { network: ["*"] },
      loader: { type: "rss", url: "{{ scope.params.url }}" },
    } },
  }) })
})
