import { Buffer } from "node:buffer"
import { join } from "node:path"
import { createClientWithTransport } from "@newsnext/sdk/runtime"
import { expect, it, vi } from "vitest"
import { rpcCall } from "../src/ipc.ts"
import { sdkStream } from "../src/sdk.ts"
import { fixture, write } from "./helpers.ts"

function clientFor(endpoint: string) {
  return createClientWithTransport((request, options) => sdkStream({ ...request, version: 1, timeoutMs: options.timeoutMs }, {
    call: (method, input, options) => rpcCall(endpoint, method, input, options.timeoutMs, options.signal),
    signal: options.signal,
  }), { timeoutMs: 5000 })
}

it("reports the running Server's effective paths through the SDK", async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  await fixture(async ({ daemon, root, endpoint }) => {
    const config = daemon.application.config
    const status = await clientFor(endpoint).status()
    expect(status.paths).toEqual({
      config: root,
      database: config.database,
      sources: join(root, "configured-sources"),
      insights: config.insights,
      actions: config.actions,
      plugins: config.plugins,
      logs: config.logs,
    })
    expect(status.sourceCount).toBe(1)
    expect(status).not.toHaveProperty("workspace")
    expect(status).not.toHaveProperty("localSources")
    expect(Buffer.byteLength(JSON.stringify(status))).toBeLessThan(4096)
    expect(await clientFor(endpoint).actions.source.get({ sourceId: "example" })).toMatchObject({ title: "Source title ".repeat(1000) })
  }, { setup: async (root) => {
    vi.stubEnv("NEWSNEXT_SOURCES_PATH", join(root, "configured-sources"))
    await write(join(root, "configured-sources/example.json"), {
      title: "Source title ".repeat(1000),
      color: "blue",
      feeds: { latest: { loader: { type: "rss", url: "https://example.com/feed.xml" } } },
    })
  } })
})

it("filters Action schemas before returning them over the SDK transport", async () => {
  await fixture(async ({ endpoint }) => {
    const client = clientFor(endpoint)
    const all = await client.actions.list({ timeoutMs: 5000 })
    const boards = await client.actions.list({ prefix: "board." })
    expect(boards).toEqual(all.filter(action => action.name.startsWith("board.")))
    expect(boards.length).toBeGreaterThan(1)

    const selected = await client.actions.list({ name: "liveCard.configure" })
    expect(selected).toEqual([expect.objectContaining({
      name: "liveCard.configure",
      kind: "mutation",
      inputSchema: expect.objectContaining({ type: "object" }),
      outputSchema: expect.objectContaining({ type: "object" }),
    })])
    expect(await client.actions.list({ name: "liveCard.configure", prefix: "board." })).toEqual([])
    expect(await client.actions.list({ name: "missing.action" })).toEqual([])
    await expect(client.actions.list({ prefix: "" })).rejects.toThrow()
    await expect(rpcCall(endpoint, "actions.list", { prefix: "board.", unknown: true })).rejects.toThrow()
  })
})
