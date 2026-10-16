import { Buffer } from "node:buffer"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import process from "node:process"
import { expect, it } from "vitest"
import { startDaemon } from "../src/daemon.ts"
import { endpointPath, rpcCall } from "../src/ipc.ts"
import { sdkStream } from "../src/sdk.ts"

it("daemon SDK eval, CLI transport, timeout recovery and duplicate startup", async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), "newsnext-js-daemon-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const database = join(root, "newsnext.history.db")
  const name = `newsnext-js-test-${randomUUID()}`
  const endpoint = endpointPath(name)
  const daemon = await startDaemon({ database, endpoint, create: true })
  try {
    await expect(startDaemon({ database, endpoint, create: true })).rejects.toThrow(/already running/)
    const result = await rpcCall(endpoint, "javascript.eval", { script: "await client.cache.putMany({ namespace: \"test\", entries: [{key: \"key\", value: {ok: true}}] }); return await client.cache.getMany({ namespace: \"test\", keys: [\"key\"] });", timeoutMs: 5000 }) as { stdout: string }
    expect(JSON.parse(result.stdout).key.value.ok).toBe(true)
    const child = spawn(process.execPath, ["dist/cli.js", "--ipc-name", name, "__sdk"], { stdio: ["pipe", "pipe", "pipe"] })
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
    const { createClientWithTransport } = await import(new URL("../vendor/newsnext-sdk.mjs", import.meta.url).href)
    const client = createClientWithTransport((request: object, options: { timeoutMs: number, signal?: AbortSignal }) => sdkStream({ ...request, version: 1, timeoutMs: options.timeoutMs }, {
      call: (method, params, options) => rpcCall(endpoint, method, params, options.timeoutMs, options.signal),
      signal: options.signal,
    }), { timeoutMs: 5000 })
    expect(await client.history.datasetPage({ limit: 1 })).toStrictEqual({ datasets: [], hasMore: false })
    await daemon.database.retain("worker", { fetchedAt: 1000, params: {}, result: { items: [{ url: "a", title: "新闻" }], source: { id: "test:feed", version: 1 } } })
    const datasets = await client.history.datasets()
    expect(datasets).toHaveLength(1)
    const exported: unknown[] = []
    for await (const observation of client.history.export({ datasetId: datasets[0].id })) exported.push(observation)
    expect(exported).toHaveLength(1)
    const stuck = expect(rpcCall(endpoint, "javascript.eval", { script: "while (true) {}", timeoutMs: 20 }, 3000)).rejects.toThrow(/timed out/)
    const status = await rpcCall(endpoint, "status") as { pid: number }
    expect(status.pid).toBe(process.pid)
    await stuck
    const healthy = await rpcCall(endpoint, "javascript.eval", { script: "return 42", timeoutMs: 5000 }) as { stdout: string }
    expect(JSON.parse(healthy.stdout)).toBe(42)
    await expect(rpcCall(endpoint, "actions.execute", {})).rejects.toThrow(/request/)
    for (const method of ["migration.inspect", "migration.search", "migration.retain"]) await expect(rpcCall(endpoint, method)).rejects.toThrow(/Unknown method/)
    await rpcCall(endpoint, "stop")
    await daemon.closed
  } finally {
    await daemon.close()
  }
})
