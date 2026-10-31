import type { Config } from "@newsnext/daemon/config"
import type { Call } from "@newsnext/daemon/rpc"
import { Database } from "bun:sqlite"
import { chmod, mkdir, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { join } from "node:path"
import process from "node:process"
import { desktopEndpoint } from "@newsnext/daemon/desktop"
import { rpcCall } from "@newsnext/daemon/ipc"
import { RpcPeer } from "@newsnext/daemon/rpc"

export async function desktopInstance(config: Config, background: boolean, handler: Call): Promise<(() => Promise<void>) | undefined> {
  const directory = join(config.root, "runtime", "desktop")
  await mkdir(directory, { recursive: true })
  // An OS-held lock serializes socket replacement and simultaneous browsers.
  // Keep the file's inode stable, including after crashes.
  const lock = new Database(join(directory, "instance.sqlite"), { create: true })
  const endpoint = desktopEndpoint(config.endpoint)
  const deadline = Date.now() + 20000
  try {
    while (true) {
      try {
        lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE")
        break
      } catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error
        try {
          await rpcCall(endpoint, background ? "background" : "open", {}, 20000)
          lock.close()
          return
        } catch (error) {
          if (Date.now() >= deadline || !["ENOENT", "ECONNREFUSED", "RPC_DISCONNECTED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        }
        // A dead Go parent may leave its child cleaning up. Retry the lock
        // after that child releases it instead of waiting on a retired socket.
        await Bun.sleep(50)
      }
    }
  } catch (error) {
    lock.close()
    throw error
  }
  const peers = new Set<InstanceType<typeof RpcPeer>>()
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
