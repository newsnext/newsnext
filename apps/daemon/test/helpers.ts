import type { Config } from "../src/tooling/config.ts"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { ensureDaemon } from "../scripts/dev-service.ts"
import { configFor } from "../src/tooling/config.ts"
import { endpointPath, rpcCall } from "../src/tooling/ipc.ts"
import { RpcPeer } from "../src/tooling/rpc.ts"
import { stopDaemon } from "../src/tooling/service.ts"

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
export async function browser(endpoint: string, id: string, handler: (method: string, params: unknown) => Promise<unknown> = async () => []) {
  const peer = await RpcPeer.connect(endpoint)
  const notifications: { method: string, params: unknown }[] = []
  peer.handler = handler
  peer.on("notification", (method, params) => notifications.push({ method, params }))
  const ready = new Promise<Record<string, unknown>>(resolve => peer.on("envelope", (frame) => {
    if (frame.type === "ready" || frame.type === "error") resolve(frame)
  }))
  await peer.send({ type: "register", protocolVersion: PROTOCOL_VERSION, browser: { id, browser: "Test", extensionVersion: "1" } })
  return { peer, ready: await ready, notifications }
}
export async function fixture(fn: (context: { root: string, path: string, endpoint: string }) => Promise<void>, options: { readonly?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "newsnext-native-"))
  const path = join(root, "newsnext.history.db")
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
