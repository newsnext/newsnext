import { createHash } from "node:crypto"
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { RpcPeer } from "./rpc-peer.ts"
import { defaultConfigRoot } from "./server-config.ts"

export function endpointPath(name: string): string {
  if (!name || name.length > 80 || /[\\/\0]/.test(name)) throw new Error("IPC name must be 1–80 characters without path separators")
  if (process.platform === "win32") return `\\\\.\\pipe\\${name}`
  return `/tmp/${name}`
}
export async function rpcCall(endpoint: string, method: string, params: unknown = {}, timeoutMs = 60000, signal?: AbortSignal): Promise<unknown> {
  signal?.throwIfAborted()
  const peer = await RpcPeer.connect(endpoint)
  try {
    return await peer.call(method, params, { timeoutMs, signal })
  } finally {
    peer.destroy()
  }
}

export function defaultIpcName(production = false) {
  return `${appEnvironment(production).ipcPrefix}.${process.getuid?.() ?? createHash("sha256").update(homedir()).digest("hex").slice(0, 12)}`
}

function canonicalPath(path: string): string {
  path = resolve(path)
  try {
    return realpathSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || dirname(path) === path) throw error
    return join(canonicalPath(dirname(path)), basename(path))
  }
}
export function scopedIpcName(database: string, root: string, production = false) {
  const name = defaultIpcName(production)
  const standardRoot = defaultConfigRoot(production)
  const identity = [canonicalPath(database), canonicalPath(root)]
  if (identity[0] === canonicalPath(join(standardRoot, "data", "newsnext.history.db")) && identity[1] === canonicalPath(standardRoot)) return name
  return `${name}.${createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 12)}`
}
