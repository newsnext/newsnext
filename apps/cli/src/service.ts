import type { Config } from "./config.ts"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, open } from "node:fs/promises"
import { createConnection } from "node:net"
import { join } from "node:path"
import process from "node:process"
import { rpcCall } from "./ipc.ts"

export const DAEMON_BUSY_EXIT_CODE = 75

export function launchArgs(config: Config, entrypoint: string, ipcName: string) {
  return [entrypoint, "daemon", "--db", config.database, "--config-dir", config.root, "--ipc-name", ipcName, ...(config.production ? ["--production"] : []), ...(config.create ? ["--create"] : []), ...(config.readonly ? ["--readonly"] : [])]
}
export async function ensureDaemon(config: Config, entrypoint: string, ipcName: string, readyTimeoutMs = 15000) {
  try {
    return await rpcCall(config.endpoint, "status", {}, 1000)
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
  }
  await mkdir(config.logs, { recursive: true })
  const log = await open(join(config.logs, "startup.log"), "a")
  const launch = async () => {
    const child = spawn(process.execPath, launchArgs(config, entrypoint, ipcName), { detached: true, stdio: ["ignore", log.fd, log.fd], windowsHide: true })
    child.unref()
    await once(child, "spawn")
    return child
  }
  try {
    let child = await launch()
    const started = Date.now()
    while (Date.now() - started < readyTimeoutMs) {
      try {
        return await rpcCall(config.endpoint, "status", {}, 500)
      } catch (error) {
        if (!["ENOENT", "ECONNREFUSED", "TIMEOUT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
      }
      if (child.exitCode === DAEMON_BUSY_EXIT_CODE) {
        // The owner may be starting or shutting down. Retry acquisition until
        // its endpoint appears or its database handle has closed.
        child = await launch()
      } else if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Daemon exited during startup; see ${join(config.logs, "startup.log")}`)
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error(`Daemon is still initializing; see ${join(config.logs, "startup.log")}`)
  } finally {
    await log.close()
  }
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
