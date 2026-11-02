import { Database as SQLite } from "bun:sqlite"
import { rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { expect, it } from "vitest"
import { startDaemon } from "../src/daemon.ts"
import { cachePath } from "../src/database/paths.ts"
import { rpcCall } from "../src/ipc.ts"
import { fixture, write } from "./helpers.ts"

it("insight protection coalesces, preserves stale snapshots and resolves parameters", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const query = { insightId: "feed", cardIds: [], params: {} }
    const [first, same] = await Promise.all([rpcCall(endpoint, "insights.data", query), rpcCall(endpoint, "insights.data", query)]) as { queries: { feed: { items: { value: { title: string } }[] } }, refreshedAt: number }[]
    expect(first).toStrictEqual(same)
    expect(first!.queries.feed.items[0]!.value.title).toBe("First")
    expect(await rpcCall(endpoint, "insights.data", { ...query, params: { limit: 10 } })).toStrictEqual(first)
    const revision = daemon.application.insights.entries[0]!.dataRevision
    await write(join(root, "insights/feed/data.json"), { items: [{ title: "Second", url: "https://example.com" }] })
    await daemon.application.insights.refresh()
    expect(daemon.application.insights.entries[0]!.dataRevision).not.toBe(revision)
    expect(await rpcCall(endpoint, "insights.readSnapshot", query)).toStrictEqual(first)
    const updated = await rpcCall(endpoint, "insights.data", query) as NonNullable<typeof first>
    expect(updated.queries.feed.items[0]!.value.title).toBe("Second")
    expect(await rpcCall(endpoint, "insights.data", query)).toStrictEqual(updated)
    const cache = new SQLite(cachePath(daemon.database.path))
    try {
      cache.run("UPDATE cache_entries SET expires_at = 0 WHERE namespace = 'insight-snapshot:'")
    } finally {
      cache.close()
    }
    expect(await rpcCall(endpoint, "insights.readSnapshot", query)).toStrictEqual(updated)
    await expect(rpcCall(endpoint, "insights.data", { ...query, params: { limit: 99 } })).rejects.toThrow(/parameter/)
    await expect(rpcCall(endpoint, "insights.data", { ...query, params: { typo: 10 } })).rejects.toThrow(/Unknown Insight parameter/)
    await expect(rpcCall(endpoint, "insights.data", { ...query, cardIds: ["missing"] })).rejects.toThrow(/LiveCard/)
  }, { setup: async (root) => {
    await write(join(root, "insights/feed/insight.json"), { title: "Feed", color: "slate", view: { preset: "live-card", query: "feed" }, params: { limit: { type: "number", title: "Limit", default: 10, min: 1, max: 20 } }, data: { queries: { feed: { type: "file", path: "data.json" } } } })
    await write(join(root, "insights/feed/data.json"), { items: [{ title: "First", url: "https://example.com" }] })
  } })
})
it("the main Web server serves custom and plugin views directly with shared Web assets", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const url = daemon.web.url
    expect(await rpcCall(endpoint, "status")).toMatchObject({ webUrl: url })
    expect((await fetch(`${url}/insights/custom/index.html`, { method: "HEAD" })).status).toBe(200)
    const catalog = await fetch(`${url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.action", params: { name: "daemon.getInsights", input: {} } }) })
    const { result: entries } = await catalog.json() as { result: { id: string, url: string }[] }
    const custom = entries.find(entry => entry.id === "custom")!.url
    const pluginView = entries.find(entry => entry.id === "plugin-view")!.url
    expect(custom).toBe(`${url}/insights/custom/index.html`)
    expect(pluginView).toBe(`${url}/insights/plugin-view/index.html`)
    const html = await fetch(custom)
    expect(html.status).toBe(200)
    expect(await html.text()).toMatch(/\/insights\/newsnext.css/)
    expect(html.headers.get("content-security-policy")).toContain("sandbox allow-scripts")
    expect(html.headers.get("content-security-policy")).toContain(`script-src 'self' ${url}/insights/ 'unsafe-inline'`)
    expect(html.headers.get("content-security-policy")).toContain(`style-src 'self' ${url}/insights/ 'unsafe-inline'`)
    expect(html.headers.get("content-security-policy")).not.toContain("allow-same-origin")
    expect(html.headers.get("content-security-policy")).toContain("connect-src 'none'")
    expect(html.headers.get("cache-control")).toBe("no-store")
    const head = await fetch(custom, { method: "HEAD" })
    expect(head.status).toBe(200)
    expect.assert(Number(head.headers.get("content-length")) > 0)
    expect(await head.text()).toBe("")
    const runtime = await fetch(`${url}/insights/newsnext.js`)
    expect(runtime.status).toBe(200)
    expect(await runtime.text()).toContain("export function createView")
    expect((await fetch(`${url}/insights/newsnext.css`)).status).toBe(200)
    expect((await fetch(new URL("../newsnext.js", custom))).status).toBe(200)
    expect((await fetch(new URL("view.mjs", custom))).headers.get("content-type")).toBe("text/javascript; charset=utf-8")
    expect((await fetch(new URL("%2e%2e%2f%2e%2e%2fnewsnext.history.db", custom))).status).toBe(404)
    expect((await fetch(new URL("escape.mjs", custom))).status).toBe(404)
    expect((await fetch(new URL("missing.js", custom))).status).toBe(404)
    expect((await fetch(custom, { method: "POST" })).status).toBe(405)
    const plugin = await fetch(pluginView)
    expect(plugin.status).toBe(200)
    await write(join(root, "insights/custom/index.html"), "<html><head></head><body>Updated</body></html>")
    expect(await (await fetch(custom)).text()).toContain("Updated")
    await rm(join(root, "insights/custom/index.html"))
    await daemon.application.insights.refresh()
    expect((await fetch(custom)).status).toBe(404)
  }, { readonly: true, setup: async (root) => {
    await write(join(root, "insights/custom/insight.json"), { title: "Custom" })
    await write(join(root, "insights/custom/index.html"), "<html><head><title>Custom</title></head><body>Hello</body></html>")
    await write(join(root, "insights/custom/view.mjs"), "export const title = 'Custom'")
    await write(join(root, "private.mjs"), "export const secret = 'private'")
    await symlink(join(root, "private.mjs"), join(root, "insights/custom/escape.mjs"))
    await write(join(root, "plugins/sample/plugin.json"), { name: "Sample" })
    await write(join(root, "plugins/sample/insights/plugin-view/insight.json"), { title: "Plugin" })
    await write(join(root, "plugins/sample/insights/plugin-view/index.html"), "<html><head></head><body>Plugin</body></html>")
  } })
})
it("all Insight scaffold presets validate and execute without a browser", async () => {
  await fixture(async ({ endpoint }) => {
    for (const preset of ["live-card", "data-only", "word-cloud", "custom"]) {
      const id = preset.replaceAll("-", "_")
      await rpcCall(endpoint, "insights.create", { insightId: id, preset })
      const validation = await rpcCall(endpoint, "insights.validate", { insightId: id }) as { valid: boolean }[]
      expect(validation[0]!.valid).toBe(true)
      expect(await rpcCall(endpoint, "insights.data", { insightId: id })).toMatchObject({ queries: expect.any(Object), errors: [] })
      await expect(rpcCall(endpoint, "insights.create", { insightId: id, preset })).rejects.toThrow(/already exists/)
    }
  })
})

it("validates manifests without executing scripts and rejects the removed execution options", async () => {
  await fixture(async ({ endpoint }) => {
    expect(await rpcCall(endpoint, "insights.validate", { insightId: "broken-data" })).toEqual([{ id: "broken-data", title: "Broken data", valid: true }])
    await expect(rpcCall(endpoint, "insights.validate", { insightId: "broken-data", run: true })).rejects.toThrow()
    await expect(rpcCall(endpoint, "insights.validate", { insightId: "broken-data", params: {} })).rejects.toThrow()
    await expect(rpcCall(endpoint, "insights.data", { insightId: "broken-data" })).rejects.toThrow("Invalid word cloud row")
    expect(await rpcCall(endpoint, "insights.readSnapshot", { insightId: "broken-data" })).toBeNull()
  }, { setup: async (root) => {
    await write(join(root, "insights/broken-data/insight.json"), { title: "Broken data", view: { preset: "word-cloud", query: "cloud" } })
    await write(join(root, "insights/broken-data/data.mjs"), "export default () => ({ cloud: { rows: [{ label: 'invalid', value: -1 }] } })")
  } })
})

it("invalid plugin Insights remain visible to listing and validation", async () => {
  await fixture(async ({ endpoint }) => {
    const listed = await rpcCall(endpoint, "insights.list") as { id: string, valid: boolean }[]
    expect(listed.map(({ id, valid }) => ({ id, valid }))).toStrictEqual([{ id: "broken", valid: false }])
    const validation = await rpcCall(endpoint, "insights.validate", { insightId: "broken" }) as { valid: boolean, error: string }[]
    expect(validation[0]!.valid).toBe(false)
    expect(validation[0]!.error).toMatch(/Invalid insight/)
  }, { setup: async (root) => {
    await write(join(root, "plugins/sample/plugin.json"), { name: "Sample" })
    await write(join(root, "plugins/sample/insights/broken/insight.json"), { title: "Broken", view: { preset: "bad", query: "feed" } })
  } })
})

it("insight workers reuse module graphs and reload changed helpers", async () => {
  await fixture(async ({ root, endpoint }) => {
    const input = { insightId: "reused", cardIds: [], params: {} }
    const run = async (insightId = "reused") => {
      const result = await rpcCall(endpoint, "insights.data", { ...input, insightId }) as { queries: { feed: { items: { value: { title: string, threadId: number } }[] } } }
      return result.queries.feed.items[0]!.value
    }
    const first = await run()
    await run("other")
    const second = await run()
    expect(first.title).toBe("Original:1")
    expect(second.title).toBe("Original:2")
    expect(second.threadId).toBe(first.threadId)
    await write(join(root, "insights/reused/helper.mjs"), "export const title = \"Changed\"")
    const changed = await run()
    expect(changed.title).toBe("Changed:1")
    expect(changed.threadId).not.toBe(first.threadId)
    await expect(rpcCall(endpoint, "insights.data", { ...input, params: { fail: true } })).rejects.toThrow(/Intentional failure/)
    const recovered = await run()
    expect(recovered.title).toBe("Changed:1")
    expect(recovered.threadId).not.toBe(changed.threadId)
    await write(join(root, "insights/reused/data.mjs"), `import { threadId } from 'node:worker_threads'; export default async () => ({ feed: { items: [{ title: 'New entry', url: 'https://example.com', threadId }] } });`)
    const edited = await run()
    expect(edited.title).toBe("New entry")
    expect(edited.threadId).not.toBe(recovered.threadId)
  }, { readonly: true, setup: async (root) => {
    await write(join(root, "insights/reused/insight.json"), { title: "Reused", view: { preset: "live-card", query: "feed" }, params: { fail: { type: "switch", title: "Fail", default: false } } })
    await write(join(root, "insights/reused/helper.mjs"), "export const title = \"Original\"")
    await write(join(root, "insights/reused/data.mjs"), `import { threadId } from 'node:worker_threads'; import { title } from './helper.mjs'; let runs = 0; export default async ({client, params}) => { if (params.fail) throw new Error('Intentional failure'); await client.status(); return { feed: { items: [{ title: title + ':' + (++runs), url: 'https://example.com', threadId }] } }; };`)
    await write(join(root, "insights/other/insight.json"), { title: "Other", view: { preset: "live-card", query: "feed" } })
    await write(join(root, "insights/other/data.mjs"), `export default async () => ({ feed: { items: [{ title: 'Other', url: 'https://example.com' }] } });`)
  } })
})

it("insight cache checks script dependencies across restarts while preserving snapshots", async () => {
  await fixture(async ({ root, path, endpoint, daemon }) => {
    const query = { insightId: "cached", cardIds: [], params: {} }
    const run = () => rpcCall(endpoint, "insights.data", query) as Promise<{ queries: { feed: { items: { value: { title: string } }[] } }, refreshedAt: number }>
    const first = await run()
    expect(first.queries.feed.items[0]!.value.title).toBe("Original")
    expect(await run()).toStrictEqual(first)
    await daemon.application.insights.refresh()
    const revision = daemon.application.insights.entries[0]!.dataRevision
    await daemon.close()
    const restarted = await startDaemon({ database: path, root, endpoint })
    try {
      expect(await run()).toStrictEqual(first)
      await write(join(root, "insights/cached/helper.mjs"), "export const title = 'Changed'")
      await restarted.application.insights.refresh()
      expect(restarted.application.insights.entries[0]!.dataRevision).not.toBe(revision)
      expect(await rpcCall(endpoint, "insights.readSnapshot", query)).toStrictEqual(first)
      const changed = await run()
      expect(changed.queries.feed.items[0]!.value.title).toBe("Changed")
      await rm(join(root, "insights/cached/helper.mjs"))
      await expect(run()).rejects.toThrow(/helper/)
      expect(await rpcCall(endpoint, "insights.readSnapshot", query)).toStrictEqual(changed)
      await write(join(root, "insights/cached/data.mjs"), "export default async () => ({ feed: { items: [{ title: 'New script' }] } })")
      const edited = await run()
      expect(edited.queries.feed.items[0]!.value.title).toBe("New script")
      expect(await run()).toStrictEqual(edited)
    } finally {
      await restarted.close()
    }
  }, { setup: async (root) => {
    await write(join(root, "insights/cached/insight.json"), { title: "Cached", view: { preset: "live-card", query: "feed" } })
    await write(join(root, "insights/cached/helper.mjs"), "export const title = 'Original'")
    await write(join(root, "insights/cached/data.mjs"), "import { title } from './helper.mjs'; export default async ({ client }) => { await client.status(); return { feed: { items: [{ title }] } }; }")
  } })
})
