import { rm } from "node:fs/promises"
import { join } from "node:path"
import { expect, it } from "vitest"
import { startDaemon } from "../src/daemon.ts"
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
    await daemon.database.cache!.client.run("UPDATE cache_entries SET expires_at = 0 WHERE namespace = 'insight-snapshot:'")
    expect(await rpcCall(endpoint, "insights.readSnapshot", query)).toStrictEqual(updated)
    await expect(rpcCall(endpoint, "insights.data", { ...query, params: { limit: 99 } })).rejects.toThrow(/parameter/)
    await expect(rpcCall(endpoint, "insights.data", { ...query, params: { typo: 10 } })).rejects.toThrow(/Unknown Insight parameter/)
    await expect(rpcCall(endpoint, "insights.data", { ...query, cardIds: ["missing"] })).rejects.toThrow(/LiveCard/)
  }, { setup: async (root) => {
    await write(join(root, "insights/feed/insight.json"), { title: "Feed", color: "slate", view: { preset: "live-card", query: "feed" }, params: { limit: { type: "number", title: "Limit", default: 10, min: 1, max: 20 } }, data: { queries: { feed: { type: "file", path: "data.json" } } } })
    await write(join(root, "insights/feed/data.json"), { items: [{ title: "First", url: "https://example.com" }] })
  } })
})
it("custom Insight HTTP serves styles, HEAD and plugin views without directory escape", async () => {
  await fixture(async ({ daemon }) => {
    const url = daemon.application.insights.url
    const html = await fetch(`${url}/insights/custom/index.html`)
    expect(html.status).toBe(200)
    expect(await html.text()).toMatch(/\/insights\/newsnext.css/)
    const head = await fetch(`${url}/insights/custom/index.html`, { method: "HEAD" })
    expect(head.status).toBe(200)
    expect.assert(Number(head.headers.get("content-length")) > 0)
    expect(await head.text()).toBe("")
    expect((await fetch(`${url}/insights/newsnext.js`)).status).toBe(200)
    expect((await fetch(`${url}/insights/custom/%2e%2e%2f%2e%2e%2fnewsnext.history.db`)).status).toBe(404)
    expect((await fetch(`${url}/insights/custom/index.html`, { method: "POST" })).status).toBe(405)
    const plugin = await fetch(`${url}/insights/plugin-view/index.html`)
    expect(plugin.status).toBe(200)
  }, { readonly: true, setup: async (root) => {
    await write(join(root, "insights/custom/insight.json"), { title: "Custom" })
    await write(join(root, "insights/custom/index.html"), "<html><head><title>Custom</title></head><body>Hello</body></html>")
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
      const validation = await rpcCall(endpoint, "insights.validate", { insightId: id, run: true }) as { valid: boolean }[]
      expect(validation[0]!.valid).toBe(true)
      await expect(rpcCall(endpoint, "insights.create", { insightId: id, preset })).rejects.toThrow(/already exists/)
    }
  })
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
