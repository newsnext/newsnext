import type { RadarPageQuery } from "@newsnext/application/radar/page-query"
import type { ResolvedRadarSuggestion, SourceDescriptor } from "@newsnext/sdk/models"
import { join } from "node:path"
import { getRadarPageQueryKey } from "@newsnext/application/radar/page-query"
import { encodeSourceResponse } from "@newsnext/sdk/source/local"
import { expect, it } from "vitest"
import { browser, fixture, workspace, write } from "./helpers.ts"

it("loads the complete bundled registry and resolves popup Radar through its issuing browser", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const sources = await daemon.application.app.action("source.list", {}) as SourceDescriptor[]
    expect(sources).toHaveLength(71)
    expect(new Set(sources.map(source => source.id.split(":")[0])).size).toBe(19)
    expect(sources.some(source => source.id === "zhihu:column")).toBe(true)
    const pageReads: string[] = []
    const client = await browser(endpoint, "radar-browser", workspace(), async (_method, params) => {
      const { request } = params as { request: { name: string, input: { pageQueries: RadarPageQuery[], url: string } } }
      expect(request.name).toBe("worker.radar")
      pageReads.push(request.input.url)
      return { pageSelections: Object.fromEntries(request.input.pageQueries.map(query => [getRadarPageQueryKey(query), "Column title"])), pageParamValues: {} }
    })
    const other = await browser(endpoint, "another-browser", workspace(), async () => {
      throw new Error("Radar must use the browser that opened the popup")
    })
    try {
      const popup = await client.peer.call("worker.popup", { tabId: 7, url: "https://www.zhihu.com/column/example" }) as { url: string }
      const ticket = new URLSearchParams(new URL(popup.url).hash.slice(1)).get("ticket")
      const post = (path: string, body: unknown, token?: string) => fetch(`${daemon.web.url}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
      const auth = await (await post("/api/embed", { ticket })).json() as { token: string }
      const response = await post("/api/rpc", { method: "app.radar", params: {} }, auth.token)
      const value = await response.json() as { result: ResolvedRadarSuggestion[] }
      expect(response.status).toBe(200)
      expect(value.result).toEqual(expect.arrayContaining([expect.objectContaining({ sourceId: "zhihu:column", patch: expect.objectContaining({ params: { columnId: "example" }, metadata: expect.objectContaining({ title: "Column title" }) }), source: expect.objectContaining({ id: "zhihu:column" }) })]))
      expect(pageReads).toEqual(["https://www.zhihu.com/column/example"])
      for (const [url, sourceId] of [["https://github.com/egoist/mygo/issues", "github:issues"], ["https://github.com/trending", "github:trending"], ["https://github.com/egoist/mygo/releases", "github:releases"]]) {
        const popup = await client.peer.call("worker.popup", { tabId: 7, url }) as { url: string }
        const ticket = new URLSearchParams(new URL(popup.url).hash.slice(1)).get("ticket")
        const auth = await (await post("/api/embed", { ticket })).json() as { token: string }
        const response = await post("/api/rpc", { method: "app.radar", params: {} }, auth.token)
        const value = await response.json() as { result: ResolvedRadarSuggestion[] }
        expect(response.status).toBe(200)
        expect(value.result.map(suggestion => suggestion.sourceId)).toContain(sourceId)
      }
      expect((await daemon.application.app.radarCount({ url: "https://weibo.com/hot/search" })).count).toBeGreaterThan(0)
    } finally {
      client.peer.destroy()
      other.peer.destroy()
    }
  })
}, 30000)

it("executes bundled JavaScript Source callbacks through browser fetch", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const requests: string[] = []
    const client = await browser(endpoint, "source-browser", workspace(), async (_method, params) => {
      const { request } = params as { request: { name: string, input: { url: string } } }
      expect(request.name).toBe("worker.fetch")
      requests.push(request.input.url)
      return encodeSourceResponse(new Response(JSON.stringify({ data: { roll_data: [{ id: 1, title: "Bundled callback", ctime: 1700000000, is_ad: 0 }] } }), { headers: { "Content-Type": "application/json" } }))
    })
    try {
      const result = await daemon.application.app.load("cls:telegraph")
      expect(result.result.items[0]).toMatchObject({ title: "Bundled callback", url: "https://www.cls.cn/detail/1" })
      expect(requests).toHaveLength(1)
      expect(new URL(requests[0]!).searchParams.get("sign")).toMatch(/^[a-f0-9]{32}$/)
    } finally {
      client.peer.destroy()
    }
  })
}, 30000)

it("replaces bundled Providers as a unit when a local override exists", async () => {
  await fixture(async ({ daemon }) => {
    const sources = await daemon.application.app.action("source.list", {}) as SourceDescriptor[]
    expect(sources.filter(source => source.id.startsWith("github:")).map(source => source.id)).toEqual(["github:custom"])
    expect(sources.some(source => source.id === "zhihu:column")).toBe(true)
  }, { setup: async root => write(join(root, "sources/github.json"), { title: "Local GitHub", color: "slate", sources: { custom: { loader: { type: "json", url: "https://example.com", items: "items", fields: { title: "title", url: "url" } } } } }) })
}, 30000)
