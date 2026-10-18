import { randomUUID } from "node:crypto"
import { resolve } from "node:path"
import { PassThrough, Writable } from "node:stream"
import { configFor } from "@newsnext/daemon/config"
import { encodeFrame, FrameDecoder } from "@newsnext/daemon/framing"
import { launcherText } from "@newsnext/daemon/launcher"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { expect, it } from "vitest"
import { fixture } from "../../daemon/test/helpers.ts"
import { manifestPath, nativeManifest } from "../src/install.ts"
import { nativeHost, nativeWrite } from "../src/native.ts"

it("native chunks reconstruct large Unicode messages within browser frame limits", async () => {
  const frames: unknown[] = []
  const decoder = new FrameDecoder(1024 * 1024)
  const output = new Writable({ write(chunk, _encoding, callback) {
    frames.push(...decoder.push(chunk))
    callback()
  } })
  const message = { type: "rpc", message: { jsonrpc: "2.0", id: "large", result: "新闻🌍".repeat(220000) } }
  await nativeWrite(output, message)
  decoder.end()
  const chunks = frames as { type: string, index: number, total: number, data: string }[]
  expect.assert(chunks.length > 1)
  expect.assert(chunks.every((chunk, i) => chunk.type === "chunk" && chunk.index === i && chunk.total === chunks.length))
  expect(JSON.parse(chunks.map(chunk => chunk.data).join(""))).toStrictEqual(message)
})
it("native messaging relays browser environment RPC and issues popup tickets", async () => {
  await fixture(async ({ root, path, endpoint, daemon }) => {
    const input = new PassThrough()
    const output = new PassThrough()
    const decoder = new FrameDecoder(1024 * 1024)
    const pending = new Map<string, { resolve: (value: unknown) => void, reject: (error: Error) => void }>()
    let ready = false
    output.on("data", (chunk) => {
      for (const raw of decoder.push(chunk)) {
        const frame = raw as { type: string, message?: { id: string, method?: string, params?: { request: { input: unknown } }, result?: unknown, error?: { message: string } } }
        if (frame.type === "ready") ready = true
        if (frame.type !== "rpc") continue
        const message = frame.message!
        if (message.method === "execute") {
          input.write(encodeFrame({ type: "rpc", message: { jsonrpc: "2.0", id: message.id, result: message.params!.request.input } }))
        } else if (pending.has(message.id)) {
          const waiter = pending.get(message.id)!
          pending.delete(message.id)
          if (message.error) waiter.reject(new Error(message.error.message))
          else waiter.resolve(message.result)
        }
      }
    })
    const running = nativeHost(configFor(path, endpoint, { root, readonly: true }), resolve("src/cli.ts"), input, output)
    input.write(encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION, worker: { id: "one", browser: "Test", extensionVersion: "1" } }))
    const call = (method: string, params: unknown) => new Promise<unknown>((resolve, reject) => {
      const id = randomUUID()
      pending.set(id, { resolve, reject })
      input.write(encodeFrame({ type: "rpc", message: { jsonrpc: "2.0", id, method, params } }))
    })
    try {
      await expect.poll(() => ready, { timeout: 5000 }).toBe(true)
      const popup = await call("worker.popup", { tabId: 1, url: "https://example.com", title: "Test" }) as { url: string }
      expect(popup.url).toMatch(/radar\.html#ticket=/)
      await expect(call("app.state", {})).rejects.toThrow(/not allowed/)
      const result = await daemon.application.workers.execute({ name: "worker.fetch", input: { url: "https://example.com" } }, "one")
      expect(result.result).toStrictEqual({ ok: true, data: { url: "https://example.com" } })
    } finally {
      input.end()
      await running
      await expect.poll(() => daemon.application.workers.clients.has("one"), { timeout: 5000 }).toBe(false)
    }
  }, { readonly: true })
})
it("native manifest authorizations and Unix launcher quoting are deterministic", () => {
  const chromium = nativeManifest("/host")
  const firefox = nativeManifest("/host", true)
  const chromiumProduction = nativeManifest("/host", false, true)
  const firefoxProduction = nativeManifest("/host", true, true)
  expect.assert("allowed_origins" in chromium)
  expect(chromium.allowed_origins).toStrictEqual(["chrome-extension://fffbhllnihbpeaamlkppjajalnnaoloh/"])
  expect.assert("allowed_origins" in chromiumProduction)
  expect(chromiumProduction.allowed_origins).toStrictEqual(["chrome-extension://fppbjgiponeofihahmcpcembmhbkandh/"])
  expect(chromium.name).toBe("app.newsnext.app.host.dev")
  expect(chromiumProduction.name).toBe("app.newsnext.app.host")
  expect.assert("allowed_extensions" in firefoxProduction)
  expect(firefoxProduction.allowed_extensions).toStrictEqual(["app@newsnext.app"])
  expect.assert("allowed_extensions" in firefox)
  expect(firefox.allowed_extensions).toStrictEqual(["app-dev@newsnext.app"])
  expect(launcherText("/bun path", ["/cli path", "a'b"])).toMatch(/'a'\\''b'/)
  expect(manifestPath("firefox", "app.newsnext.app.host.dev", "linux", "/user")).toMatch(/\.mozilla\/native-messaging-hosts/)
  expect(() => manifestPath("arc", "app.newsnext.app.host.dev", "linux", "/user")).toThrow(/unsupported/)
})
