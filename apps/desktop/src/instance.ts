import type { Config } from "../../cli/src/config.ts"
import type { Call } from "../../cli/src/rpc.ts"
import { Database } from "bun:sqlite"
import { chmod, mkdir, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { join } from "node:path"
import process from "node:process"
import { desktopEndpoint } from "../../cli/src/desktop.ts"
import { rpcCall } from "../../cli/src/ipc.ts"
import { RpcPeer } from "../../cli/src/rpc.ts"

export async function desktopInstance(config: Config, background: boolean, handler: Call): Promise<(() => Promise<void>) | undefined> {
  const directory = join(config.root, "runtime", "desktop")
  await mkdir(directory, { recursive: true })
  // An OS-held lock serializes socket replacement and simultaneous browsers.
  // Keep the file's inode stable, including after crashes.
  const lock = new Database(join(directory, "instance.sqlite"), { create: true })
  const endpoint = desktopEndpoint(config.endpoint)
  try {
    lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE")
  } catch (error) {
    lock.close()
    if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error
    const deadline = Date.now() + 20000
    while (true) {
      try {
        await rpcCall(endpoint, background ? "background" : "open", {}, 20000)
        return
      } catch (error) {
        if (Date.now() >= deadline || !["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        await Bun.sleep(50)
      }
    }
  }
  const peers = new Set<RpcPeer>()
  const server = createServer((socket) => {
    const peer = new RpcPeer(socket)
    peers.add(peer)
    peer.once("closed", () => peers.delete(peer))
    peer.handler = handler
  })
  try {
    if (process.platform !== "win32") await rm(endpoint, { force: true })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(endpoint, resolve)
    })
    if (process.platform !== "win32") await chmod(endpoint, 0o600)
  } catch (error) {
    server.close()
    lock.close()
    throw error
  }
  return async () => {
    for (const peer of peers) peer.destroy()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    lock.close()
  }
}
