import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { ResolvedRadarSuggestion, SourceDescriptor } from "@newsnext/sdk/models"
import { join } from "node:path"
import { getRadarPageQueryKey } from "@newsnext/application/radar/page-query"
import { encodeSourceResponse } from "@newsnext/sdk/source/local"
import { expect, it } from "vitest"
import { browser, fixture, write } from "./helpers.ts"

it("loads configuration Sources and resolves popup Radar through its issuing browser", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const sources = await daemon.application.app.action("source.list", {}) as SourceDescriptor[]
    expect(sources.map(source => source.id)).toEqual(["sample:user"])
    const pageReads: string[] = []
    const client = await browser(endpoint, "radar-browser", async (_method, params) => {
      const { request } = params as { request: { name: string, input: { pageQueries: RadarPageQuery[], url: string } } }
      expect(request.name).toBe("worker.radar")
      pageReads.push(request.input.url)
      return { pageSelections: Object.fromEntries(request.input.pageQueries.map(query => [getRadarPageQueryKey(query), "Profile title"])), pageParamValues: {} }
    })
    const other = await browser(endpoint, "another-browser", async () => {
      throw new Error("Radar must use the browser that opened the popup")
    })
    try {
      const popup = await client.peer.call("worker.popup", { tabId: 7, url: "https://example.com/users/example" }) as { url: string }
      const ticket = new URLSearchParams(new URL(popup.url).hash.slice(1)).get("ticket")
      const post = (path: string, body: unknown, token?: string) => fetch(`${daemon.web.url}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
      const auth = await (await post("/api/embed", { ticket })).json() as { token: string }
      const response = await post("/api/rpc", { method: "app.radar", params: {} }, auth.token)
      const value = await response.json() as { result: ResolvedRadarSuggestion[] }
      expect(response.status).toBe(200)
      expect(value.result).toEqual(expect.arrayContaining([expect.objectContaining({ sourceId: "sample:user", patch: expect.objectContaining({ params: { user: "example" }, metadata: expect.objectContaining({ title: "Profile title" }) }), source: expect.objectContaining({ id: "sample:user" }) })]))
      expect(pageReads).toEqual(["https://example.com/users/example"])
    } finally {
      client.peer.destroy()
      other.peer.destroy()
    }
  }, { setup: async root => write(join(root, "sources/sample.json"), {
    title: "Sample",
    color: "slate",
    sources: { user: {
      params: { user: { type: "text", title: "User", default: "" } },
      radar: [{ id: "user", match: { hosts: ["example.com"], paths: ["/users/:user"] }, patch: { params: { user: "{{ scope.path.user }}" }, metadata: { title: { select: "h1" } } } }],
      loader: { type: "rss", url: "https://example.com/feed" },
    } },
  }) })
}, 30000)

it("executes configured JavaScript Source callbacks through browser fetch", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const requests: string[] = []
    const client = await browser(endpoint, "source-browser", async (_method, params) => {
      const { request } = params as { request: { name: string, input: { url: string } } }
      expect(request.name).toBe("worker.fetch")
      requests.push(request.input.url)
      return encodeSourceResponse(new Response(JSON.stringify({ title: "Configured callback" }), { headers: { "Content-Type": "application/json" } }))
    })
    try {
      const result = await daemon.application.app.load("sample:feed")
      expect(result.result.items[0]).toMatchObject({ title: "Configured callback", url: "https://example.com/item" })
      expect(requests).toHaveLength(1)
      expect(requests[0]).toBe("https://example.com/feed?page=1")
    } finally {
      client.peer.destroy()
    }
  }, { setup: async root => write(join(root, "sources/sample.mjs"), `export default { title: "Sample", color: "slate", defaults: { capabilities: { network: ["example.com"] } }, sources: { feed: { loader: { type: "custom", load: async (_, ctx) => { const data = await ctx.fetch.get("https://example.com/feed?page=1").json(); return { items: [{ title: data.title, url: "https://example.com/item" }] }; } } } } }`) })
}, 30000)

it("replaces plugin Providers as a unit when a standalone override exists", async () => {
  await fixture(async ({ daemon }) => {
    const sources = await daemon.application.app.action("source.list", {}) as SourceDescriptor[]
    expect(sources.map(source => source.id)).toEqual(["sample:custom"])
  }, { setup: async (root) => {
    const loader = { type: "rss", url: "https://example.com/feed" }
    await write(join(root, "plugins/demo/plugin.json"), { name: "Demo" })
    await write(join(root, "plugins/demo/sources/sample.json"), { title: "Plugin", color: "slate", sources: { feed: { loader }, extra: { loader } } })
    await write(join(root, "sources/sample.json"), { title: "Standalone", color: "slate", sources: { custom: { loader } } })
  } })
}, 30000)
