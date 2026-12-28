import type { Config } from "./server-config.ts"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseHostMessage, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { endpointPath, rpcCall } from "./ipc-client.ts"
import { RpcPeer } from "./rpc-peer.ts"
import { configFor } from "./server-config.ts"
import { ensureDaemon, stopDaemon } from "./server-process.ts"

export async function write(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof value === "string" ? value : JSON.stringify(value))
}
export async function eventually(check: () => boolean | Promise<boolean>, timeout = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error("Condition did not become true")
}
type BrowserHandler = (method: string, params: unknown) => Promise<unknown>

export async function browser(endpoint: string, installationId: string, handler?: BrowserHandler) {
  const peer = await RpcPeer.connect(endpoint)
  const ready = new Promise<Record<string, unknown>>(resolve => peer.on("envelope", (frame) => {
    if (frame.type === "ready" || frame.type === "error") resolve(frame)
  }))
  await peer.send({ type: "register", protocolVersion: PROTOCOL_VERSION, browser: { installationId, browser: "Test", extensionVersion: "1" } })
  const bootstrap = parseHostMessage(await ready)
  if (bootstrap.type === "error") throw new Error(bootstrap.message)
  const controller = new AbortController()
  peer.on("closed", () => controller.abort())
  await connectBrowser(bootstrap, controller.signal, handler)
  return { peer, ready: bootstrap }
}

export async function connectBrowser({ url, ticket }: { url: string, ticket: string }, signal: AbortSignal, handler: BrowserHandler = async () => []) {
  const sessionResponse = await fetch(`${url}/api/browser/session`, { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket }) })
  if (!sessionResponse.ok) throw new Error(`Browser session failed: ${sessionResponse.status}`)
  const session = await sessionResponse.json() as { token: string }
  const send = (path: string, init: RequestInit = {}) => fetch(`${url}${path}`, { ...init, signal, headers: { authorization: `Bearer ${session.token}`, ...init.headers } })
  const response = await send("/api/browser/events")
  if (!response.ok || !response.body) throw new Error(`Browser events failed: ${response.status}`)
  const connected = Promise.withResolvers<void>()
  const reader = response.body.getReader()
  void (async () => {
    let buffer = ""
    const decoder = new TextDecoder()
    while (true) {
      const read = await reader.read()
      if (read.done) {
        connected.reject(new Error("Browser stream closed before ready"))
        return
      }
      buffer += decoder.decode(read.value, { stream: true })
      let end = buffer.indexOf("\n\n")
      while (end >= 0) {
        const frame = JSON.parse(buffer.slice(6, end)) as { type: string, id: string, request: { name: string, input: unknown } }
        buffer = buffer.slice(end + 2)
        end = buffer.indexOf("\n\n")
        if (frame.type === "ready") connected.resolve()
        if (frame.type !== "execute") continue
        void (async () => {
          const value = await handler("execute", { request: frame.request })
          const upstream = value instanceof Response ? value : undefined
          const result = upstream ? { status: upstream.status, statusText: upstream.statusText, headers: [...upstream.headers], url: upstream.url || "https://example.com/feed" } : value
          await send("/api/browser/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: frame.id, result }) })
          if (upstream) {
            const body = new Uint8Array(await upstream.arrayBuffer())
            let sequence = 0
            for (let offset = 0; offset < body.length; offset += 256 * 1024) await send(`/api/browser/requests/${frame.id}/body`, { method: "POST", headers: { "x-newsnext-sequence": String(sequence++) }, body: body.slice(offset, offset + 256 * 1024) })
            await send(`/api/browser/requests/${frame.id}/body`, { method: "POST", headers: { "x-newsnext-sequence": String(sequence), "x-newsnext-final": "1" } })
          }
        })().catch(() => {})
      }
    }
  })().catch(error => connected.reject(error))
  await connected.promise
}
export async function fixture(fn: (context: { root: string, path: string, endpoint: string }) => Promise<void>, options: { readonly?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "newsnext-native-"))
  const path = join(root, "data", "newsnext.history.db")
  const name = `newsnext-native-${randomUUID()}`
  const endpoint = endpointPath(name)
  const config: Config = configFor(path, endpoint, { root, create: true })
  try {
    await ensureDaemon(config)
    if (options.readonly) {
      await stopDaemon(endpoint)
      await ensureDaemon({ ...config, create: false, readonly: true })
    }
    await fn({ root, path, endpoint })
  } finally {
    await stopDaemon(endpoint).catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
}
export { rpcCall }
