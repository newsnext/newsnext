import type { Config } from "../src/config.ts"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdir, open } from "node:fs/promises"
import { dirname, join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { rpcCall } from "../src/ipc.ts"

export const DAEMON_BUSY_EXIT_CODE = 75

function launchArgs(config: Config, ipcName: string) {
  return [fileURLToPath(new URL("./dev-daemon.ts", import.meta.url)), "--db", config.database, "--config-dir", config.root, "--ipc-name", ipcName, ...(config.production ? ["--production"] : []), ...(config.create ? ["--create"] : []), ...(config.readonly ? ["--readonly"] : [])]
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
    const child = spawn(process.execPath, launchArgs(config, ipcName), { detached: true, env: { ...process.env, NEWSNEXT_DEV_DAEMON_MODULE: join(dirname(entrypoint), entrypoint.endsWith(".ts") ? "daemon.ts" : "daemon.js") }, stdio: ["ignore", log.fd, log.fd], windowsHide: true })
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
