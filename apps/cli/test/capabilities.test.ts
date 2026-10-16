import { Buffer } from "node:buffer"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { rpcCall } from "../src/ipc.ts"
import { browser, fixture, workspace, write } from "./helpers.ts"

it("plugins and standalone Actions share validation and the MessagePort SDK", async () => {
  await fixture(async ({ endpoint }) => {
    const plugins = await rpcCall(endpoint, "plugins.list") as { id: string }[]
    expect(plugins.map(plugin => plugin.id)).toStrictEqual(["empty", "sample"])
    const descriptors = await rpcCall(endpoint, "plugins.actions") as { name: string, directory?: string }[]
    expect(descriptors.map(action => action.name)).toStrictEqual(["sample.double"])
    expect(descriptors[0]!.directory).toBeUndefined()
    const result = await rpcCall(endpoint, "javascript.eval", { script: "return await client.plugins.execute(\"sample.double\", {value: 3})", timeoutMs: 5000 }) as { stdout: string }
    expect(JSON.parse(result.stdout).value).toBe(6)
    await expect(rpcCall(endpoint, "plugins.execute", { name: "sample.double", input: { value: "bad" }, timeoutMs: 5000 })).rejects.toThrow(/inputSchema/)
    const standalone = await rpcCall(endpoint, "localActions.execute", { name: "echo", input: { value: 4 }, timeoutMs: 5000 }) as { value: number }
    expect(standalone.value).toBe(8)
    await expect(rpcCall(endpoint, "cache.putMany", { namespace: "test", entries: [], extra: true })).rejects.toThrow(/additional properties/)
  }, { setup: async (root) => {
    await write(join(root, "plugins/empty/plugin.json"), { name: "Empty" })
    await write(join(root, "plugins/sample/plugin.json"), { name: "Sample" })
    const manifest = { description: "Double", inputSchema: { type: "object", properties: { value: { type: "number" } }, required: ["value"], additionalProperties: false }, outputSchema: { type: "object", required: ["value", "pid"] } }
    const module = "export default async (input, {client}) => ({ value: input.value * 2, pid: (await client.status()).pid })"
    await write(join(root, "plugins/sample/actions/double/action.json"), manifest)
    await write(join(root, "plugins/sample/actions/double/index.mjs"), module)
    await write(join(root, "actions/echo/action.json"), manifest)
    await write(join(root, "actions/echo/index.mjs"), module)
  } })
})
it("daemon executes local Source pipelines with browser-backed fetch and persists updated secrets", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const operations: string[] = []
    const one = await browser(endpoint, "one", workspace(), async (_method, raw) => {
      const request = (raw as { request: { name: string } }).request
      operations.push(request.name)
      return { status: 200, statusText: "OK", url: "https://example.com/data", headers: [["content-type", "application/json"]], body: Buffer.from(JSON.stringify({ title: "News" })).toString("base64") }
    })
    try {
      const loaded = await rpcCall(endpoint, "app.action", { name: "source.load", input: { sourceId: "sample:feed" } }) as { result: { items: { title: string }[] } }
      expect(loaded.result.items[0]!.title).toBe("News")
      expect(operations).toStrictEqual(["worker.fetch"])
      await write(join(root, "sources/sample/helper.mjs"), "export const title = \"Changed\"")
      await rpcCall(endpoint, "catalog.reload")
      const provider = daemon.application.catalog.localSources().sample!.provider as { title: string }
      expect(provider.title).toBe("Changed")
    } finally {
      one.peer.destroy()
    }
  }, { setup: async (root) => {
    await write(join(root, "sources/sample/helper.mjs"), "export const title = \"Original\"")
    await write(join(root, "sources/sample/index.mjs"), `import { title } from './helper.mjs'; export default { title, color: 'slate', defaults: { capabilities: { network: ['example.com'] } }, sources: { feed: { loader: { type: 'custom', load: async (_,ctx) => { const item = await ctx.fetch.get('https://example.com/data').json(); await ctx.updateSecrets({ token: 'updated' }); return { items: [{ title: item.title, url: 'https://example.com/news' }] }; } } } } };`)
  } })
})
it("daemon collection retains local Source history without a browser", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    await rpcCall(endpoint, "app.environment", { fetchEnvironment: "node" })
    const boards = await rpcCall(endpoint, "app.action", { name: "board.list", input: {} }) as { id: string }[]
    const card = await rpcCall(endpoint, "app.action", { name: "liveCard.create", input: { boardId: boards[0]!.id, sourceId: "test:feed", patch: {} } }) as { cardId: string }
    await expect.poll(async () => (await daemon.database.query({ type: "datasets" })).datasets.length, { timeout: 5000 }).toBe(1)
    await expect.poll(async () => (await daemon.database.collectionState()).bindings.size, { timeout: 5000 }).toBe(1)
    const search = await rpcCall(endpoint, "history.search", { keyword: "模型", limit: 1 }) as { items: { cardId: string, value: { title: string } }[] }
    expect(search.items[0]!.cardId).toBe(card.cardId)
    expect(search.items[0]!.value.title).toBe("模型")
  }, { setup: async (root) => {
    await write(join(root, "sources/test.mjs"), `export default {title: 'Test',color:'slate',sources:{feed:{loader:{type:'custom',load:async()=>({items:[{title:'模型',url:'https://example.com/a'}]})}}}}`)
  } })
})

it("collection status only queries history when requested or subscribed", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const counts = vi.spyOn(daemon.database, "datasetCounts")
    await rpcCall(endpoint, "status")
    expect(counts).toHaveBeenCalledTimes(0)
    await daemon.application.collection.status()
    expect(counts).toHaveBeenCalledTimes(1)
    await daemon.application.collection.status()
    expect(counts).toHaveBeenCalledTimes(2)
  }, { readonly: true })
})
