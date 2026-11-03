import type { ApplicationData } from "@newsnext/sdk/models"
import type { DaemonOptions } from "../src/daemon.ts"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { startDaemon } from "../src/daemon.ts"
import { Database } from "../src/database/index.ts"
import { endpointPath } from "../src/ipc.ts"
import { RpcPeer } from "../src/rpc.ts"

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
export function workspace(): ApplicationData {
  return { version: 14, boardOrder: ["board"], boards: { board: { name: "Board", color: "slate", layer: "now", createdAt: 1, nowLayer: { liveCards: ["a", "z"] }, nextLayer: { liveWidgets: [] } } }, liveCards: { a: { historyScopeId: "one", feedId: "test:feed", createdAt: 1, patch: {}, source: { title: "Test", color: "slate" } }, z: { historyScopeId: "two", feedId: "test:second", createdAt: 1, patch: {}, source: { title: "Test", color: "slate" } } }, liveWidgets: {} }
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
export async function fixture(fn: (context: { root: string, path: string, endpoint: string, daemon: Awaited<ReturnType<typeof startDaemon>> }) => Promise<void>, options: { readonly?: boolean, frontendOrigin?: string, desktopToken?: string, onOpenRadar?: DaemonOptions["onOpenRadar"], setup?: (root: string, db: Database) => Promise<void> } = {}) {
  const root = await mkdtemp(join(tmpdir(), "newsnext-full-"))
  try {
    const path = join(root, "newsnext.history.db")
    const seed = await Database.open(path, { create: true })
    try {
      await options.setup?.(root, seed)
    } finally {
      await seed.close()
    }
    const endpoint = endpointPath(`newsnext-full-${randomUUID()}`)
    const daemon = await startDaemon({ database: path, root, endpoint, readonly: options.readonly, frontendOrigin: options.frontendOrigin, desktopToken: options.desktopToken, onOpenRadar: options.onOpenRadar })
    try {
      await fn({ root, path, endpoint, daemon })
    } finally {
      await daemon.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
