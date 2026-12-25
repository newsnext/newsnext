import { Buffer } from "node:buffer"
import { basename, join } from "node:path"
import process from "node:process"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { encodeFrame, FrameDecoder } from "@newsnext/tooling/daemon/dev/ipc-framing"
import { fixture, rpcCall, write } from "@newsnext/tooling/daemon/dev/test-fixtures"
import { expect, it, vi } from "bun:test"

const executable = new URL(`../../../apps/cli/dist/newsnext${process.platform === "win32" ? ".exe" : ""}`, import.meta.url).pathname
it("native host authenticates HTTP and rejects Native business traffic", async () => {
  await fixture(async ({ root, path, endpoint }) => {
    // Use the test runner as the launching application, just as a Chromium
    // fork would run the native host with a Chrome extension build.
    await write(join(root, "runtime/browsers.json"), [{
      name: "Test Browser",
      app: process.execPath,
      family: "chromium",
      location: process.platform === "win32" ? "Test Browser" : join(root, "browser-data"),
    }])
    const child = Bun.spawn([executable, "native-host", "--config-dir", root, "--db", path, "--ipc-name", basename(endpoint)], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    const errors = new Response(child.stderr).text()
    const decoder = new FrameDecoder(1024 * 1024)
    const ready = Promise.withResolvers<{ url: string, ticket: string }>()
    const frames: { type: string, message?: string }[] = []
    const reading = (async () => {
      for await (const chunk of child.stdout) {
        for (const raw of decoder.push(Buffer.from(chunk))) {
          const frame = raw as { type: string, url: string, ticket: string }
          frames.push(frame)
          if (frame.type === "ready") ready.resolve(frame)
          if (frame.type === "error") ready.reject(new Error(String(Reflect.get(frame, "message"))))
        }
      }
      decoder.end()
    })()
    child.stdin.write(encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { installationId: "one", browser: "chrome", extensionVersion: "1" } }))
    child.stdin.flush()
    let stream: Response | undefined
    try {
      const bootstrap = await ready.promise
      const authenticate = () => fetch(`${bootstrap.url}/api/browser/session`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket: bootstrap.ticket }) })
      const session = await (await authenticate()).json() as { token: string, browserConnectionId: string }
      expect((await authenticate()).status).toBe(401)
      const headers = { "authorization": `Bearer ${session.token}`, "content-type": "application/json" }
      stream = await fetch(`${bootstrap.url}/api/browser/events`, { headers })
      expect(stream.status).toBe(200)
      expect(session.browserConnectionId).toBeTruthy()
      expect(session.browserConnectionId).not.toBe("one")
      expect(await rpcCall(endpoint, "status")).toMatchObject({
        browsers: [expect.objectContaining({ id: session.browserConnectionId, browser: "Test Browser", connected: true })],
      })
      const badge = await fetch(`${bootstrap.url}/api/browser/rpc`, { method: "POST", headers, body: JSON.stringify({ method: "browser.badge", params: { tabId: 1, url: "https://example.com" } }) })
      expect(await badge.json()).toEqual({ result: { count: 0 } })
      const denied = await fetch(`${bootstrap.url}/api/browser/rpc`, { method: "POST", headers, body: JSON.stringify({ method: "app.state", params: {} }) })
      expect(denied.status).toBe(403)
      child.stdin.write(encodeFrame({ type: "rpc", message: { jsonrpc: "2.0", id: "forbidden", method: "browser.badge", params: {} } }))
      child.stdin.flush()
      await reading
      expect(frames.some(frame => frame.type === "error" && /authentication-only/.test(frame.message ?? ""))).toBe(true)
      expect(await child.exited, await errors).toBe(0)
      await vi.waitFor(async () => expect((await fetch(`${bootstrap.url}/api/browser/events`, { headers })).status).toBe(401))
      await vi.waitFor(async () => {
        expect(await rpcCall(endpoint, "status")).toMatchObject({
          browsers: [expect.objectContaining({ id: session.browserConnectionId, connected: false })],
        })
      })
    } finally {
      await stream?.body?.cancel().catch(() => {})
      child.stdin.end()
      await reading
      await child.exited
    }
  }, { readonly: true })
})
