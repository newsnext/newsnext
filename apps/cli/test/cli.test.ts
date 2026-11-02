import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { configFor } from "@newsnext/daemon/config"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/ipc"
import { createClient, NewsNextError } from "@newsnext/sdk"
import { expect, it, vi } from "vitest"
import { ensureDaemon } from "../../daemon/scripts/dev-service.ts"
import { eventually, fixture, write } from "../../daemon/test/helpers.ts"

const entrypoint = fileURLToPath(new URL(`../dist/newsnext${process.platform === "win32" ? ".exe" : ""}`, import.meta.url))

it("installs its complete skill for agent loading after relocation", async ({ onTestFinished }) => {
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
  for (const topic of [[], ["status"], ["insight", "list"], ["eval"]]) {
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
  for (const reference of ["SKILL.md", "references/sdk.md", "references/history.md", "references/plugins.md", "references/schemas/source/feed.json", "references/examples/custom-html-insight/index.html"]) {
    expect(await readFile(join(skills, "newsnext-sdk", reference), "utf8")).toBe(await readFile(new URL(`../../../skills/newsnext-sdk/${reference}`, import.meta.url), "utf8"))
  }
  const repeated = await run("install-skill", skills)
  expect(repeated.code, repeated.stderr).toBe(0)
  expect(repeated.stdout).toBe(installed.stdout)
  const replaced = await run("install-skill", skills, "--force")
  expect(replaced.code, replaced.stderr).toBe(0)
  expect(replaced.stdout).toBe(installed.stdout)
  await expect(readFile(join(temporary, "unused-config/newsnext.history.db"))).rejects.toThrow()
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
async function developmentDaemon(root: string) {
  const database = join(root, "newsnext.history.db")
  const name = scopedIpcName(database, root)
  return ensureDaemon(configFor(database, endpointPath(name), { root, create: true }), fileURLToPath(new URL("../../daemon/src/daemon.ts", import.meta.url)), name)
}
it("cLI operations connect to explicitly started isolated development daemons", { timeout: 15000 }, async ({ onTestFinished }) => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-cli-scope-"))
  onTestFinished(() => rm(temporary, { recursive: true, force: true }))
  const one = join(temporary, "one")
  const two = join(temporary, "two")
  await mkdir(two)
  await write(join(one, "actions/echo/action.json"), { description: "Echo", inputSchema: { type: "object" }, outputSchema: { type: "object" } })
  await write(join(one, "actions/echo/index.mjs"), "export default async input => input")
  await write(join(one, "sources/login.mjs"), `import { FeedLoginRequiredError } from '@newsnext/sdk/source'; export default { title: 'Login', color: 'slate', feeds: { feed: { loader: { type: 'custom', load: async () => { throw new FeedLoginRequiredError('https://example.com/login'); } } } } };`)
  await write(join(one, "sources/slow.mjs"), "await new Promise(resolve => setTimeout(resolve, 150)); export default { title: 'Slow', color: 'slate', feeds: { feed: { loader: { type: 'custom', load: async () => ({items: []}) } } } }")
  try {
    await developmentDaemon(one)
    const client = createClient({ command: [entrypoint, "--config-dir", one], timeoutMs: 5000 })
    const status = await cli<{ paths: { config: string, sources: string } }>(one, ["status", "--json"])
    expect(status.paths).toMatchObject({ config: one, sources: join(one, "sources") })
    expect(status).not.toHaveProperty("workspace")
    expect(status).not.toHaveProperty("localSources")
    expect((await client.status()).paths).toEqual(status.paths)
    const loginError = await client.actions.feed.load({ feedId: "login:feed" }).catch(error => error)
    expect(loginError).toBeInstanceOf(NewsNextError)
    expect(loginError).toMatchObject({ code: "FEED_LOGIN_REQUIRED", loginUrl: "https://example.com/login" })
    await expect(client.actions.feed.get({ feedId: "login:missing" })).rejects.toMatchObject({ code: "FEED_NOT_FOUND" })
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
    expect((await cli<{ paths: { config: string } }>(alias, ["status", "--json"])).paths.config).toBe(one)
    expect(await cli<string>(one, ["status", "--create"], { success: false })).toMatch(/unknown (?:option|flag)/i)
  } finally {
    await cli(one, ["stop"], { text: true }).catch(() => {})
    await cli(two, ["stop"], { text: true }).catch(() => {})
  }
})
it("ignores synchronized registries while preserving local plugins, Actions and Insights", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "newsnext-registry-cli-"))
  const root = join(temporary, "config")
  await mkdir(root, { recursive: true })
  await write(join(root, "registries.json"), { registries: {}, sources: {} })
  await write(join(root, "runtime/registries/official/sources/shared.json"), { title: "Registry", color: "slate", feeds: { feed: { loader: { type: "rss", url: "https://example.com/feed" } } } })
  await write(join(root, "plugins/demo/plugin.json"), { name: "Demo" })
  await write(join(root, "plugins/demo/sources/plugin-only.json"), { title: "Plugin", color: "slate", feeds: { feed: { loader: { type: "rss", url: "https://example.com/plugin" } } } })
  await write(join(root, "plugins/demo/lib/identity.mjs"), "export const identity = value => value")
  await write(join(root, "plugins/demo/actions/echo/action.json"), { description: "Echo", inputSchema: {}, outputSchema: {} })
  await write(join(root, "plugins/demo/actions/echo/index.mjs"), "import { identity } from '../../lib/identity.mjs'; export default async input => identity(input)")
  await write(join(root, "plugins/demo/insights/sample/insight.json"), { title: "Sample" })
  try {
    await developmentDaemon(root)
    let sources = await cli<{ id: string, title: string }[]>(root, ["eval", "return await client.actions.source.list()"])
    expect(sources.find(source => source.id === "shared")).toBeUndefined()
    const endpoint = endpointPath(scopedIpcName(join(root, "newsnext.history.db"), root))
    await write(join(root, "plugins/demo/sources/shared.json"), { title: "Plugin override", color: "slate", feeds: { feed: { loader: { type: "rss", url: "https://example.com/override" } } } })
    await rpcCall(endpoint, "catalog.reload")
    sources = await cli(root, ["eval", "return await client.actions.source.list()"])
    expect(sources.find(source => source.id === "shared")?.title).toBe("Plugin override")
    await write(join(root, "sources/shared.json"), { title: "Private", color: "slate", feeds: { feed: { loader: { type: "rss", url: "https://example.com/private" } } } })
    await rpcCall(endpoint, "catalog.reload")
    sources = await cli(root, ["eval", "return await client.actions.source.list()"])
    expect(sources.find(source => source.id === "shared")?.title).toBe("Private")
    expect(sources.find(source => source.id === "plugin-only")?.title).toBe("Plugin")
    expect(await cli(root, ["eval", "return await client.plugins.execute('demo.echo', {value:42})"])).toEqual({ value: 42 })
    expect(await cli(root, ["eval", "return await client.plugins.list()"])).toMatchObject([{ id: "demo" }])
    expect(await cli(root, ["insight", "list"])).toMatchObject([{ id: "sample" }])
  } finally {
    await cli(root, ["stop"], { text: true }).catch(() => {})
    await rm(temporary, { recursive: true, force: true })
  }
}, 30000)

it("rejects unknown commands and unsupported flags before creating configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-cli-invalid-"))
  try {
    for (const args of [["unknown"], ["insight", "unknown"], ["start", "--create"], ["start", "--port", "7332"]])
      expect(await cli<string>(root, args, { success: false })).toMatch(/unknown (?:command|option|flag)/i)
    await expect(readFile(join(root, "newsnext.history.db"))).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it("streams SDK frames through the CLI IPC transport", async () => {
  await fixture(async ({ root, path, endpoint }) => {
    const child = spawn(entrypoint, ["--db", path, "--config-dir", root, "--ipc-name", basename(endpoint), "__sdk"], { stdio: ["pipe", "pipe", "pipe"] })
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

it("streams paged exports through one native Go SDK process", async () => {
  await fixture(async ({ root, path, endpoint, daemon }) => {
    const original = daemon.application.call.bind(daemon.application)
    const query = vi.spyOn(daemon.application, "call").mockImplementation(async (method, params, context) => {
      if (method !== "history.query") return original(method, params, context)
      const input = params as { type: string, cursor?: number, observedAt?: number }
      if (input.type === "get") return { completeness: { complete: true }, observation: { observedAt: input.observedAt, value: input.observedAt } }
      return { completeness: { complete: true }, dataset: { lastObservedAt: 3 }, observations: input.cursor ? [{ observedAt: 3 }] : [{ observedAt: 1 }, { observedAt: 2 }], hasMore: !input.cursor, ...(input.cursor ? {} : { nextCursor: 2 }) }
    })
    try {
      const client = createClient({ command: [entrypoint, "--db", path, "--config-dir", root, "--ipc-name", basename(endpoint)], timeoutMs: 5000 })
      const rows = []
      for await (const row of client.history.export({ datasetId: "test" })) rows.push(row)
      expect(rows).toStrictEqual([{ observedAt: 1, value: 1 }, { observedAt: 2, value: 2 }, { observedAt: 3, value: 3 }])
      expect(query.mock.calls.filter(([method, params]) => method === "history.query" && (params as { type: string }).type === "observations")).toHaveLength(2)
    } finally {
      query.mockRestore()
    }
  })
})

it("keeps public command results compact and preserves validation failures as data", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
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
    for (const command of [["start"], ["restart"], ["stop"], ["insight", "create", "ignored"], ["--version"]]) {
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
    const doctor = await result(["doctor", "--json=false"])
    expect(doctor.code, doctor.stderr).toBe(0)
    expect(doctor.stdout).toContain("NewsNext diagnostics")

    expect(await cli(root, ["--ipc-name", basename(endpoint), "insight", "list", "--json"])).toEqual([])
    const created = await result(["insight", "create", "audit", "--preset", "custom"])
    expect(created.code, created.stderr).toBe(0)
    expect(created.stdout).toContain("Created Insight 'audit'")
    expect(Buffer.byteLength(created.stdout)).toBeLessThan(4096)
    for (const args of [["insight", "list", "--json=false"], ["insight", "validate", "audit", "--json=false"]]) {
      const response = await result(args)
      expect(response.code, response.stderr).toBe(0)
      expect(response.stdout).toContain("audit")
      expect(response.stdout).toContain("Valid")
    }
    // Listing and static validation must never execute or print the data script.
    await write(join(root, "insights/audit/data.mjs"), `throw new Error("DATA_SCRIPT_MUST_NOT_RUN")`)
    for (const args of [["insight", "list", "--json"], ["insight", "validate", "audit", "--pretty"]]) {
      const response = await result(args)
      expect(response.code, response.stderr).toBe(0)
      expect(JSON.parse(response.stdout)).toEqual([expect.objectContaining({ id: "audit", valid: true })])
      expect(response.stdout).not.toContain("DATA_SCRIPT_MUST_NOT_RUN")
      expect(Buffer.byteLength(response.stdout)).toBeLessThan(4096)
    }
    await write(join(root, "insights/audit/insight.json"), {})
    const invalid = await result(["insight", "validate", "audit", "--json"])
    expect(invalid.code).toBe(1)
    expect(invalid.stderr).toBe("")
    expect(JSON.parse(invalid.stdout)).toEqual([{ id: "audit", valid: false, error: expect.any(String) }])
    const invalidText = await result(["insight", "validate", "audit", "--json=false"])
    expect(invalidText.code).toBe(1)
    expect(invalidText.stderr).toBe("")
    expect(invalidText.stdout).toContain("Invalid")
    for (const args of [["status", "--json", "--timeout", "0"], ["insight", "list", "--json", "--timeout", "0"], ["insight", "validate", "missing", "--pretty"]]) {
      const response = await result(args)
      expect(response.code).toBe(1)
      expect(response.stdout).toBe("")
      expect(JSON.parse(response.stderr)).toEqual({ error: { message: expect.any(String) } })
    }
    const disconnected = Bun.spawn([entrypoint, "--config-dir", join(root, "offline"), "status", "--json"], { stdout: "pipe", stderr: "pipe" })
    expect(await disconnected.exited).toBe(1)
    expect(await new Response(disconnected.stdout).text()).toBe("")
    expect(JSON.parse(await new Response(disconnected.stderr).text())).toEqual({ error: { message: expect.stringContaining("Cannot connect") } })

    for (let index = 0; index < 100; index++) daemon.application.logs.write("info", "audit", `entry ${index}`)
    const logs = JSON.parse((await result(["log", "--json"])).stdout)
    expect(logs).toHaveLength(50)
    expect(logs[0].message).toBe("entry 50")
    expect(logs.at(-1).message).toBe("entry 99")
    const recent = await result(["log", "--limit", "2", "--json"])
    expect(recent.code, recent.stderr).toBe(0)
    expect(JSON.parse(recent.stdout)).toEqual(logs.slice(-2))
    expect(JSON.parse((await result(["log", "--limit", "0", "--json"])).stdout)).toEqual([])
    const logText = await result(["log", "--limit", "2", "--json=false"])
    expect(logText.code, logText.stderr).toBe(0)
    expect(logText.stdout.trim().split("\n")).toHaveLength(2)
    expect(logText.stdout).toContain("INFO entry 99")
  })
})

it("streams JSON Lines only when log follow is requested and detaches on cancellation", async () => {
  await fixture(async ({ root, endpoint, daemon }) => {
    const logs = daemon.application.logs
    const before = logs.listenerCount("entries")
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
      await eventually(() => logs.listenerCount("entries") > before)
      logs.write("warn", "audit", `live message with "quotes"\nand a newline`)
      await eventually(() => stdout.endsWith("\n"))
      const lines = stdout.trim().split("\n")
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0]!)).toMatchObject({ level: "warn", target: "audit", message: `live message with "quotes"\nand a newline` })
    } finally {
      child.kill("SIGTERM")
      expect(await closed, stderr).toBe(0)
    }
    expect(stderr).toBe("")
    await eventually(() => logs.listenerCount("entries") === before)
  })
})
