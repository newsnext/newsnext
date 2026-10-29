import type { Config } from "../src/config.ts"
import { mkdir, open } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { rpcCall } from "../src/ipc.ts"

export const DAEMON_BUSY_EXIT_CODE = 75

function launchArgs(config: Config, ipcName: string) {
  return [fileURLToPath(new URL("./dev-daemon.ts", import.meta.url)), "--db", config.database, "--config-dir", config.root, "--ipc-name", ipcName, ...(config.production ? ["--production"] : []), ...(config.create ? ["--create"] : []), ...(config.readonly ? ["--readonly"] : [])]
}
export async function ensureDaemon(config: Config, daemonEntrypoint: string, ipcName: string, readyTimeoutMs = 15000) {
  try {
    return await rpcCall(config.endpoint, "status", {}, 1000)
  } catch (error) {
    if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
  }
  await mkdir(config.logs, { recursive: true })
  const log = await open(join(config.logs, "startup.log"), "a")
  const launch = () => {
    const child = Bun.spawn([process.execPath, ...launchArgs(config, ipcName)], { detached: true, env: { ...process.env, NEWSNEXT_DEV_DAEMON_MODULE: daemonEntrypoint }, stdin: "ignore", stdout: log.fd, stderr: log.fd, windowsHide: true })
    child.unref()
    return child
  }
  try {
    let candidate = launch()
    const started = Date.now()
    while (Date.now() - started < readyTimeoutMs) {
      try {
        const status = await rpcCall(config.endpoint, "status", {}, 500) as { pid: number }
        if (status.pid !== candidate.pid) {
          // A different caller won. Reap our candidate before its next lock
          // attempt can take ownership after that daemon shuts down.
          candidate.kill()
          await candidate.exited
        }
        return status
      } catch (error) {
        if (!["ENOENT", "ECONNREFUSED", "TIMEOUT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
      }
      const { exitCode, signalCode } = candidate
      if (exitCode === DAEMON_BUSY_EXIT_CODE) {
        // The owner may be starting or shutting down. Retry acquisition until
        // its endpoint appears or its database handle has closed.
        await candidate.exited
        candidate = launch()
      } else if (exitCode !== null || signalCode !== null) {
        throw new Error(`Daemon exited during startup (code=${exitCode}, signal=${signalCode}); see ${join(config.logs, "startup.log")}`)
      }
      await Bun.sleep(50)
    }
    throw new Error(`Daemon is still initializing; see ${join(config.logs, "startup.log")}`)
  } finally {
    await log.close()
  }
}
