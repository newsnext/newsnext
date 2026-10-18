import type { CommandArgs, CommandHandlers } from "../src/commands.ts"
import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { bundledProduction, configFor } from "@newsnext/daemon/config"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/ipc"
import { createClient, NewsNextError } from "@newsnext/sdk"
import { renderUsage, runCommand } from "citty"
import { expect, it } from "vitest"
import { ensureDaemon } from "../../daemon/scripts/dev-service.ts"
import { fixture, write } from "../../daemon/test/helpers.ts"
import { createCLI } from "../src/commands.ts"

const entrypoint = fileURLToPath(new URL("../dist/cli.js", import.meta.url))
async function cli<T = unknown>(root: string, args: string[], options: { cwd?: string, success?: boolean } = {}) {
  const child = spawn(process.execPath, [entrypoint, "--config-dir", root, ...args], { cwd: options.cwd ?? root, stdio: ["ignore", "pipe", "pipe"] })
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
    return (stdout.trim() ? JSON.parse(stdout) : null) as T
  }
  expect(code).not.toBe(0)
  return stderr as T
}
async function developmentDaemon(root: string) {
  const database = join(root, "newsnext.history.db")
  const name = scopedIpcName(database, root)
  return ensureDaemon(configFor(database, endpointPath(name), { root, create: true }), fileURLToPath(new URL("../../daemon/dist/daemon.js", import.meta.url)), name)
}
it("cLI operations connect to explicitly started isolated development daemons", { timeout: 15000 }, async ({ onTestFinished }) => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-cli-scope-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const one = join(temporary, "one")
  const two = join(temporary, "two")
  await mkdir(two)
  await write(join(one, "actions/echo/action.json"), { description: "Echo", inputSchema: { type: "object" }, outputSchema: { type: "object" } })
  await write(join(one, "actions/echo/index.mjs"), "export default async input => input")
  await write(join(one, "sources/login.mjs"), `import { SourceLoginRequiredError } from '@newsnext/sdk/source'; export default { title: 'Login', color: 'slate', sources: { feed: { loader: { type: 'custom', load: async () => { throw new SourceLoginRequiredError('https://example.com/login'); } } } } };`)
  await write(join(one, "sources/slow.mjs"), "await new Promise(resolve => setTimeout(resolve, 150)); export default { title: 'Slow', color: 'slate', sources: { feed: { loader: { type: 'custom', load: async () => ({items: []}) } } } }")
  try {
    await developmentDaemon(one)
    const client = createClient({ command: [process.execPath, entrypoint, "--config-dir", one], timeoutMs: 5000 })
    const loginError = await client.actions.source.load({ sourceId: "login:feed" }).catch(error => error)
    expect(loginError).toBeInstanceOf(NewsNextError)
    expect(loginError).toMatchObject({ code: "SOURCE_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
    await expect(client.actions.source.get({ sourceId: "login:missing" })).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" })
    expect((await cli<{ name: string }[]>(one, ["eval", "return await client.localActions.list()"])).map((action: { name: string }) => action.name)).toStrictEqual(["echo"])
    await cli(one, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"one\"}]}); return true"])
    await developmentDaemon(two)
    await cli(two, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"two\"}]}); return true"])
    const read = "return (await client.cache.getMany({namespace:\"scope\",keys:[\"key\"]})).key.value"
    expect(await cli(one, ["eval", read])).toBe("one")
    expect(await cli(two, ["eval", read])).toBe("two")
    expect(await cli(one, ["eval", "return await client.localActions.execute('echo', {value:42})"])).toStrictEqual({ value: 42 })
    const alias = join(temporary, "alias")
    await symlink(one, alias, "junction")
    expect(await cli(alias, ["eval", read])).toBe("one")
    expect(await cli<string>(one, ["status", "--create"], { success: false })).toMatch(/Unknown option/)
  } finally {
    await cli(one, ["stop"]).catch(() => {})
    await cli(two, ["stop"]).catch(() => {})
  }
})
it("custom Native Messaging hosts keep separate launchers and reject invalid names", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-native-registration-"))
  try {
    const first = await cli<{ launcher: string }>(root, ["install-native-host", "--current-dir", "chromium-based", "--host-name", "app.newsnext.app.host.one", "--ipc-name", "one"])
    const original = await readFile(first.launcher)
    const second = await cli<{ launcher: string }>(root, ["install-native-host", "--current-dir", "chromium-based", "--host-name", "app.newsnext.app.host.two", "--ipc-name", "two"])
    expect(first.launcher).not.toBe(second.launcher)
    expect(await readFile(first.launcher)).toStrictEqual(original)
    if (process.platform !== "win32") expect(await readFile(second.launcher, "utf8")).toMatch(/two/)
    expect(await cli<string>(root, ["install-native-host", "--current-dir", "chromium-based", "--host-name", "../escape"], { success: false })).toMatch(/Invalid Native Messaging/)
    expect(await cli<string>(root, ["doctor", "--host-name", "../escape"], { success: false })).toMatch(/Invalid Native Messaging/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("ignores synchronized registries while preserving local plugins, Actions and Insights", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-registry-cli-"))
  const root = join(temporary, "config")
  await mkdir(root, { recursive: true })
  await write(join(root, "registries.json"), { registries: {}, sources: {} })
  await write(join(root, "runtime/registries/official/sources/shared.json"), { title: "Registry", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/feed" } } } })
  await write(join(root, "plugins/demo/plugin.json"), { name: "Demo" })
  await write(join(root, "plugins/demo/sources/plugin-only.json"), { title: "Plugin", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/plugin" } } } })
  await write(join(root, "plugins/demo/lib/identity.mjs"), "export const identity = value => value")
  await write(join(root, "plugins/demo/actions/echo/action.json"), { description: "Echo", inputSchema: {}, outputSchema: {} })
  await write(join(root, "plugins/demo/actions/echo/index.mjs"), "import { identity } from '../../lib/identity.mjs'; export default async input => identity(input)")
  await write(join(root, "plugins/demo/insights/sample/insight.json"), { title: "Sample" })
  try {
    await developmentDaemon(root)
    let status = await cli<{ localSources: Record<string, { provider: { title: string } }> }>(root, ["eval", "return await client.status()"])
    expect(status.localSources.shared).toBeUndefined()
    const endpoint = endpointPath(scopedIpcName(join(root, "newsnext.history.db"), root))
    await write(join(root, "plugins/demo/sources/shared.json"), { title: "Plugin override", color: "slate", sources: {} })
    await rpcCall(endpoint, "catalog.reload")
    status = await cli(root, ["eval", "return await client.status()"])
    expect(status.localSources.shared!.provider.title).toBe("Plugin override")
    await write(join(root, "sources/shared.json"), { title: "Private", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/private" } } } })
    await rpcCall(endpoint, "catalog.reload")
    status = await cli(root, ["eval", "return await client.status()"])
    expect(status.localSources.shared!.provider.title).toBe("Private")
    expect(status.localSources["plugin-only"]!.provider.title).toBe("Plugin")
    expect(await cli(root, ["eval", "return await client.plugins.execute('demo.echo', {value:42})"])).toEqual({ value: 42 })
    expect(await cli(root, ["eval", "return await client.plugins.list()"])).toMatchObject([{ id: "demo" }])
    expect(await cli(root, ["insight", "list"])).toMatchObject([{ id: "sample" }])
  } finally {
    await cli(root, ["stop"]).catch(() => {})
    await rm(temporary, { recursive: true, force: true })
  }
}, 30000)

it("rejects unknown commands and unsupported flags before creating configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-cli-invalid-"))
  try {
    for (const args of [["unknown"], ["insight", "unknown"], ["start", "--create"], ["start", "--port", "7332"]])
      expect(await cli<string>(root, args, { success: false })).toMatch(/Unknown command|Unknown option/)
    await expect(readFile(join(root, "newsnext.history.db"))).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("selects the App configuration from bundle metadata rather than the CLI installation path", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-cli-bundle-"))
  const resources = join(root, "Renamed App.app", "Contents", "Resources")
  const entrypoint = join(resources, "app", "daemon", "cli.js")
  try {
    await write(join(resources, "build.json"), { buildEnvironment: "dev" })
    expect(bundledProduction(entrypoint)).toBe(false)
    await write(join(resources, "build.json"), { buildEnvironment: "stable" })
    expect(bundledProduction(entrypoint)).toBe(true)
    expect(bundledProduction(join(root, "src", "cli.ts"))).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("uses citty commands while preserving strict flags, inherited options and machine entrypoints", async () => {
  const calls: { name: string, args: CommandArgs }[] = []
  const handlers = new Proxy({} as CommandHandlers, { get: (_, name: string) => (args: CommandArgs) => {
    calls.push({ name, args })
  } })
  const main = createCLI(handlers)
  const run = (args: string[]) => runCommand(main, { rawArgs: args })
  for (const args of [["log", "--pretty"], ["--pretty", "log"], ["status", "--input", "{}"], ["insight", "validate", "--run"], ["insight", "validate", "--param", "a=1"], ["status", "--typo"], ["--typo", "status"], ["insight", "--typo", "list"]])
    await expect(run(args)).rejects.toThrow(/Unknown option|not supported/)
  await expect(run(["eval", "return 1", "ignored"])).rejects.toThrow(/Unexpected argument/)
  await expect(run(["insight", "create"])).rejects.toThrow(/Missing required positional/)
  await expect(run(["insight", "create", "demo", "--preset", "invalid"])).rejects.toThrow(/Invalid value/)
  await expect(run(["action", "run", "echo"])).rejects.toThrow(/Unknown command/)
  expect(calls).toEqual([])
  await run(["--config-dir", "/tmp/example", "eval", "return 1", "--pretty"])
  expect(calls.at(-1)).toMatchObject({ name: "eval", args: { "config-dir": "/tmp/example", "script": "return 1", "pretty": true } })
  await run(["insight", "--config-dir", "/tmp/nested", "create", "demo"])
  expect(calls.at(-1)).toMatchObject({ name: "insight.create", args: { "config-dir": "/tmp/nested", "id": "demo", "preset": "live-card" } })
  await run(["install-native-host", "--current-dir", "chromium-based"])
  expect(calls.at(-1)?.args["current-dir"]).toBe("chromium-based")
  await run(["__sdk", "--ipc-name", "isolated"])
  expect(calls.at(-1)).toMatchObject({ name: "__sdk", args: { "ipc-name": "isolated" } })
  await expect(run(["native-host", "--create"])).rejects.toThrow(/Unknown option/)
  await expect(run(["native-host", "--readonly"])).rejects.toThrow(/Unknown option/)
  await run(["native-host", "chrome-extension://example", "/tmp/manifest.json"])
  expect(calls.at(-1)?.args._).toEqual(["chrome-extension://example", "/tmp/manifest.json"])
  expect(await renderUsage(main)).not.toMatch(/__sdk|__daemon|install-skill|db inspect|action|history/)
})

it("streams SDK frames through the CLI IPC transport", async () => {
  await fixture(async ({ root, path, endpoint }) => {
    const child = spawn(process.execPath, [entrypoint, "--db", path, "--config-dir", root, "--ipc-name", basename(endpoint), "__sdk"], { stdio: ["pipe", "pipe", "pipe"] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on("data", chunk => stdout.push(chunk))
    child.stderr.on("data", chunk => stderr.push(chunk))
    const completion = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject)
      child.on("close", resolve)
    })
    child.stdin.end(JSON.stringify({ version: 1, method: "history.query", query: { type: "datasets" }, timeoutMs: 5000 }))
    expect(await completion, Buffer.concat(stderr).toString()).toBe(0)
    const frames = Buffer.concat(stdout).toString().trim().split("\n").map(line => JSON.parse(line))
    expect(frames).toStrictEqual([{ version: 1, type: "data", data: { datasets: [], hasMore: false } }, { version: 1, type: "end" }])
  })
})
