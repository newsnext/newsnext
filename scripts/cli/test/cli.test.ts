import type { LiveCard } from "@newsnext/sdk/models"
import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { actionContracts } from "@newsnext/sdk/actions"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/tooling/daemon/dev/ipc-client"
import { configFor } from "@newsnext/tooling/daemon/dev/server-config"
import { ensureDaemon } from "@newsnext/tooling/daemon/dev/server-process"
import { browser, eventually, fixture, write } from "@newsnext/tooling/daemon/dev/test-fixtures"
import { expect, it, onTestFinished } from "bun:test"

const entrypoint = fileURLToPath(new URL(`../../../apps/cli/dist/newsnext${process.platform === "win32" ? ".exe" : ""}`, import.meta.url))

it("installs its complete skill for agent loading after relocation", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-cli-skill-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const binary = join(temporary, "bin", basename(entrypoint))
  await mkdir(dirname(binary))
  await cp(entrypoint, binary)
  await cp(join(dirname(entrypoint), "skills"), join(dirname(binary), "skills"), { recursive: true })
  await write(join(temporary, "build.json"), { framework: "mygo", production: true, launcher: "unused" })
  const run = async (...args: string[]) => {
    const child = Bun.spawn([binary, ...args], {
      cwd: temporary,
      env: { ...process.env, NEWSNEXT_CONFIG_DIR: join(temporary, "unused-config") },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code, stdout, stderr }
  }
  for (const topic of [[], ["status"], ["widget", "list"], ["eval"]]) {
    const help = await run(...topic, "--help")
    expect(help.code, help.stderr).toBe(0)
    for (const option of ["--config-dir", "--db", "--ipc-name", "--production"]) expect(help.stdout).not.toContain(option)
  }
  for (const option of [["--config-dir", temporary], ["--db", join(temporary, "test.db")], ["--ipc-name", "test"], ["--production"]]) {
    const rejected = await run("status", ...option)
    expect(rejected.code).toBe(1)
    expect(rejected.stdout).toBe("")
    expect(rejected.stderr).toMatch(/unknown flag/)
  }
  const skills = join(temporary, "agent-skills")
  const installed = await run("install-skill", skills)
  expect(installed.code, installed.stderr).toBe(0)
  expect(installed.stdout).toContain(`Installed newsnext-sdk to ${join(await realpath(skills), "newsnext-sdk")}`)
  expect((await lstat(join(skills, "newsnext-sdk"))).isSymbolicLink()).toBe(true)
  expect(await realpath(join(skills, "newsnext-sdk"))).toBe(await realpath(join(dirname(binary), "skills/newsnext-sdk")))
  for (const reference of ["SKILL.md", "references/sdk.md", "references/history.md", "references/widget-authoring.md", "references/schemas/feed.json", "references/examples/preview-links-widget/view.js"]) {
    expect(await readFile(join(skills, "newsnext-sdk", reference), "utf8")).toBe(await readFile(new URL(`../../../skills/newsnext-sdk/${reference}`, import.meta.url), "utf8"))
  }
  const repeated = await run("install-skill", skills)
  expect(repeated.code, repeated.stderr).toBe(0)
  expect(repeated.stdout).toBe(installed.stdout)
  const replaced = await run("install-skill", skills, "--force")
  expect(replaced.code, replaced.stderr).toBe(0)
  expect(replaced.stdout).toBe(installed.stdout)
  await expect(readFile(join(temporary, "unused-config/data/newsnext.history.db"))).rejects.toThrow()
  await rename(join(dirname(binary), "skills"), join(temporary, "removed-skills"))
  const missing = await run("install-skill", skills)
  expect(missing.code).not.toBe(0)
  expect(missing.stdout).toBe("")
  expect(missing.stderr).toContain("skill is missing")
})

async function cli<T = unknown>(root: string, args: string[], options: { cwd?: string, success?: boolean, text?: boolean } = {}) {
  const child = spawn(entrypoint, ["--config-dir", root, ...args], { cwd: options.cwd ?? root, stdio: ["ignore", "pipe", "pipe"] })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (data) => {
    stdout += data
  })
  child.stderr.on("data", (data) => {
    stderr += data
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject)
    child.once("close", resolve)
  })
  if (options.success !== false) {
    expect(code, stderr).toBe(0)
    return (options.text ? stdout : stdout.trim() ? JSON.parse(stdout) : null) as T
  }
  expect(code).not.toBe(0)
  return stderr as T
}
it("publishes standalone built-in Action schemas identical to the SDK", async () => {
  await fixture(async ({ endpoint }) => {
    const expected = Object.values(actionContracts).map(({ name, kind, description, params, result }) => ({
      name,
      kind,
      description,
      inputSchema: params,
      outputSchema: result,
    }))
    // Compare the public JSON, excluding TypeBox's non-JSON type annotations.
    for (const entry of expected) {
      expect(await rpcCall(endpoint, "help", { path: entry.name, schema: true })).toMatchObject(JSON.parse(JSON.stringify(entry)))
    }
  })
})

async function developmentDaemon(root: string) {
  const database = join(root, "data", "newsnext.history.db")
  const name = scopedIpcName(database, root)
  return ensureDaemon(configFor(database, endpointPath(name), { root, create: true }))
}
it("CLI operations connect to explicitly started isolated development daemons", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-cli-scope-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const one = join(temporary, "one")
  const two = join(temporary, "two")
  await mkdir(two)
  await write(join(one, "plugins/greeting/index.ts"), `import { defineAction, definePlugin, Type } from "@newsnext/sdk/plugin"
    const hello = defineAction({
      description: "Greet a reader.",
      params: Type.Object({ name: Type.String(), loud: Type.Optional(Type.Boolean()) }),
      result: Type.Object({ greeting: Type.String() }),
      run({ name, loud }) { return { greeting: "Hello " + name + (loud ? "!" : "") } },
    })
    export default definePlugin({ setup(ctx) { ctx.registerActions({ hello }) } })`)
  await write(join(one, "sources/login/source.json"), { title: "Login", color: "slate", feeds: [{ id: "feed", network: [], loader: { type: "custom", load: "./loaders.js#loadFeed" } }] })
  await write(join(one, "sources/login/loaders.js"), `import { FeedLoginRequiredError } from '@newsnext/sdk/source'; export async function loadFeed() { throw new FeedLoginRequiredError('https://example.com/login'); }`)

  try {
    await developmentDaemon(one)
    const status = await cli<{ paths: { config: string, sources: string } }>(one, ["status", "--json"])
    expect(status.paths).toMatchObject({ config: one, sources: join(one, "sources"), plugins: join(one, "plugins") })
    const greeting = await cli<{ example: string }>(one, ["eval", "return await client.help({ path: 'plugins.greeting.hello' })"])
    expect(greeting).toMatchObject({ signature: "client.plugins[\"greeting\"][\"hello\"]({ name, loud? })", returns: "{ greeting }" })
    expect(await cli(one, ["eval", greeting.example.replace("<name>", "NewsNext")])).toEqual({ greeting: "Hello NewsNext" })
    const invalidGreeting = await cli<string>(one, ["eval", "return await client.plugins.greeting.hello({})"], { success: false })
    expect(invalidGreeting).toContain("missing property 'name'")
    expect(invalidGreeting).toContain("client.help({ path: \"plugins.greeting.hello\", schema: true })")
    expect(await cli(one, ["eval", "return await client.help({ path: 'plugins.greeting' })"])).toMatchObject([{ name: "plugins.greeting.hello" }])
    expect(status).not.toHaveProperty("workspace")
    expect(status).not.toHaveProperty("localSources")
    expect(await cli(one, ["eval", "return (await client.status()).paths"])).toEqual(status.paths)
    const loginError = await cli(one, ["eval", "try { await client.feed.load({feedId:'login:feed'}) } catch(error) { return {name:error.name,code:error.code,loginUrl:error.loginUrl} }"])
    expect(loginError).toMatchObject({ name: "NewsNextError", code: "FEED_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
    await cli(one, ["eval", `
      for (const [module, input, methods, code] of [
        ["board", { boardId: "gone" }, ["get"], "BOARD_NOT_FOUND"],
        ["source", { sourceId: "gone" }, ["get"], "SOURCE_NOT_FOUND"],
        ["feed", { feedId: "login:missing" }, ["get", "load", "debug"], "FEED_NOT_FOUND"],
        ["liveCard", { cardId: "gone" }, ["get", "load", "readSnapshot"], "LIVE_CARD_NOT_FOUND"],
        ["widget", { widgetId: "gone" }, ["load", "readSnapshot", "debug"], "WIDGET_NOT_FOUND"],
        ["liveWidget", { liveWidgetId: "gone" }, ["get", "load", "readSnapshot"], "LIVE_WIDGET_NOT_FOUND"],
      ]) {
        for (const method of methods) {
          const detail = await client.help({ path: module + "." + method })
          if (!detail.errors?.[code]) throw new Error(detail.name + " help omits " + code)
          try { await client[module][method](input) }
          catch (error) {
            if (error.code === code) continue
            throw new Error(module + "." + method + " returned " + error.code + " instead of " + code)
          }
          throw new Error(module + "." + method + " accepted a missing ID")
        }
      }
      return true
    `])
    const modules = await cli<string[]>(one, ["eval", "return await client.help()"])
    expect(modules).toContain("board")
    expect(modules).toContain("plugins")
    expect(modules).not.toContain("daemon")
    const invalid = await cli<string>(one, ["eval", "return await client.board.update({boardId:'missing'})"], { success: false })
    expect(invalid).toContain("client.help({ path: \"board.update\", schema: true })")
    const help = await cli<{ example: string }>(one, ["eval", "return await client.help({ path: 'help' })"])
    const detail = await cli(one, ["eval", help.example])
    expect(detail).toMatchObject({
      name: "liveCard.load",
      signature: "client.liveCard.load({ cardId })",
      returns: expect.stringContaining("items: { position, value }[]"),
      errors: { LIVE_CARD_NOT_FOUND: expect.stringContaining("liveCard.list") },
    })
    expect(detail).not.toHaveProperty("inputSchema")
    expect(detail).not.toHaveProperty("outputSchema")
    const cache = await cli<{ example: string }>(one, ["eval", "return await client.help({ path: 'cache.getOrComputeMany' })"])
    expect(await cli(one, ["eval", cache.example])).toEqual({ item: 1 })
    const latest = await cli<{ example: string }>(one, ["eval", "return await client.help({ path: 'history.latest' })"])
    expect(await cli(one, ["eval", latest.example])).toEqual({ items: [], hasMore: false })
    const collected = await cli<{ example: string, inputSchema: { required: string[] } }>(one, ["eval", "return await client.help({ path: 'history.collected', schema: true })"])
    expect(collected.inputSchema.required).toEqual(["from", "to"])
    expect(await cli(one, ["eval", collected.example])).toEqual({ observations: [], hasMore: false })
    expect(await cli(one, ["eval", "return Object.keys(client.feed).sort()"])).toEqual(["cancel", "debug", "get", "inspect", "list", "load"])
    expect(await cli(one, ["eval", "return typeof client.feed.run"])).toBe("undefined")
    expect(await cli(one, ["eval", "return await client.history.changes({from:0,to:new Date()})"])).toEqual({ changes: [], hasMore: false })
    expect(await cli(one, ["eval", "return await client.history.datasets({cardIds:[]})"])).toEqual([])
    expect(await cli(one, ["eval", "return (await client.help({ path: 'board.list' })).name"])).toBe("board.list")
    await cli(one, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"one\"}]}); return true"])
    await developmentDaemon(two)
    expect(await cli(two, ["eval", "return !!(await client.help({ path: 'plugins.greeting.hello' }))"])).toBe(false)
    expect(await cli(two, ["eval", "return await client.help({ path: 'plugins.greeting' })"])).toBeNull()
    await cli(two, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"two\"}]}); return true"])
    const read = "return (await client.cache.getMany({namespace:\"scope\",keys:[\"key\"]})).key.value"
    expect(await cli(one, ["eval", read])).toBe("one")
    expect(await cli(two, ["eval", read])).toBe("two")
    const alias = join(temporary, "alias")
    await symlink(one, alias, "junction")
    expect(await cli(alias, ["eval", read])).toBe("one")
    expect((await cli<{ paths: { config: string } }>(alias, ["status", "--json"])).paths.config).toBe(one)
    expect(await cli<string>(one, ["status", "--create"], { success: false })).toMatch(/unknown (?:option|flag)/i)
  } finally {
    await cli(one, ["stop"], { text: true }).catch(() => {})
    await cli(two, ["stop"], { text: true }).catch(() => {})
  }
}, 15_000)
it("ignores synchronized registries while preserving local Sources and Widgets", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-registry-cli-"))
  const root = join(temporary, "config")
  await mkdir(root, { recursive: true })
  await write(join(root, "registries.json"), { registries: {}, sources: {} })
  await write(join(root, "runtime/registries/official/sources/shared.json"), { title: "Registry", color: "slate", feeds: [{ id: "feed", network: [], loader: { type: "rss", url: "https://example.com/feed" } }] })
  await write(join(root, "widgets/sample/widget.json"), { title: "Sample", loader: { type: "custom", load: "./data.js#load" } })
  await write(join(root, "widgets/sample/data.js"), "export function load(){return null}")
  await write(join(root, "widgets/sample/source.json"), { title: "Private", color: "blue", feeds: [{ id: "local", network: [], loader: { type: "custom", load: "./data.js#load" } }] })
  try {
    await developmentDaemon(root)
    let sources = await cli<{ id: string, title: string }[]>(root, ["eval", "return await client.source.list()"])
    expect(sources.find(source => source.id === "shared")).toBeUndefined()
    const endpoint = endpointPath(scopedIpcName(join(root, "data", "newsnext.history.db"), root))
    await write(join(root, "sources/shared.json"), { title: "Private", color: "slate", feeds: [{ id: "feed", network: [], loader: { type: "rss", url: "https://example.com/private" } }] })
    await rpcCall(endpoint, "catalog.reload")
    sources = await cli(root, ["eval", "return await client.source.list()"])
    expect(sources.find(source => source.id === "shared")?.title).toBe("Private")
    expect(sources.find(source => source.id === "sample")).toBeUndefined()
    expect(await cli(root, ["widget", "list"])).toMatchObject([{ id: "sample" }])
  } finally {
    await cli(root, ["stop"], { text: true }).catch(() => {})
    await rm(temporary, { recursive: true, force: true })
  }
}, 30000)

it("rejects unknown commands and unsupported flags before creating configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-cli-invalid-"))
  try {
    for (const args of [["unknown"], ["widget", "unknown"], ["start", "--create"], ["start", "--port", "7332"]])
      expect(await cli<string>(root, args, { success: false })).toMatch(/unknown (?:command|option|flag)/i)
    await expect(readFile(join(root, "data", "newsnext.history.db"))).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("uses the server default when widget create omits --preset", async () => {
  await fixture(async ({ root, endpoint }) => {
    await cli(root, ["--ipc-name", basename(endpoint), "widget", "create", "digest"], { text: true })
    const manifest = await Bun.file(join(root, "widgets/digest/widget.json")).json()
    expect(manifest.view.preset).toBe("live-card")
    expect(manifest.on).toBeUndefined()
    const triggers = await cli(root, ["--ipc-name", basename(endpoint), "eval", "return (await client.widget.list()).find(widget => widget.id === 'digest').on"])
    expect(triggers).toEqual({ visible: { interval: "5m" } })
    await cli(root, ["--ipc-name", basename(endpoint), "widget", "create", "manual", "--preset", "data-only"], { text: true })
    expect((await Bun.file(join(root, "widgets/manual/widget.json")).json()).on).toEqual({})
  })
})

it("uses the built-in SDK through eval", async () => {
  await fixture(async ({ root, endpoint }) => {
    expect(await cli(root, ["--ipc-name", basename(endpoint), "eval", "return await client.history.datasetPage({limit: 1})"])).toStrictEqual({ datasets: [], hasMore: false })
  })
})

it("directs invalid eval calls to the public SDK method and its inputs", async () => {
  await fixture(async ({ root, endpoint }) => {
    await cli(root, ["--ipc-name", basename(endpoint), "eval", `
      const calls = [
        ["board.get", () => client.board.get({ id: "x" }), "boardId"],
        ["board.delete", () => client.board.delete({ boardId: "x" }), "targetBoardId", "deleteContents"],
        ["history.latest", () => client.history.latest({ boardId: "x" }), "boardId"],
        ["history.latest", () => client.history.latest({ keyword: "news", searchIn: "fullText" }), "searchIn", "history.search()"],
        ["history.latest", () => client.history.latest({ cursor: "2" }), "cursor"],
        ["history.search", () => client.history.search({}), "keyword", "history.latest()"],
        ["history.search", () => client.history.search({ keyword: "   " }), "keyword"],
        ["history.get", () => client.history.get({ datasetId: "x", at: 10 }), "observedAt"],
        ["history.compare", () => client.history.compare({ datasetId: "x", before: 10, after: 1 }), "before must not exceed after"],
        ["history.changes", () => client.history.changes({ from: "yesterday", to: Date.now() }), "from"],
        ["history.collected", () => client.history.collected({ from: 2, to: 1 }), "from must not exceed to"],
        ["history.datasets", () => client.history.datasets({ boardIds: [] }), "boardIds"],
        ["history.datasets", () => client.history.datasets({ limit: 1 }), "limit", "history.datasetPage()"],
        ["history.observations", () => client.history.observations(), "Expected an object"],
        ["history.observations", () => client.history.observations({ datasetId: "x", type: "get" }), "type"],
        ["history.export", () => client.history.export({}).next(), "datasetId"],
        ["history.export", () => client.history.export({ datasetId: "x", limit: 1 }).next(), "limit", "history.observations()"],
        ["history.export", () => client.history.export({ datasetId: "x", from: 2, to: 1 }).next(), "from must not exceed to"],
        ["cache.getOrComputeMany", () => client.cache.getOrComputeMany({ keys: ["x"], compute: async () => ({}) }), "namespace"],
        ["cache.getOrComputeMany", () => client.cache.getOrComputeMany({ namespace: "test", keys: ["x"] }), "compute"],
        ["cache.getOrComputeMany", () => client.cache.getOrComputeMany({ namespace: "test", keys: ["x"], ttl: 100, compute: async () => ({}) }), "ttl"],
      ]
      for (const [path, call, ...details] of calls) {
        try { await call() }
        catch (error) {
          const hint = 'client.help({ path: "' + path + '", schema: true })'
          if (error.code !== "INVALID_PARAMS" || !error.message.endsWith(hint)
            || error.message.split("client.help").length !== 2 || error.message.includes("history.query")
            || error.message.includes("urn:newsnext") || !details.every(detail => error.message.includes(detail))) {
            throw new Error(path + " returned " + error.code + " " + error.message)
          }
          const help = await client.help({ path, schema: true })
          if (!help?.inputSchema) throw new Error("Cannot look up " + path)
          continue
        }
        throw new Error(path + " accepted invalid input")
      }
      return true
    `])
  })
})

it("debugs and inspects a temporary Source without installing it or replacing a matching Feed", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext preview-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  await fixture(async ({ root, endpoint }) => {
    const directory = join(temporary, "example")
    const manifest = {
      title: "Draft",
      color: "blue",
      feeds: [{ id: "latest", network: [], loader: { type: "custom", load: "./load.ts#load" } }],
    }
    await write(join(directory, "source.json"), manifest)
    await write(join(directory, "load.ts"), `import { title } from "./title.js"
      export function load() { return { items: [{ title, url: "https://example.org/post" }] } }`)
    await write(join(directory, "title.js"), "export const title = \"First\"")
    const run = (script: string) => cli(root, ["--ipc-name", basename(endpoint), "eval", script])
    const draft = JSON.stringify({ feedId: `${directory}:latest` })
    expect(await run(`
      const target = ${draft}
      const inspected = await client.feed.inspect(target)
      const result = await client.feed.debug(target)
      return [inspected.feedId, result.execution.feedId, result.items[0].title, result.fetches,
        (await client.source.list()).some(s => s.id === "example")]
    `)).toEqual(["example:latest", "example:latest", ["First"], [], false])

    const installed = join(root, "sources/example")
    await write(join(installed, "source.json"), { ...manifest, title: "Installed" })
    await write(join(installed, "load.ts"), "export function load() { return { items: [{ title: \"Installed\", url: \"https://example.org/post\" }] } }")
    await rpcCall(endpoint, "catalog.reload")
    await write(join(directory, "title.js"), "export const title = \"Edited\"")
    expect(await run(`
      const local = await client.feed.debug({ feedId: ${JSON.stringify(`${join(directory, "source.json")}:latest`)} })
      const saved = await client.feed.debug({ feedId: "example:latest" })
      return [local.items[0].title, saved.items[0].title]
    `)).toEqual([["Edited"], ["Installed"]])
  })
})

it("builds a Board digest and compares rankings across collections through eval", async () => {
  await fixture(async ({ root, endpoint }) => {
    const run = (script: string) => cli(root, ["--ipc-name", basename(endpoint), "eval", script])
    const directory = join(root, "sources/desk")
    await write(join(directory, "source.json"), {
      title: "Desk",
      color: "blue",
      feeds: [{ id: "hot", network: [], metadata: { type: "ranking" }, loader: { type: "custom", load: "./data.js#load" } }],
    })
    const publish = async (titles: string[]) => {
      const items = titles.map(title => ({ id: title, title, url: `https://example.org/${title}`, publishedAt: title === "Alpha" ? 1700000000000 : undefined }))
      await write(join(directory, "data.js"), `export function load() { return { items: ${JSON.stringify(items)} } }`)
      await rpcCall(endpoint, "catalog.reload")
    }
    await publish(["Alpha", "Beta", "Gamma"])
    expect(await run(`
      const [feed] = await client.feed.list()
      const board = await client.board.create({
        name: "Daily",
        autoCollection: { enabled: false, intervalMs: 60000 },
        liveCards: [{ feedId: feed.id }],
      })
      return (await client.liveCard.load({ cardId: board.nowLayer.liveCards[0].id })).refreshed
    `)).toBe(true)
    await publish(["Beta", "Alpha", "Delta"])
    expect(await run(`
      const board = (await client.board.list()).find(b => b.name === "Daily")
      await client.liveCard.load({ cardId: board.cardIds[0] })
      const query = { boardIds: [board.id], from: 0, to: Date.now() }
      const published = await client.history.latest(query)
      const first = await client.history.collected({ ...query, limit: 1 })
      const second = await client.history.collected({ ...query, limit: 1, cursor: first.nextCursor })
      const [diff] = (await client.history.changes(query)).changes
      const title = item => item.value.title[0]
      return {
        published: published.items.map(title),
        digest: [...first.observations, ...second.observations].map(row => row.items.map(title)),
        hasMore: [first.hasMore, second.hasMore],
        added: diff.added.map(title),
        missing: diff.missing.map(title),
        moved: diff.moved.map(item => [item.beforePosition, item.afterPosition]).sort(),
      }
    `)).toEqual({
      published: ["Alpha"],
      digest: [["Beta", "Alpha", "Delta"], ["Alpha", "Beta", "Gamma"]],
      hasMore: [true, false],
      added: ["Delta"],
      missing: ["Gamma"],
      moved: [[1, 2], [2, 1]],
    })
  })
})

it("keeps LiveCard defaults separate from user overrides across SDK calls", async () => {
  await fixture(async ({ root, endpoint }) => {
    const result = await cli<{ boardId: string, targetBoardId: string, card: LiveCard, reset: LiveCard, moved: LiveCard, stored: LiveCard }>(root, ["--ipc-name", basename(endpoint), "eval", `
      const { board, liveCard } = client
      const [{ id: targetBoardId }] = await board.list()
      const created = await board.create({
        name: "RSS",
        autoCollection: { enabled: false, intervalMs: 60000 },
        liveCards: [{
          feedId: "rss:feed", params: { url: "https://example.org/rss" },
          defaultMetadata: { title: ["Original"] }, metadata: { title: ["Custom"] },
        }],
      })
      const [card] = created.nowLayer.liveCards
      const cardId = card.id
      const reset = await liveCard.configure({ cardId, metadata: null })
      const moved = await liveCard.move({ cardId, targetBoardId })
      return { boardId: created.id, targetBoardId, card, reset, moved, stored: await liveCard.get({ cardId }) }
    `])
    const { card, reset, moved, stored, boardId, targetBoardId } = result
    expect(card).toMatchObject({ boardId, metadata: { title: ["Custom"] }, params: { url: "https://example.org/rss" } })
    expect(reset).not.toHaveProperty("metadata")
    expect(reset.defaultMetadata?.title).toEqual(["Original"])
    expect(moved).toEqual({ ...reset, boardId: targetBoardId })
    expect(stored).toEqual(moved)
    expect(stored).not.toHaveProperty("patch")
  })
})

it("keeps CLI cards following the default unless the caller specifies a browser", async () => {
  await fixture(async ({ root, endpoint }) => {
    const { peer } = await browser(endpoint, "first")
    try {
      const result = await cli<{ defaultId: string, bindings: (string | null)[] }>(root, ["--ipc-name", basename(endpoint), "eval", `
        const { board, liveCard } = client
        const { id: boardId } = await board.create({ name: "RSS", autoCollection: { enabled: false, intervalMs: 60000 } })
        const input = { boardId, feedId: "rss:feed" }
        await liveCard.create(input)
        const { defaultBrowserConnectionId } = await client.status()
        await liveCard.create({ ...input, browserConnectionId: defaultBrowserConnectionId })
        const stored = await board.get({ boardId })
        return { defaultId: (await client.status()).defaultBrowserConnectionId, bindings: stored.nowLayer.liveCards.map(card => card.browserConnectionId ?? null) }
      `])
      expect(result).toEqual({ defaultId: expect.any(String), bindings: [result.defaultId, null] })
      expect(result.defaultId).not.toBe("first")
    } finally {
      peer.destroy()
    }
  })
})

it("debugs a draft Widget and its private Feed without installing it", async () => {
  await fixture(async ({ root, endpoint }) => {
    const directory = join(root, "drafts/notes")
    const manifest = join(directory, "widget.json")
    await write(manifest, {
      title: "Draft",
      loader: { type: "custom", load: "./data.ts#load" },
      view: { preset: "live-card", query: "latest" },
    })
    await write(join(directory, "source.json"), {
      title: "Private",
      color: "blue",
      feeds: [{ id: "recent", network: [], loader: { type: "custom", load: "./items.js#load" } }],
    })
    await write(join(directory, "items.js"), "export function load() { return { items: [{ title: 'Draft', url: 'https://example.org' }] } }")
    await write(join(directory, "data.ts"), `export async function load(_, { client }) {
      const latest = (await client.feed.load({ feedId: "recent" })).content
      return { latest, extra: "first" }
    }`)
    const debug = (path: string) => cli(root, ["--ipc-name", basename(endpoint), "eval", `
      const { data, execution, fetches } = await client.widget.debug({ widgetId: ${JSON.stringify(path)} })
      return [data.latest.items[0].value.title, data.extra, execution.widgetId, execution.cardIds, fetches,
        (await client.widget.list()).some(widget => widget.id === "notes")]
    `])
    expect(await debug(directory)).toEqual([["Draft"], "first", "notes", [], [], false])
    await write(join(directory, "data.ts"), "export function load(){return { latest: { items: [{ value: { title: ['Edited'] } }] }, extra: 'second' }}")
    expect(await debug(manifest)).toEqual([["Edited"], "second", "notes", [], [], false])
  })
})

it("loads placed Widgets through the embedded SDK with the current Board and saved parameters", async () => {
  await fixture(async ({ root, endpoint }) => {
    const directory = join(root, "widgets/notes")
    await write(join(directory, "widget.json"), {
      title: "Notes",
      params: {
        count: { type: "number", title: "Count", default: 2 },
        cards: { type: "liveCards", title: "Cards", default: { type: "board" } },
      },
      loader: { type: "custom", load: "./data.js#load" },
      view: { entry: "view.js" },
    })
    await write(join(directory, "data.js"), "export function load(params, { event }) { return { ...params, trigger: event.name } }")
    await write(join(directory, "view.js"), "export {}")
    await rpcCall(endpoint, "catalog.reload")
    const result = await cli(root, ["--ipc-name", basename(endpoint), "eval", `
      const { board, liveCard, liveWidget } = client
      const [{ id: boardId }] = await board.list()
      const { id: cardId } = await liveCard.create({ boardId, feedId: "rss:feed" })
      const { id: liveWidgetId } = await liveWidget.create({
        boardId, widgetId: "notes", params: { count: 3 }, metadata: { title: "Today" },
      })
      const placement = { liveWidgetId }
      const debug = await client.widget.debug({ widgetId: "notes", cardIds: [cardId], params: { count: 3 } })
      const before = await liveWidget.readSnapshot(placement)
      const first = await liveWidget.load(placement)
      const matching = await client.widget.readSnapshot({ widgetId: "notes", cardIds: [cardId], params: { count: 3 } })
      await liveWidget.configure({ liveWidgetId, params: { count: 4 } })
      const afterEdit = await liveWidget.readSnapshot(placement)
      const edited = await liveWidget.load({ ...placement, trigger: "visible" })
      const reused = await liveWidget.load({ ...placement, trigger: "visible" })
      const { id: other } = await board.create({ name: "Empty" })
      const saved = await liveWidget.move({ liveWidgetId, targetBoardId: other })
      const afterMove = await liveWidget.readSnapshot(placement)
      const moved = await client.liveWidget.load(placement)
      return {
        debug: [debug.data.count, debug.data.trigger, debug.execution.cardIds[0] === cardId, debug.fetches],
        before, afterEdit, afterMove, title: saved.metadata.title, owner: saved.boardId === other,
        refreshed: [first.refreshed, matching?.refreshed, edited.refreshed, reused.refreshed, moved.refreshed],
        matches: first.refreshedAt === matching?.refreshedAt && first.data.cards[0] === cardId,
        first: first.data.count, trigger: first.data.trigger, edited: edited.data.count,
        visible: edited.data.trigger, moved: moved.data,
      }
    `])
    expect(result).toEqual({
      debug: [3, "manual", true, []],
      before: null,
      afterEdit: null,
      afterMove: null,
      refreshed: [true, false, true, false, true],
      matches: true,
      title: "Today",
      owner: true,
      first: 3,
      trigger: "manual",
      edited: 4,
      visible: "visible",
      moved: { count: 4, cards: [], trigger: "manual" },
    })
  })
})

it("merges placement moves and partial resizes through the embedded SDK", async () => {
  await fixture(async ({ root, endpoint }) => {
    await cli(root, ["--ipc-name", basename(endpoint), "widget", "create", "custom", "--preset", "custom"], { text: true })
    const result = await cli(root, ["--ipc-name", basename(endpoint), "eval", `
      const { board, liveCard, liveWidget } = client
      const [{ id: boardId }] = await board.list()
      const { id: firstCard } = await liveCard.create({ boardId, feedId: "rss:feed" })
      const { id: secondCard } = await liveCard.create({ boardId, feedId: "rss:feed" })
      await liveCard.reorder({ boardId, cardId: firstCard, beforeId: secondCard })
      const placement = { boardId, widgetId: "custom", width: 2, height: 2 }
      const { id: first } = await liveWidget.create(placement)
      const { id: second } = await liveWidget.create(placement)
      await liveWidget.resize({ boardId, liveWidgetId: second, height: 7 })
      await liveWidget.reorder({ boardId, liveWidgetId: first, beforeId: second })
      await liveWidget.resize({ boardId, liveWidgetId: second, width: 3 })
      const stored = await board.get({ boardId })
      return {
        cards: stored.nowLayer.liveCards.map(card => card.id).join() === [firstCard, secondCard].join(),
        widgets: stored.nextLayer.liveWidgets.map(widget => widget.id).join() === [first, second].join(),
        size: stored.nextLayer.liveWidgets[1].layout,
      }
    `])
    expect(result).toEqual({ cards: true, widgets: true, size: { width: 3, height: 7 } })
  })
})

it("keeps public command results compact and preserves validation failures as data", async () => {
  await fixture(async ({ root, endpoint }) => {
    const result = async (args: string[]) => {
      const child = Bun.spawn([entrypoint, "--config-dir", root, "--ipc-name", basename(endpoint), ...args], { stdout: "pipe", stderr: "pipe" })
      const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
      return { code, stdout, stderr }
    }
    for (const args of [["status", "--json"], ["status", "--pretty"], ["doctor", "--json"], ["doctor", "--pretty"]]) {
      const response = await result(args)
      expect(response.code, response.stderr).toBe(0)
      expect(response.stderr).toBe("")
      expect(() => JSON.parse(response.stdout)).not.toThrow()
      expect(Buffer.byteLength(response.stdout)).toBeLessThan(16384)
    }
    const version = await result(["--version"])
    expect(version.code, version.stderr).toBe(0)
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/)
    for (const command of [["start"], ["restart"], ["stop"], ["widget", "create", "ignored"], ["--version"]]) {
      for (const option of ["--json", "--pretty"]) {
        const rejected = await result([...command, option])
        expect(rejected.code).toBe(1)
        expect(rejected.stdout).toBe("")
        expect(rejected.stderr).toMatch(/unknown flag|not supported/)
      }
    }
    const status = await result(["status"])
    expect(status.code, status.stderr).toBe(0)
    expect(status.stdout).toContain("NewsNext Server is running")
    expect(Buffer.byteLength(status.stdout)).toBeLessThan(4096)
    await write(join(root, "widgets/inspect/widget.json"), {
      title: "Inspect",
      loader: { type: "custom", load: "./index.js#load" },
      exec: [{ command: "newsnext-test-missing-tool", args: ["private-arg"] }],
    })
    await write(join(root, "widgets/inspect/index.js"), "throw new Error(\"WIDGET_MUST_NOT_RUN\")")
    const report = await result(["doctor", "--json"])
    expect(report.code, report.stderr).toBe(0)
    expect(JSON.parse(report.stdout).commands).toEqual([{
      command: "newsnext-test-missing-tool",
      available: false,
      code: "EXEC_NOT_FOUND",
      usedBy: ["widget:inspect"],
    }])
    expect(report.stdout).not.toContain("private-arg")
    const doctor = await result(["doctor", "--json=false"])
    expect(doctor.code, doctor.stderr).toBe(0)
    expect(doctor.stdout).toContain("NewsNext diagnostics")
    expect(doctor.stdout).toMatch(/newsnext-test-missing-tool\s+Missing/)
    expect(doctor.stdout).toContain("widget:inspect")
    expect(doctor.stdout).not.toContain("private-arg")
    await rm(join(root, "widgets/inspect"), { recursive: true })

    expect(await cli(root, ["--ipc-name", basename(endpoint), "widget", "list", "--json"])).toEqual([])
    const created = await result(["widget", "create", "audit", "--preset", "custom"])
    expect(created.code, created.stderr).toBe(0)
    expect(created.stdout).toContain("Created Widget 'audit'")
    expect(Buffer.byteLength(created.stdout)).toBeLessThan(4096)
    for (const args of [["widget", "list", "--json=false"], ["widget", "validate", "audit", "--json=false"]]) {
      const response = await result(args)
      expect(response.code, response.stderr).toBe(0)
      expect(response.stdout).toContain("audit")
      expect(response.stdout).toContain("Valid")
    }
    // Listing and static validation must never execute or print the data script.
    await write(join(root, "widgets/audit/data.js"), `throw new Error("DATA_SCRIPT_MUST_NOT_RUN")`)
    for (const args of [["widget", "list", "--json"], ["widget", "validate", "audit", "--pretty"]]) {
      const response = await result(args)
      expect(response.code, response.stderr).toBe(0)
      expect(JSON.parse(response.stdout)).toEqual([expect.objectContaining({ id: "audit", valid: true })])
      expect(response.stdout).not.toContain("DATA_SCRIPT_MUST_NOT_RUN")
      expect(Buffer.byteLength(response.stdout)).toBeLessThan(4096)
    }
    await write(join(root, "widgets/audit/widget.json"), {})
    const invalid = await result(["widget", "validate", "audit", "--json"])
    expect(invalid.code).toBe(1)
    expect(invalid.stderr).toBe("")
    expect(JSON.parse(invalid.stdout)).toEqual([{ id: "audit", valid: false, error: expect.any(String) }])
    const invalidText = await result(["widget", "validate", "audit", "--json=false"])
    expect(invalidText.code).toBe(1)
    expect(invalidText.stderr).toBe("")
    expect(invalidText.stdout).toContain("Invalid")
    for (const args of [["status", "--json", "--timeout", "0"], ["widget", "list", "--json", "--timeout", "0"], ["widget", "validate", "missing", "--pretty"]]) {
      const response = await result(args)
      expect(response.code).toBe(1)
      expect(response.stdout).toBe("")
      expect(JSON.parse(response.stderr)).toEqual({ error: { message: expect.any(String) } })
    }
    const disconnected = Bun.spawn([entrypoint, "--config-dir", join(root, "offline"), "status", "--json"], { stdout: "pipe", stderr: "pipe" })
    expect(await disconnected.exited).toBe(1)
    expect(await new Response(disconnected.stdout).text()).toBe("")
    expect(JSON.parse(await new Response(disconnected.stderr).text())).toEqual({ error: { message: expect.stringContaining("Cannot connect") } })

    const recent = await result(["log", "--limit", "2", "--json"])
    expect(recent.code, recent.stderr).toBe(0)
    expect(JSON.parse(recent.stdout).length).toBeLessThanOrEqual(2)
    expect(JSON.parse((await result(["log", "--limit", "0", "--json"])).stdout)).toEqual([])
  })
})

it("streams JSON Lines only when log follow is requested and detaches on cancellation", async () => {
  await fixture(async ({ root, endpoint }) => {
    const child = spawn(entrypoint, ["--config-dir", root, "--ipc-name", basename(endpoint), "log", "--follow", "--limit", "0", "--json"], { stdio: ["ignore", "pipe", "pipe"] })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (data) => {
      stdout += data
    })
    child.stderr.on("data", (data) => {
      stderr += data
    })
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject)
      child.once("close", resolve)
    })
    try {
      await new Promise(resolve => setTimeout(resolve, 200))
      await write(join(root, "sources/invalid.json"), { title: "Invalid" })
      await rpcCall(endpoint, "catalog.reload")
      await expect(rpcCall(endpoint, "source.get", { sourceId: "invalid" })).rejects.toThrow("Source is unavailable")
      await eventually(() => stdout.endsWith("\n"))
      const lines = stdout.trim().split("\n")
      expect(lines.length).toBeGreaterThan(0)
      expect(JSON.parse(lines[0]!)).toMatchObject({ level: "warn", target: "newsnext::sources", message: expect.stringContaining("Skipping Source invalid") })
    } finally {
      child.kill("SIGTERM")
      expect(await closed, stderr).toBe(0)
    }
    expect(stderr).toBe("")
  })
})
