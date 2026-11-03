import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { RadarWindowConnection } from "@newsnext/application/radar/window"
import type { FeedDescriptor, LiveCard, ResolvedRadarSuggestion } from "@newsnext/sdk/models"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { getRadarPageQueryKey } from "@newsnext/application/radar/page-query"
import { expect, it } from "vitest"
import { startDaemon } from "../src/daemon.ts"
import { encodeFeedResponse } from "../src/source/local/index"
import { browser, eventually, fixture, write } from "./helpers.ts"

it("loads configuration Feeds and resolves Radar through its issuing browser", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const sources = await daemon.application.app.action("feed.list", {}) as FeedDescriptor[]
    expect(sources.map(source => source.id)).toEqual(["sample:user"])
    const platforms = await daemon.application.app.action("source.list", {}) as unknown[]
    expect(platforms).toEqual([{ ...sources[0]!.source, id: "sample", feeds: sources }])
    expect(await daemon.application.app.action("source.get", { sourceId: "sample" })).toEqual(platforms[0])
    expect(await daemon.application.app.action("feed.get", { feedId: "sample:user" })).toEqual(sources[0])
    for (const [feedId, code] of [["invalid", "INVALID_FORMAT"], ["missing:user", "SOURCE_NOT_FOUND"], ["sample:missing", "FEED_NOT_FOUND"]]) {
      await expect(daemon.application.app.action("feed.get", { feedId })).rejects.toMatchObject({ code })
    }
    const pageReads: string[] = []
    const client = await browser(endpoint, "radar-browser", async (_method, params) => {
      const { request } = params as { request: { name: string, input: { pageQueries: RadarPageQuery[], url: string } } }
      expect(request.name).toBe("browser.radar")
      pageReads.push(request.input.url)
      return { pageSelections: Object.fromEntries(request.input.pageQueries.map(query => [getRadarPageQueryKey(query), "Profile title"])), pageParamValues: {} }
    })
    const other = await browser(endpoint, "another-browser", async () => {
      throw new Error("Radar must use the browser that opened Radar")
    })
    try {
      let connection: RadarWindowConnection | undefined
      daemon.application.app.openRadar = async (context) => {
        connection = daemon.web.connectRadar(context)
      }
      expect(await client.peer.call("browser.badge", { tabId: 7, url: "https://example.com/users/example" })).toEqual({ count: 1 })
      await client.peer.call("browser.openRadar", { tabId: 7, url: "https://example.com/users/example" })
      const radar = connection!
      const post = (path: string, body: unknown, token?: string) => fetch(`${daemon.web.url}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Origin": "mygo://localhost", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
      const response = await post("/api/rpc", { method: "app.radar", params: {} }, radar.token)
      const value = await response.json() as { result: ResolvedRadarSuggestion[] }
      expect(response.status).toBe(200)
      expect(value.result).toEqual(expect.arrayContaining([expect.objectContaining({ feedId: "sample:user", patch: expect.objectContaining({ params: { user: "example" }, metadata: expect.objectContaining({ title: [{ name: "Profile title" }] }) }), feed: expect.objectContaining({ id: "sample:user" }) })]))
      expect(pageReads).toEqual(["https://example.com/users/example"])
      const boards = await daemon.application.app.action("board.list", {}) as { id: string }[]
      const suggestion = value.result[0]!
      const createdResponse = await post("/api/rpc", {
        method: "app.action",
        params: { name: "liveCard.create", input: {
          boardId: boards[0]!.id,
          feedId: suggestion.feedId,
          initialMetadata: suggestion.patch.metadata,
          patch: { params: suggestion.patch.params },
        } },
      }, radar.token)
      expect(createdResponse.status).toBe(200)
      const created = (await createdResponse.json() as { result: { cardId: string, liveCard: LiveCard } }).result
      expect(created.liveCard).toMatchObject({
        historyScopeId: "daemon",
        initialMetadata: { title: [{ name: "Profile title" }] },
        patch: { params: { user: "example" } },
      })
      expect(created.liveCard.patch.metadata).toBeUndefined()
      const persisted = JSON.parse(await readFile(join(root, "workspace.json"), "utf8"))
      expect(persisted.data.liveCards[created.cardId].initialMetadata).toEqual(suggestion.patch.metadata)
      const overridden = await daemon.application.app.action("liveCard.configure", { cardId: created.cardId, patch: { metadata: { title: ["My feed"], badge: "https://example.com/custom.png" } } }) as LiveCard
      expect(overridden.initialMetadata).toEqual(suggestion.patch.metadata)
      expect(overridden.patch.metadata).toEqual({ title: ["My feed"], badge: "https://example.com/custom.png" })
    } finally {
      client.peer.destroy()
      other.peer.destroy()
    }
  }, { desktopToken: "desktop-session", setup: async root => write(join(root, "sources/sample.json"), {
    title: "Sample",
    color: "slate",
    feeds: { user: {
      params: { user: { type: "text", title: "User", default: "" } },
      radar: [{ id: "user", match: { hosts: ["example.com"], paths: ["/users/:user"] }, patch: { params: { user: "{{ scope.path.user }}" }, metadata: { title: [{ name: { select: "h1" } }] } } }],
      loader: { type: "rss", url: "https://example.com/feed" },
    } },
  }) })
}, 30000)

it("executes configured JavaScript Feed callbacks through browser fetch", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const requests: string[] = []
    const client = await browser(endpoint, "source-browser", async (_method, params) => {
      const { request } = params as { request: { name: string, input: { url: string } } }
      expect(request.name).toBe("browser.fetch")
      requests.push(request.input.url)
      return encodeFeedResponse(new Response(JSON.stringify({ title: "Configured callback" }), { headers: { "Content-Type": "application/json" } }))
    })
    try {
      const result = await daemon.application.app.load("sample:feed")
      expect(result.result.items[0]).toMatchObject({ title: ["Configured callback"], url: "https://example.com/item" })
      expect(result.result.metadata).toEqual({ title: [{ name: "Alice" }, "Latest"] })
      expect(result.result.items[0]?.info).toEqual({ author: { name: "Reposted author" } })
      expect(requests).toHaveLength(1)
      expect(requests[0]).toBe("https://example.com/feed?page=1")
      const app = daemon.application.app
      const boards = await app.action("board.list", {}) as { id: string }[]
      const { cardId } = await app.action("liveCard.create", { boardId: boards[0]!.id, feedId: "sample:feed", initialMetadata: { title: [{ name: "Radar owner" }] }, patch: {} }) as { cardId: string }
      const loaded = await app.loadCard(cardId)
      expect((await app.readCardSnapshot(cardId)).snapshot).toEqual(loaded.snapshot)
      const refreshed = await app.loadCard(cardId)
      expect(refreshed.snapshot.result.items[0]?.info).toEqual({ author: { name: "Reposted author" } })
      expect((await app.readCardSnapshot(cardId)).snapshot).toEqual(refreshed.snapshot)
      expect((await app.action("liveCard.get", { cardId }) as LiveCard).initialMetadata).toEqual({ title: [{ name: "Radar owner" }] })
      expect(requests).toHaveLength(1)
    } finally {
      client.peer.destroy()
    }
  }, { setup: async root => write(join(root, "sources/sample.mjs"), `export default { title: "Sample", color: "slate", defaults: { capabilities: { network: ["example.com"] } }, feeds: { feed: { loader: { type: "custom", load: async (_, ctx) => { const data = await ctx.fetch.get("https://example.com/feed?page=1").json(); return { metadata: { title: [{ name: "Alice" }, "Latest"] }, items: [{ title: data.title, url: "https://example.com/item", info: { author: { name: "Reposted author" } } }] }; } } } } }`) })
}, 30000)

it("replaces plugin Sources as a unit when a standalone override exists", async () => {
  await fixture(async ({ daemon }) => {
    const sources = await daemon.application.app.action("feed.list", {}) as FeedDescriptor[]
    expect(sources.map(source => source.id)).toEqual(["sample:custom"])
  }, { setup: async (root) => {
    const loader = { type: "rss", url: "https://example.com/feed" }
    await write(join(root, "plugins/demo/plugin.json"), { name: "Demo" })
    await write(join(root, "plugins/demo/sources/sample.json"), { title: "Plugin", color: "slate", feeds: { feed: { loader }, extra: { loader } } })
    await write(join(root, "sources/sample.json"), { title: "Standalone", color: "slate", feeds: { custom: { loader } } })
  } })
}, 30000)

it("uses one selected browser for Radar and cards, preserving selection and history across restart", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const app = daemon.application.app
    const requests: string[] = []
    const connect = (id: string) => browser(endpoint, id, async (_method, params) => {
      const { request } = params as { request: { name: string } }
      requests.push(`${id}:${request.name}`)
      if (request.name === "browser.secrets") return { token: id }
      if (request.name === "browser.fetch")
        return encodeFeedResponse(new Response(JSON.stringify({ title: id }), { headers: { "Content-Type": "application/json" } }))
      throw new Error(`Unexpected operation ${request.name}`)
    })
    const one = await connect("one")
    const two = await connect("two")
    try {
      const boards = await app.action("board.list", {}) as { id: string }[]
      const open = async (client: typeof one) => {
        let connection: RadarWindowConnection | undefined
        app.openRadar = async (context) => {
          connection = daemon.web.connectRadar(context)
        }
        await client.peer.call("browser.openRadar", { tabId: 1, url: "https://example.com/" })
        return connection!.token
      }
      const action = async <T>(token: string, name: string, input: unknown): Promise<T> => {
        const response = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", "Origin": "mygo://localhost", "Authorization": `Bearer ${token}` }, body: JSON.stringify({ method: "app.action", params: { name, input } }) })
        const frame = await response.json() as { result: T, error?: unknown }
        expect(frame.error).toBeUndefined()
        expect(response.status).toBe(200)
        return frame.result
      }
      const tokenOne = await open(one)
      const preview = (token: string) => action<{ result: { items: { title: string[] }[] } }>(token, "feed.load", { feedId: "session:feed" })
      expect((await preview(tokenOne)).result.items[0]!.title).toEqual(["one:one"])
      const create = (token: string) => action<{ cardId: string }>(token, "liveCard.create", { boardId: boards[0]!.id, feedId: "session:feed", patch: {} })
      const first = await create(tokenOne)
      const tokenTwo = await open(two)
      expect((await preview(tokenTwo)).result.items[0]!.title).toEqual(["one:one"])
      const second = await create(tokenTwo)
      expect(app.card(first.cardId).historyScopeId).toBe("daemon")
      expect(app.card(second.cardId).historyScopeId).toBe("daemon")
      // Radar ownership controls page inspection, not the selected Feed environment.
      await app.call("app.selectBrowser", { browserId: "two" })
      const loaded = await action<{ snapshot: { result: { items: { title: string[] }[] } } }>(tokenTwo, "liveCard.load", { cardId: first.cardId })
      expect(loaded.snapshot.result.items[0]!.title).toEqual(["two:two"])
      await eventually(async () => (await daemon.database.datasetCounts()).length === 1)
      expect((await daemon.database.datasetCounts()).map(row => row.historyScopeId)).toEqual(["daemon"])
      const stored = JSON.parse(await readFile(join(root, "workspace.json"), "utf8")) as { data: { liveCards: Record<string, { historyScopeId: string }> } }
      expect(stored.data.liveCards[first.cardId]!.historyScopeId).toBe("daemon")
      expect(stored.data.liveCards[second.cardId]!.historyScopeId).toBe("daemon")
      two.peer.destroy()
      await eventually(() => !daemon.application.browsers.clients.has("two"))
      await app.call("app.invalidateFeedRequests", {})
      await eventually(() => daemon.application.browsers.status().selectedBrowserId === "one")
      const fallback = await app.loadCard(first.cardId)
      expect(fallback.snapshot.result.items[0]!.title).toEqual(["one:one"])
      await daemon.close()
      const restarted = await startDaemon({ database: daemon.application.config.database, root, endpoint })
      try {
        expect(restarted.application.app.card(first.cardId).historyScopeId).toBe("daemon")
        expect(restarted.application.browsers.status().selectedBrowserId).toBe("one")
        const reconnected = await connect("two")
        try {
          await restarted.application.app.call("app.invalidateFeedRequests", {})
          const response = await restarted.application.app.loadCard(first.cardId)
          expect(response.snapshot.result.items[0]!.title).toEqual(["two:two"])
        } finally {
          reconnected.peer.destroy()
        }
      } finally {
        await restarted.close()
      }
    } finally {
      one.peer.destroy()
      two.peer.destroy()
    }
  }, { desktopToken: "desktop-session", setup: async root => write(join(root, "sources/session.mjs"), `export default { title: "Session", color: "slate", defaults: { capabilities: { network: ["example.com"] }, secrets: [{ type: "cookie", key: "token", origin: "https://example.com", itemKey: "token" }] }, feeds: { feed: { loader: { type: "custom", load: async (_, ctx) => { const data = await ctx.fetch.get("https://example.com/feed").json(); return { items: [{ title: data.title + ":" + ctx.secrets.token, url: "https://example.com/item" }] }; } } } } }`) })
}, 30000)

it("allows local Feed callbacks to replace browser fetch with native fetch", async () => {
  await fixture(async ({ daemon }) => {
    const response = await daemon.application.app.load("native:feed")
    expect(response.result.items[0]!.title).toEqual(["Native fetch"])
    expect(daemon.application.browsers.clients.size).toBe(0)
  }, { setup: async root => write(join(root, "sources/native.mjs"), `export default { title: "Native", color: "slate", feeds: { feed: { loader: { type: "custom", load: async (_, ctx) => { const fetch = ctx.fetch.extend({ fetch: globalThis.fetch }); const data = await fetch.get('data:application/json,%7B%22title%22%3A%22Native%20fetch%22%7D').json(); return { items: [{ title: data.title, url: "https://example.com/item" }] }; } } } } }`) })
}, 30000)

it("isolates executable Feed catalogs between daemon instances", async () => {
  const setup = (title: string) => async (root: string) => write(join(root, "sources/sample.mjs"), `export default {
    title: ${JSON.stringify(title)}, color: "slate", feeds: { feed: { metadata: { title: [{ name: ${JSON.stringify(title)} }] },
      loader: { type: "custom", load: async () => ({ items: [{ title: ${JSON.stringify(title)}, url: "https://example.com/item" }] }) }
    } }
  }`)
  await fixture(async ({ daemon: first }) => {
    await fixture(async ({ daemon: second }) => {
      expect(await first.application.app.action("feed.get", { feedId: "sample:feed" })).toMatchObject({ metadata: { title: [{ name: "First" }] } })
      expect(await second.application.app.action("feed.get", { feedId: "sample:feed" })).toMatchObject({ metadata: { title: [{ name: "Second" }] } })
    }, { setup: setup("Second") })
    expect(await first.application.app.action("feed.get", { feedId: "sample:feed" })).toMatchObject({ metadata: { title: [{ name: "First" }] } })
    expect((await first.application.app.load("sample:feed")).result.items[0]).toMatchObject({ title: ["First"] })
  }, { setup: setup("First") })
})

it("preserves Feed login and lookup errors through SDK calls", async () => {
  await fixture(async ({ endpoint }) => {
    const { rpcCall } = await import("../src/ipc.ts")
    await expect(rpcCall(endpoint, "actions.execute", { name: "feed.load", input: { feedId: "login:feed" } }))
      .rejects
      .toMatchObject({ code: "FEED_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
    await expect(rpcCall(endpoint, "actions.execute", { name: "feed.get", input: { feedId: "login:missing" } }))
      .rejects
      .toMatchObject({ code: "FEED_NOT_FOUND" })
  }, { setup: async root => write(join(root, "sources/login.mjs"), `
    import { FeedLoginRequiredError } from '@newsnext/sdk/source';
    export default { title: 'Login', color: 'slate', feeds: { feed: {
      loader: { type: 'custom', load: async () => { throw new FeedLoginRequiredError('https://example.com/login'); } }
    } } };
  `) })
})

it("cancels local Feed callbacks and permits a fresh execution afterwards", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    let requests = 0
    let release: (() => void) | undefined
    const response = () => encodeFeedResponse(new Response(JSON.stringify({ title: "Recovered" })))
    const client = await browser(endpoint, "cancel-browser", async () => {
      requests++
      if (requests === 1) {
        return new Promise((resolve) => {
          release = async () => resolve(await response())
        })
      }
      return response()
    })
    try {
      const controller = new AbortController()
      const pending = daemon.application.app.load("cancel:feed", {}, undefined, controller.signal)
      const rejected = expect(pending).rejects.toThrow("Cancelled Feed")
      await eventually(() => requests === 1)
      controller.abort(new Error("Cancelled Feed"))
      await rejected
      release?.()
      expect((await daemon.application.app.load("cancel:feed")).result.items[0]).toMatchObject({ title: ["Recovered"] })
      expect(requests).toBe(2)
    } finally {
      release?.()
      client.peer.destroy()
    }
  }, { setup: async root => write(join(root, "sources/cancel.mjs"), `export default {
    title: 'Cancel', color: 'slate', defaults: { capabilities: { network: ['example.com'] } }, feeds: { feed: {
      loader: { type: 'custom', load: async (_, ctx) => { const data = await ctx.fetch.get('https://example.com/feed').json(); return { items: [{ title: data.title, url: 'https://example.com/item' }] }; } }
    } }
  };`) })
})
