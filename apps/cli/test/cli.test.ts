import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import { commandHelp, validateCommand } from "../src/commands.ts"
import { write } from "./helpers.ts"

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
it("command help and validation expose usage rather than ignoring arguments", () => {
  expect(commandHelp(["action", "run"])).toMatch(/NAME_OR_DIRECTORY/)
  expect(commandHelp(["search"])).toMatch(/daemon Workspace/)
  expect(() => validateCommand(["status"], { "wait-ready": "10" })).toThrow(/not supported/)
  expect(() => validateCommand(["eval", "return 1", "ignored"], {})).toThrow(/Use newsnext eval/)
  expect(() => validateCommand(["action", "list", "ignored"], {})).toThrow(/Use newsnext action list/)
  expect(() => validateCommand(["start"], { readonly: true, create: true })).toThrow(/cannot be combined/)
  for (const command of ["plugin", "action", "insight"]) {
    expect(() => validateCommand([command, "install", "official/demo"], {})).toThrow(/Unknown command/)
    expect(() => validateCommand([command, "uninstall", "demo"], {})).toThrow(/Unknown command/)
  }
})
it("cold Action discovery and custom configurations use independent daemons", { timeout: 15000 }, async ({ onTestFinished }) => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-cli-scope-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const one = join(temporary, "one")
  const two = join(temporary, "two")
  await mkdir(two)
  await write(join(one, "actions/echo/action.json"), { description: "Echo", inputSchema: { type: "object" }, outputSchema: { type: "object" } })
  await write(join(one, "actions/echo/index.mjs"), "export default async input => input")
  await write(join(one, "sources/slow.mjs"), "await new Promise(resolve => setTimeout(resolve, 150)); export default { title: 'Slow', color: 'slate', sources: { feed: { loader: { type: 'custom', load: async () => ({items: []}) } } } }")
  try {
    expect((await cli<{ name: string }[]>(one, ["action", "list", "--create"])).map((action: { name: string }) => action.name)).toStrictEqual(["echo"])
    await cli(one, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"one\"}]}); return true"])
    await cli(two, ["start", "--create"])
    await cli(two, ["eval", "await client.cache.putMany({namespace:\"scope\",entries:[{key:\"key\",value:\"two\"}]}); return true"])
    const read = "return (await client.cache.getMany({namespace:\"scope\",keys:[\"key\"]})).key.value"
    expect(await cli(one, ["eval", read])).toBe("one")
    expect(await cli(two, ["eval", read])).toBe("two")
    expect(await cli(one, ["action", "run", "echo", "--input", "{\"value\":42}"])).toStrictEqual({ value: 42 })
    const alias = join(temporary, "alias")
    await symlink(one, alias, "junction")
    expect(await cli(alias, ["eval", read])).toBe("one")
    expect(await cli<string>(one, ["status", "--wait-ready", "1"], { success: false })).toMatch(/not supported/)
  } finally {
    await cli(one, ["stop"]).catch(() => {})
    await cli(two, ["stop"]).catch(() => {})
  }
})
it("custom Native Messaging hosts keep separate launchers and reject invalid names", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-native-registration-"))
  try {
    const first = await cli<{ launcher: string }>(root, ["install-native-host", "--current-dir", "--host-name", "app.newsnext.app.host.one", "--ipc-name", "one"])
    const original = await readFile(first.launcher)
    const second = await cli<{ launcher: string }>(root, ["install-native-host", "--current-dir", "--host-name", "app.newsnext.app.host.two", "--ipc-name", "two"])
    expect(first.launcher).not.toBe(second.launcher)
    expect(await readFile(first.launcher)).toStrictEqual(original)
    if (process.platform !== "win32") expect(await readFile(second.launcher, "utf8")).toMatch(/two/)
    expect(await cli<string>(root, ["install-native-host", "--current-dir", "--host-name", "../escape"], { success: false })).toMatch(/Invalid Native Messaging/)
    expect(await cli<string>(root, ["doctor", "--host-name", "../escape"], { success: false })).toMatch(/Invalid Native Messaging/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("manages registry Sources while preserving local plugins, Actions and Insights", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-registry-cli-"))
  const root = join(temporary, "config")
  const repository = join(temporary, "registry")
  await mkdir(root, { recursive: true })
  await write(join(root, "registries.json"), { registries: {}, sources: {} })
  await write(join(repository, "sources/shared.json"), { title: "Registry", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/feed" } } } })
  await write(join(root, "plugins/demo/plugin.json"), { name: "Demo" })
  await write(join(root, "plugins/demo/sources/plugin-only.json"), { title: "Plugin", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/plugin" } } } })
  await write(join(root, "plugins/demo/lib/identity.mjs"), "export const identity = value => value")
  await write(join(root, "plugins/demo/actions/echo/action.json"), { description: "Echo", inputSchema: {}, outputSchema: {} })
  await write(join(root, "plugins/demo/actions/echo/index.mjs"), "import { identity } from '../../lib/identity.mjs'; export default async input => identity(input)")
  await write(join(root, "plugins/demo/insights/sample/insight.json"), { title: "Sample" })
  try {
    await cli(root, ["registry", "add", "official", repository])
    let status = await cli<{ localSources: Record<string, { provider: { title: string } }> }>(root, ["rpc", "status"])
    expect(status.localSources.shared!.provider.title).toBe("Registry")
    await write(join(root, "plugins/demo/sources/shared.json"), { title: "Plugin override", sources: {} })
    await cli(root, ["registry", "update", "official"])
    status = await cli(root, ["rpc", "status"])
    expect(status.localSources.shared!.provider.title).toBe("Plugin override")
    await write(join(root, "sources/shared.json"), { title: "Private", color: "slate", sources: { feed: { loader: { type: "rss", url: "https://example.com/private" } } } })
    await cli(root, ["registry", "update", "official"])
    status = await cli(root, ["rpc", "status"])
    expect(status.localSources.shared!.provider.title).toBe("Private")
    expect(status.localSources["plugin-only"]!.provider.title).toBe("Plugin")
    expect(await cli(root, ["action", "run", "demo.echo", "--input", "{\"value\":42}"])).toEqual({ value: 42 })
    expect(await cli(root, ["eval", "return await client.plugins.list()"])).toMatchObject([{ id: "demo" }])
    expect(await cli(root, ["insight", "list"])).toMatchObject([{ id: "sample" }])
    await cli(root, ["registry", "remove", "official"])
    expect(await cli(root, ["registry", "list"])).toEqual([])
    status = await cli(root, ["rpc", "status"])
    expect(status.localSources["plugin-only"]!.provider.title).toBe("Plugin")
    expect(status.localSources.shared!.provider.title).toBe("Private")
  } finally {
    await cli(root, ["stop"]).catch(() => {})
    await rm(temporary, { recursive: true, force: true })
  }
}, 30000)

it("lists the preconfigured official registry in a fresh configuration without fetching it", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-default-registry-cli-"))
  try {
    expect(await cli(root, ["registry", "list"])).toEqual([{ name: "official", url: "https://github.com/newsnext/registry" }])
    await expect(readFile(join(root, "registries.json"))).rejects.toThrow()
  } finally {
    await cli(root, ["stop"]).catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})
