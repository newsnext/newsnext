import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { widgetCreatePresets } from "@newsnext/internal-contracts/rpc"
import { endpointPath, rpcCall } from "@newsnext/tooling/daemon/dev/ipc-client"
import { configFor } from "@newsnext/tooling/daemon/dev/server-config"
import { ensureDaemon } from "@newsnext/tooling/daemon/dev/server-process"
import { browser, eventually } from "@newsnext/tooling/daemon/dev/test-fixtures"

process.env.NEWSNEXT_WEB_PORT = "0"
// The daemon bundle owns backend assets; Web assets are built independently.
process.env.NEWSNEXT_WEB_DIST = resolve(import.meta.dirname, "../../apps/web/dist")

const root = await mkdtemp(join(tmpdir(), "newsnext-built-"))
const name = `newsnext-built-${randomUUID()}`
const endpoint = endpointPath(name)
const database = join(root, "data", "newsnext.history.db")
const args = ["--db", database, "--config-dir", root, "--ipc-name", name]
const entrypoint = resolve(import.meta.dirname, `../../apps/cli/dist/newsnext${process.platform === "win32" ? ".exe" : ""}`)
async function cli(command: string[], parseJSON = true) {
  const child = Bun.spawn([entrypoint, ...args, ...command], { stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  assert.equal(code, 0, `${command.join(" ")}: ${stderr}`)
  return parseJSON && stdout.trim() ? JSON.parse(stdout) : stdout
}
let connection: Awaited<ReturnType<typeof browser>> | undefined
try {
  await mkdir(join(root, "sources/demo"), { recursive: true })
  await writeFile(join(root, "sources/demo/source.json"), JSON.stringify({ title: "Demo", color: "slate", snippets: { common: { network: [{ host: "example.com", transport: "extension.fetch" }] } }, feeds: [{ use: ["common"], id: "feed", loader: { type: "custom", load: "./loaders.mjs#loadFeed" } }] }))
  await writeFile(join(root, "sources/demo/loaders.mjs"), "export async function loadFeed(_, ctx) { const data = await ctx.fetch('https://example.com/feed').json(); return { items: [{ url: 'https://example.com/item', title: data.title }] }; }")
  const xml = "<opml><head><title>Imported reading</title></head><body><outline text=\"Example\" xmlUrl=\"https://example.com/rss\"/></body></opml>"
  const config = configFor(database, endpoint, { root, create: true })
  await ensureDaemon(config)
  const sources = await rpcCall(endpoint, "app.action", { name: "feed.list", input: {} }) as { id: string }[]
  assert.deepEqual(sources.map(source => source.id), ["demo:feed"])
  assert.equal((await cli(["eval", "return await client.history.datasetPage({limit: 1})"])).datasets.length, 0)
  const imported = await cli(["eval", `return await client.actions.board.importOpml({xml:${JSON.stringify(xml)}})`])
  assert.equal(imported.board.name, "Imported reading")
  assert.equal(imported.board.nowLayer.liveCards.length, 1)
  assert.deepEqual(imported.board.nowLayer.liveCards[0].patch.params, { url: "https://example.com/rss" })
  const action = { description: "Echo", inputSchema: { type: "object" }, outputSchema: { type: "object" } }
  for (const directory of [join(root, "actions", "echo"), join(root, "plugins", "sample", "actions", "echo")]) {
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, "action.json"), JSON.stringify(action))
    await writeFile(join(directory, "index.mjs"), "export default async input => input")
  }
  await writeFile(join(root, "plugins", "sample", "plugin.json"), JSON.stringify({ name: "Sample" }))
  await rpcCall(endpoint, "catalog.reload")
  assert.deepEqual(await cli(["eval", "return (await client.actions.list()).filter(a => a.origin !== 'builtin').map(a => [a.name, a.origin, a.pluginId])"]), [
    ["echo", "local", null], ["sample.echo", "plugin", "sample"],
  ])
  assert.deepEqual(await cli(["eval", "return await client.actions.execute('echo', {value:42})"]), { value: 42 })
  assert.deepEqual(await cli(["eval", "return await client.actions.execute('sample.echo', {value:42})"]), { value: 42 })
  assert.deepEqual(await cli(["eval", "return await client.actions.execute('board.list')"]), await cli(["eval", "return await client.actions.board.list()"]))
  assert.equal(await cli(["eval", `try { await client.actions.runDirectory(${JSON.stringify(join(root, "actions", "echo"))}) } catch (error) { return error.code }`]), "FORBIDDEN")

  for (const preset of widgetCreatePresets) {
    await cli(["widget", "create", preset, "--preset", preset], false)
    assert.equal((await cli(["widget", "validate", preset]))[0].valid, true)
    if (preset === "view-only") {
      const definition = await Bun.file(join(root, "widgets", preset, "widget.json")).json()
      assert.equal("loader" in definition, false)
      assert.equal("on" in definition, false)
    }
    if (preset !== "view-only")
      await cli(["eval", `return await client.widgets.data({widgetId:${JSON.stringify(preset)}})`])
  }
  const eventWidget = join(root, "widgets", "event-check")
  await mkdir(eventWidget, { recursive: true })
  await writeFile(join(eventWidget, "widget.json"), JSON.stringify({ title: "Event check", on: { schedule: [{ cron: "0 * * * *", timezone: "Asia/Shanghai" }] }, loader: { type: "custom", load: "./data.mjs#load" } }))
  await writeFile(join(eventWidget, "data.mjs"), "export const load = (_, { widgetId, event }) => ({ event: { widgetId, name: event.name } })")
  await rpcCall(endpoint, "catalog.reload")
  assert.deepEqual((await cli(["eval", "return await client.widgets.data({widgetId:'event-check'})"])).data, { event: { widgetId: "event-check", name: "manual" } })
  assert.equal((await cli(["widget", "validate", "event-check"]))[0].valid, true)
  const { webUrl } = await cli(["eval", "return await client.status()"])
  const catalog = await fetch(`${webUrl}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.action", params: { name: "daemon.getWidgets", input: {} } }) })
  assert.equal(catalog.status, 200)
  const { result: widgets } = await catalog.json() as { result: { id: string, url?: string }[] }
  const custom = widgets.find(widget => widget.id === "custom")!.url!
  assert.equal(custom, `${webUrl}/widgets/custom/index.html`)
  for (const path of [`${webUrl}/widgets/newsnext.css`, `${webUrl}/widgets/newsnext.js`, custom]) {
    const response = await fetch(path)
    assert.equal(response.status, 200, path)
    assert.ok((await response.text()).length > 0, path)
  }
  connection = await browser(endpoint, "one", async (method, params) => {
    const request = (params as { request: { name: string } }).request
    assert.equal(method, "execute")
    assert.equal(request.name, "browser.fetch")
    return new Response(JSON.stringify({ title: "Compiled browser fetch" }), { headers: { "content-type": "application/json" } })
  })
  assert.deepEqual(await cli(["eval", "return [typeof ctx, typeof fetch, typeof client.fetch]"]), ["undefined", "undefined", "undefined"])
  assert.deepEqual(await cli(["eval", "return (await client.run({feedId: 'demo:feed'})).data[0].title"]), ["Compiled browser fetch"])
  const boards = await rpcCall(endpoint, "app.action", { name: "board.list", input: {} }) as { id: string }[]
  const card = await rpcCall(endpoint, "app.action", { name: "liveCard.create", input: { boardId: boards[0]!.id, feedId: "demo:feed", patch: {} } }) as { cardId: string }
  const source = await cli(["eval", `return await client.liveCards.data({ cardId: ${JSON.stringify(card.cardId)} })`]) as { content: { items: { title: string[] }[] }, definitionStatus: string }
  assert.deepEqual(source.content.items[0]!.title, ["Compiled browser fetch"])
  assert.equal(source.definitionStatus, "available")
  assert.equal("snapshot" in source, false)
  const saved = await cli(["eval", `return await client.actions.liveCard.readSnapshot({ cardId: ${JSON.stringify(card.cardId)} })`])
  assert.deepEqual(saved.content, source.content)
  const [summary] = await cli(["eval", `return await client.actions.liveCard.readSummaries({ cardIds: [${JSON.stringify(card.cardId)}] })`])
  assert.deepEqual(summary.metadata, saved.metadata)
  assert.deepEqual(summary.feed, saved.feed)
  assert.equal("content" in summary, false)
  await eventually(async () => {
    const page = await rpcCall(endpoint, "history.search", { keyword: "Compiled browser", limit: 1 }) as { items: { value: { title: string[] } }[] }
    return page.items[0]?.value.title[0] === "Compiled browser fetch"
  })
  connection.peer.destroy()
  connection = undefined
  await eventually(async () => ((await rpcCall(endpoint, "status")) as { browsers: { connected: boolean }[] }).browsers.every(browser => !browser.connected))
  await cli(["stop"], false)
  await ensureDaemon(config)
  assert.equal((await cli(["eval", "return 42"])), 42)
  console.log("Compiled CLI, OPML import Action, configuration Feed discovery, Action discovery, SDK eval, daemon Feed/browser bridge, Widget presets and development daemon restart verified")
} finally {
  connection?.peer.destroy()
  await cli(["stop"], false).catch(() => {})
  await rm(root, { recursive: true, force: true })
}
