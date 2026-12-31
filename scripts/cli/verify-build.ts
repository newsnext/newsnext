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
  await writeFile(join(root, "sources/demo/source.json"), JSON.stringify({ title: "Demo", color: "slate", snippets: { common: { network: [{ host: "example.com", transport: "extension.fetch" }] } }, feeds: [{ use: ["common"], id: "feed", loader: { type: "custom", load: "./loaders.js#loadFeed" } }] }))
  await writeFile(join(root, "sources/demo/loaders.js"), "export async function loadFeed(_, ctx) { const data = await ctx.fetch('https://example.com/feed').json(); return { items: [{ url: 'https://example.com/item', title: data.title }] }; }")
  const xml = "<opml><head><title>Imported reading</title></head><body><outline text=\"Example\" xmlUrl=\"https://example.com/rss\"/></body></opml>"
  const config = configFor(database, endpoint, { root, create: true })
  await ensureDaemon(config)
  const feeds = await rpcCall(endpoint, "feed.list", {}) as { id: string }[]
  assert.deepEqual(feeds.map(feed => feed.id), ["demo:feed"])
  assert.equal("network" in feeds[0]!, false)
  assert.deepEqual(await cli(["eval", "return (await client.source.list())[0].feedIds"]), ["demo:feed"])
  assert.equal(await cli(["eval", "return (await client.source.get({ sourceId: 'demo' })).feeds[0].network.length"]), 1)
  assert.equal((await cli(["eval", "return await client.history.datasetPage({limit: 1})"])).datasets.length, 0)
  const imported = await cli(["eval", `return await client.board.importOpml({xml:${JSON.stringify(xml)}})`])
  assert.equal(imported.name, "Imported reading")
  assert.equal(imported.nowLayer.liveCards.length, 1)
  const listed = await cli(["eval", `return (await client.board.list()).find(b => b.id === ${JSON.stringify(imported.id)})`])
  assert.deepEqual(listed.cardIds, [imported.nowLayer.liveCards[0].id])
  assert.equal("nowLayer" in listed, false)
  assert.deepEqual(imported.nowLayer.liveCards[0].params, { url: "https://example.com/rss" })
  const listHelp = await cli(["eval", "return await client.help({ path: 'board.list' })"])
  assert.equal(listHelp.signature, "client.board.list()")
  assert.match(listHelp.returns, /cardIds, liveWidgetIds/)
  assert.deepEqual(await cli(["eval", listHelp.example]), await rpcCall(endpoint, "board.list", {}))
  const feedMethods = await cli(["eval", "return (await client.help({ path: 'feed' })).map(method => method.name).sort()"])
  assert.deepEqual(feedMethods, ["feed.cancel", "feed.debug", "feed.get", "feed.inspect", "feed.list", "feed.load"])

  const widgetMethods = await cli(["eval", "return (await client.help({ path: 'widget' })).map(method => method.name).sort()"])
  assert.deepEqual(widgetMethods, ["widget.debug", "widget.list", "widget.load", "widget.readSnapshot"])

  const { webUrl } = await cli(["eval", "return await client.status()"])
  assert.equal(new URL(webUrl).hostname, "localhost")
  await assert.rejects(cli(["widget", "create", "cloud", "--preset", "word-cloud"]), /invalid value for --preset/)
  for (const preset of widgetCreatePresets) {
    await cli(["widget", "create", preset, "--preset", preset], false)
    assert.equal((await cli(["widget", "validate", preset]))[0].valid, true)
    const directory = join(root, "widgets", preset)
    const definition = await Bun.file(join(directory, "widget.json")).json()
    if (definition.view) {
      const { url } = await cli(["widget", "preview", preset, "--json"])
      assert.equal(url, `${webUrl}/widget-preview/${preset}`)
      const preview = await fetch(url)
      assert.equal(preview.status, 200)
      assert.match(await preview.text(), /id="root"/)
    }
    if (preset === "custom" || preset === "view-only") {
      assert.equal(definition.view.entry, "view.js")
      assert.match(await Bun.file(join(directory, "view.js")).text(), /extends WidgetElement/)
    }
    if (preset === "custom") {
      assert.equal(definition.loader.load, "./data.js#load")
      assert(await Bun.file(join(directory, "data.js")).exists())
    }
    if (preset === "view-only") {
      assert.equal("loader" in definition, false)
      assert.equal("on" in definition, false)
    }
    if (preset !== "view-only")
      await cli(["eval", `return await client.widget.load({widgetId:${JSON.stringify(preset)}})`])
  }
  const eventWidget = join(root, "widgets", "event-check")
  await mkdir(eventWidget, { recursive: true })
  await writeFile(join(eventWidget, "widget.json"), JSON.stringify({ title: "Event check", on: { schedule: [{ cron: "0 * * * *", timezone: "Asia/Shanghai" }] }, loader: { type: "custom", load: "./data.js#load" } }))
  await writeFile(join(eventWidget, "data.js"), "export const load = (_, { widgetId, event }) => ({ event: { widgetId, name: event.name } })")
  await rpcCall(endpoint, "catalog.reload")
  assert.deepEqual((await cli(["eval", "return await client.widget.load({widgetId:'event-check'})"])).data, { event: { widgetId: "event-check", name: "manual" } })
  assert.equal((await cli(["widget", "validate", "event-check"]))[0].valid, true)
  const catalog = await fetch(`${webUrl}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "widget.list", params: {} }) })
  assert.equal(catalog.status, 200)
  const { result: widgets } = await catalog.json() as { result: { id: string, url?: string }[] }
  const entry = widgets.find(widget => widget.id === "custom")!.url!
  assert.equal(entry, "/widgets/custom/index.html")
  assert.deepEqual(await cli(["eval", "return await client.widget.list({})"]), widgets)
  const custom = new URL(entry, webUrl).href
  const optional = ["ui.js", "state.js", "word-cloud.js", "line-chart.js"]
  const resources = ["newsnext.css", "lit.js", ...optional, "newsnext.d.ts", "custom/view.js"]
  for (const path of [...resources.map(name => `${webUrl}/widgets/${name}`), custom]) {
    const response = await fetch(path)
    assert.equal(response.status, 200, path)
    const body = await response.text()
    assert.ok(body.length > 0, path)
    if (optional.some(name => path.endsWith(`/${name}`)))
      assert.match(body, /from\s*["']\.\/lit\.js["']/)
    if (path.endsWith("/newsnext.d.ts"))
      assert.match(body, /class WidgetElement/)
    if (path === custom) {
      assert.ok(body.includes("/widgets/newsnext.css") && body.includes("/widgets/lit.js") && body.includes("./view.js"))
    }
  }
  connection = await browser(endpoint, "one", async (method, params) => {
    const request = (params as { request: { name: string } }).request
    assert.equal(method, "execute")
    assert.equal(request.name, "browser.fetch")
    return new Response(JSON.stringify({ title: "Compiled browser fetch" }), { headers: { "content-type": "application/json" } })
  })
  assert.deepEqual(await cli(["eval", "return [typeof ctx, typeof fetch, typeof client.fetch]"]), ["undefined", "undefined", "undefined"])
  assert.equal(await cli(["eval", "return (await client.feed.inspect({feedId: 'demo:feed'})).feedId"]), "demo:feed")
  const run = await cli(["eval", "return await client.feed.debug({feedId: 'demo:feed'})"])
  assert.deepEqual(run.items[0].title, ["Compiled browser fetch"])
  assert.equal(run.fetches.length, 1)
  assert.equal(run.fetches[0].response.status, 200)
  const load = await cli(["eval", "return await client.feed.load({feedId: 'demo:feed'})"])
  assert.equal("refreshed" in run, false)
  assert.equal(load.refreshed, true)
  assert.equal("fetches" in load, false)
  const loaded = load.content
  assert.equal(loaded.kind, "list")
  assert.deepEqual(loaded.items[0], { position: 1, value: { title: ["Compiled browser fetch"], url: "https://example.com/item" } })
  const boards = await rpcCall(endpoint, "board.list", {}) as { id: string }[]
  const card = await rpcCall(endpoint, "liveCard.create", { boardId: boards[0]!.id, feedId: "demo:feed" }) as { id: string }
  const source = await cli(["eval", `return await client.liveCard.load({ cardId: ${JSON.stringify(card.id)} })`]) as { content: { kind: string, items: { position: number, value: { title: string[] } }[] }, definitionStatus: string }
  assert.equal(source.content.kind, "list")
  assert.equal(source.content.items[0]?.position, 1)
  assert.deepEqual(source.content.items[0]!.value.title, ["Compiled browser fetch"])
  assert.equal(source.definitionStatus, "available")
  assert.equal("snapshot" in source, false)
  const saved = await cli(["eval", `return await client.liveCard.readSnapshot({ cardId: ${JSON.stringify(card.id)} })`])
  assert.equal(saved.refreshed, false)
  assert.deepEqual(saved.content, source.content)
  const [summary] = await cli(["eval", `return await client.liveCard.readSummaries({ cardIds: [${JSON.stringify(card.id)}] })`])
  assert.deepEqual(summary.metadata, saved.metadata)
  assert.deepEqual(summary.feed, saved.feed)
  assert.equal("content" in summary, false)
  assert.equal("refreshed" in summary, false)
  await eventually(async () => {
    const page = await rpcCall(endpoint, "history.search", { keyword: "Compiled browser", limit: 1 }) as { items: { value: { title: string[] } }[] }
    return page.items[0]?.value.title[0] === "Compiled browser fetch"
  })
  const cardIds = JSON.stringify([card.id])
  const latest = await cli(["eval", `return await client.history.latest({ cardIds: ${cardIds}, limit: 1 })`])
  assert.equal(latest.items[0]?.cardId, card.id)
  assert.deepEqual(latest.items[0]?.value.title, ["Compiled browser fetch"])
  assert.deepEqual(await cli(["eval", "return await client.history.latest({ cardIds: [] })"]), { items: [], hasMore: false })
  const collected = await cli(["eval", `return await client.history.collected({ cardIds: ${cardIds}, from: new Date(0), to: new Date(), limit: 1 })`])
  assert.deepEqual(collected.observations[0].cardIds, [card.id])
  assert.deepEqual(collected.observations[0].items[0].value.title, ["Compiled browser fetch"])
  const datasets = await cli(["eval", `return await client.history.datasets({ cardIds: ${cardIds}, from: new Date(0), to: new Date() })`])
  assert.equal(datasets.length, 1)
  assert.equal(collected.observations[0].datasetId, datasets[0].id)
  assert.deepEqual(datasets[0].cardIds, [card.id])
  const exact = await cli(["eval", `return await client.history.get({ datasetId: ${JSON.stringify(datasets[0].id)}, observedAt: ${datasets[0].lastObservedAt} })`])
  assert.equal(exact.observation.observedAt, datasets[0].lastObservedAt)
  assert.deepEqual(exact.observation.items[0].value.title, ["Compiled browser fetch"])
  connection.peer.destroy()
  connection = undefined
  await eventually(async () => ((await rpcCall(endpoint, "status")) as { browsers: { connected: boolean }[] }).browsers.every(browser => !browser.connected))
  await cli(["stop"], false)
  await ensureDaemon(config)
  assert.equal((await cli(["eval", "return 42"])), 42)
  console.log("Compiled CLI, OPML import, Feed discovery, SDK help, scoped history, eval, daemon Feed/browser bridge, Widget presets and development daemon restart verified")
} finally {
  connection?.peer.destroy()
  await cli(["stop"], false).catch(() => {})
  await rm(root, { recursive: true, force: true })
}
