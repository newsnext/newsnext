import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall } from "../src/ipc.ts"
import { browser, eventually, workspace } from "../test/helpers.ts"

process.env.NEWSNEXT_WEB_PORT = "0"

const root = await mkdtemp(join(tmpdir(), "newsnext-built-"))
const name = `newsnext-built-${randomUUID()}`
const endpoint = endpointPath(name)
const database = join(root, "newsnext.history.db")
const args = ["--db", database, "--config-dir", root, "--ipc-name", name]
async function cli(command: string[]) {
  const child = spawn(process.env.NEWSNEXT_JS_VERIFY_RUNTIME ?? "node", [process.env.NEWSNEXT_JS_VERIFY_ENTRYPOINT ?? resolve("dist/cli.js"), ...args, ...command], { stdio: ["ignore", "pipe", "pipe"] })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (chunk) => {
    stdout += chunk
  })
  child.stderr.on("data", (chunk) => {
    stderr += chunk
  })
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject)
    child.once("close", resolve)
  })
  assert.equal(code, 0, `${command.join(" ")}: ${stderr}`)
  return stdout.trim() ? JSON.parse(stdout) : null
}
let worker: Awaited<ReturnType<typeof browser>> | undefined
try {
  await mkdir(join(root, "sources"), { recursive: true })
  await writeFile(join(root, "source-metadata.json"), JSON.stringify({ title: "Demo" }))
  await writeFile(join(root, "sources/demo.mjs"), `import metadata from '../source-metadata.json' with { type: 'json' }; export default { title: metadata.title, color: 'slate', defaults: { capabilities: { network: ['example.com'] } }, sources: { feed: { loader: { type: 'custom', load: async (_, ctx) => { const data = await ctx.fetch.get('https://example.com/feed').json(); return { items: [{ url: 'https://example.com/item', title: data.title }] }; } } } } };`)
  await cli(["start", "--create", "--wait-ready", "10"])
  const sources = await rpcCall(endpoint, "app.action", { name: "source.list", input: {} }) as { id: string }[]
  assert.equal(sources.length, 72)
  assert.equal(new Set(sources.filter(source => source.id !== "demo:feed").map(source => source.id.split(":")[0])).size, 19)
  assert.ok(sources.some(source => source.id === "zhihu:column"))
  assert.equal((await cli(["eval", "return await client.history.datasetPage({limit: 1})"])).datasets.length, 0)
  const action = { description: "Echo", inputSchema: { type: "object" }, outputSchema: { type: "object" } }
  for (const directory of [join(root, "actions", "echo"), join(root, "plugins", "sample", "actions", "echo")]) {
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, "action.json"), JSON.stringify(action))
    await writeFile(join(directory, "index.mjs"), "export default async input => input")
  }
  await writeFile(join(root, "plugins", "sample", "plugin.json"), JSON.stringify({ name: "Sample" }))
  await cli(["rpc", "catalog.reload"])
  assert.deepEqual((await cli(["action", "list"])).map((action: { name: string }) => action.name), ["echo", "sample.echo"])
  for (const target of ["echo", "sample.echo", join(root, "actions", "echo")]) assert.deepEqual(await cli(["action", "run", target, "--input", "{\"value\":42}"]), { value: 42 })

  for (const preset of ["data-only", "live-card", "word-cloud", "custom"]) {
    await cli(["insight", "create", preset, "--preset", preset])
    assert.equal((await cli(["insight", "validate", preset, "--run"]))[0].valid, true)
  }
  const { webUrl } = await cli(["rpc", "status"])
  const catalog = await fetch(`${webUrl}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.action", params: { name: "nativeIntegration.getInsights", input: {} } }) })
  assert.equal(catalog.status, 200)
  const { result: insights } = await catalog.json() as { result: { id: string, url?: string }[] }
  const custom = insights.find(insight => insight.id === "custom")!.url!
  assert.equal(new URL(custom).origin, webUrl)
  for (const path of [`${webUrl}/insights/newsnext.css`, `${webUrl}/insights/newsnext.js`, custom]) {
    const response = await fetch(path)
    assert.equal(response.status, 200, path)
    assert.ok((await response.text()).length > 0, path)
  }
  assert.equal((await fetch(`${webUrl}/insights/custom/index.html`)).status, 404)
  worker = await browser(endpoint, "one", workspace(), async (method, params) => {
    const request = (params as { request: { name: string } }).request
    assert.equal(method, "execute")
    assert.equal(request.name, "worker.fetch")
    return { status: 200, statusText: "OK", url: "https://example.com/feed", headers: [["content-type", "application/json"]], body: Buffer.from(JSON.stringify({ title: "Compiled browser fetch" })).toString("base64") }
  })
  const boards = await rpcCall(endpoint, "app.action", { name: "board.list", input: {} }) as { id: string }[]
  const card = await rpcCall(endpoint, "app.action", { name: "liveCard.create", input: { boardId: boards[0]!.id, sourceId: "demo:feed", patch: {} } }) as { cardId: string }
  const source = await rpcCall(endpoint, "app.action", { name: "liveCard.load", input: { cardId: card.cardId } }) as { result: { items: { title: string }[] } }
  assert.equal(source.result.items[0]!.title, "Compiled browser fetch")
  await eventually(async () => {
    const page = await rpcCall(endpoint, "history.search", { keyword: "Compiled browser", limit: 1 }) as { items: { value: { title: string } }[] }
    return page.items[0]?.value.title === "Compiled browser fetch"
  })
  worker.peer.destroy()
  worker = undefined
  await eventually(async () => ((await rpcCall(endpoint, "status")) as { workers: unknown[] }).workers.length === 0)
  await cli(["restart", "--wait-ready", "10"])
  assert.equal((await cli(["eval", "return 42"])), 42)
  console.log("Compiled CLI, complete bundled registry, Action discovery, SDK eval, daemon Source/browser bridge, four Insight presets and restart verified")
} finally {
  worker?.peer.destroy()
  await cli(["stop"]).catch(() => {})
  await rm(root, { recursive: true, force: true })
}
