import type { Config } from "./config.ts"
import { createConnection } from "node:net"
import { ensureDesktop } from "./desktop.ts"
import { rpcCall } from "./ipc.ts"

/** Connect through the App; never create a second standalone daemon. */
export async function ensureApp(config: Config, entrypoint: string) {
  try {
    return await rpcCall(config.endpoint, "status", {}, 1000)
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
  }
  if (!await ensureDesktop(config, entrypoint))
    throw new Error("NewsNext App is unavailable. Open or build the desktop App first.")
  return rpcCall(config.endpoint, "status")
}

export async function stopDaemon(endpoint: string, timeoutMs = 60000) {
  try {
    await rpcCall(endpoint, "stop", {}, timeoutMs)
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
    return
  }
  for (let i = 0; i < 200; i++) {
    const available = await new Promise<boolean>((resolve) => {
      const socket = createConnection(endpoint)
      socket.once("connect", () => {
        socket.destroy()
        resolve(true)
      })
      socket.once("error", () => resolve(false))
    })
    if (!available) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error("Daemon did not stop")
}
