import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import { basename } from "node:path"
import process from "node:process"
import { encodeFrame, FrameDecoder } from "@newsnext/daemon/dev/ipc-framing"
import { fixture, rpcCall } from "@newsnext/daemon/dev/test-fixtures"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { expect, it } from "vitest"

const executable = new URL(`../dist/newsnext${process.platform === "win32" ? ".exe" : ""}`, import.meta.url).pathname
it("native Go host relays browser RPC and preserves browser isolation", async () => {
  await fixture(async ({ root, path, endpoint }) => {
    const child = Bun.spawn([executable, "native-host", "--config-dir", root, "--db", path, "--ipc-name", basename(endpoint)], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    const errors = new Response(child.stderr).text()
    const decoder = new FrameDecoder(1024 * 1024)
    const pending = new Map<string, { resolve: (value: unknown) => void, reject: (error: Error) => void }>()
    let ready = false
    const send = (value: unknown) => {
      child.stdin.write(encodeFrame(value))
      child.stdin.flush()
    }
    const reading = (async () => {
      for await (const chunk of child.stdout) {
        for (const raw of decoder.push(Buffer.from(chunk))) {
          const frame = raw as { type: string, message?: { id: string, method?: string, params?: { request: { input: unknown } }, result?: unknown, error?: { message: string } } }
          if (frame.type === "ready") ready = true
          if (frame.type !== "rpc") continue
          const message = frame.message!
          if (message.method === "execute") {
            send({ type: "rpc", message: { jsonrpc: "2.0", id: message.id, result: message.params!.request.input } })
          } else {
            const waiter = pending.get(message.id)
            pending.delete(message.id)
            if (message.error) waiter?.reject(new Error(message.error.message))
            else waiter?.resolve(message.result)
          }
        }
      }
      decoder.end()
    })()
    send({ type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { id: "one", browser: "Test", extensionVersion: "1" } })
    const call = (method: string, params: unknown) => new Promise<unknown>((resolve, reject) => {
      const id = randomUUID()
      pending.set(id, { resolve, reject })
      send({ type: "rpc", message: { jsonrpc: "2.0", id, method, params } })
    })
    try {
      await expect.poll(() => ready, { timeout: 5000 }).toBe(true)
      expect(await call("browser.badge", { tabId: 1, url: "https://example.com" })).toEqual({ count: 0 })
      await expect(call("browser.openRadar", { tabId: 1, url: "https://example.com" })).rejects.toThrow(/Open NewsNext/)
      await expect(call("app.state", {})).rejects.toThrow(/not allowed/)
      await expect(call("sdk.request", { version: 1, method: "app.state" })).rejects.toThrow(/not allowed/)
    } finally {
      child.stdin.end()
      await reading
      expect(await child.exited, await errors).toBe(0)
      await expect.poll(async () => ((await rpcCall(endpoint, "status")) as { browsers: { id: string, connected: boolean }[] }).browsers.some(browser => browser.id === "one" && browser.connected), { timeout: 5000 }).toBe(false)
    }
  }, { readonly: true })
})
