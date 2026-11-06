import { createConnection } from "node:net"
import { rpcCall } from "./ipc.ts"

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
    await Bun.sleep(25)
  }
  throw new Error("Daemon did not stop")
}
