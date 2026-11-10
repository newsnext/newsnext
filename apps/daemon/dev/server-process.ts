import type { Config } from "./server-config.ts"
import { mkdir, open } from "node:fs/promises"
import { createConnection } from "node:net"
import { join, resolve } from "node:path"
import process from "node:process"
import { daemonBuildDirectory } from "../scripts/build.ts"
import { rpcCall } from "./ipc-client.ts"

export const DAEMON_BUSY_EXIT_CODE = 75
export async function ensureDaemon(config: Config, readyTimeoutMs = 15000) {
  try {
    return await rpcCall(config.endpoint, "status", {}, 1000)
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
  }
  const executable = resolve(daemonBuildDirectory, process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server")
  if (!await Bun.file(executable).exists()) throw new Error("Daemon build unavailable; run bun run build --filter=@newsnext/daemon")
  await mkdir(config.logs, { recursive: true })
  const log = await open(join(config.logs, "startup.log"), "a")
  const args = ["--db", config.database, "--config-dir", config.root, "--endpoint", config.endpoint, ...(config.production ? ["--production"] : []), ...(config.create ? ["--create"] : []), ...(config.readonly ? ["--readonly"] : [])]
  const launch = () => {
    const child = Bun.spawn([executable, ...args], { detached: true, env: process.env, stdin: "ignore", stdout: log.fd, stderr: log.fd, windowsHide: true })
    child.unref()
    return child
  }
  let candidate: ReturnType<typeof launch> | undefined
  let connected = false
  try {
    candidate = launch()
    const started = Date.now()
    while (Date.now() - started < readyTimeoutMs) {
      try {
        const status = await rpcCall(config.endpoint, "status", {}, 500) as { pid: number }
        if (status.pid !== candidate.pid && candidate.exitCode === null) {
          candidate.kill()
          await candidate.exited
        }
        connected = true
        return status
      } catch (error) {
        if (!["ENOENT", "ECONNREFUSED", "TIMEOUT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
      }
      if (candidate.exitCode === DAEMON_BUSY_EXIT_CODE) candidate = launch()
      else if (candidate.exitCode !== null) throw new Error(`Server exited during startup (${candidate.exitCode}); see ${join(config.logs, "startup.log")}`)
      await Bun.sleep(50)
    }
    throw new Error(`Server is still initializing; see ${join(config.logs, "startup.log")}`)
  } finally {
    if (candidate && !connected && candidate.exitCode === null) {
      candidate.kill()
      await candidate.exited
    }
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
    await Bun.sleep(25)
  }
  throw new Error("Daemon did not stop")
}
