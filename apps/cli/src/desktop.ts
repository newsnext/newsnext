import type { Config } from "./config.ts"
import { Database } from "bun:sqlite"
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { mkdir, open } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import process from "node:process"
import { AppError } from "./errors.ts"
import { rpcCall } from "./ipc.ts"

export const desktopEndpoint = (endpoint: string) => `${endpoint}.desktop`
export async function requestDesktop(endpoint: string, method: "background" | "open" | "status" | "restart", timeoutMs = 20000): Promise<boolean> {
  try {
    await rpcCall(desktopEndpoint(endpoint), method, {}, timeoutMs)
    return true
  } catch (error) {
    if (["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) return false
    throw error
  }
}
export const desktopPausePath = (root: string) => join(root, "runtime", "desktop", "paused")
export function pauseDesktop(root: string): void {
  const path = desktopPausePath(root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, "NewsNext was explicitly stopped. Open the desktop app to resume.\n")
}

function assertAutomaticStart(root: string): void {
  if (existsSync(desktopPausePath(root)))
    throw new AppError("DESKTOP_PAUSED", "NewsNext was stopped. Open the NewsNext app to resume.")
}

// Only the App's bundled CLI knows which desktop installation to launch.
export async function ensureDesktop(config: Config, entrypoint: string, mode: "background" | "open" = "background"): Promise<boolean> {
  const connect = () => requestDesktop(config.endpoint, mode)
  if (await connect()) return true
  if (process.platform !== "darwin" || !entrypoint.endsWith("/Resources/app/daemon/cli.js")) return false
  const resources = resolve(dirname(entrypoint), "../..")
  const launcher = join(resources, "../MacOS/launcher")
  if (!existsSync(launcher)) return false
  if (mode === "background") assertAutomaticStart(config.root)
  const directory = join(config.root, "runtime", "desktop")
  await mkdir(directory, { recursive: true })
  // Serialize the native launcher too: starting two macOS application cores
  // concurrently can stall before the desktop's own singleton is initialized.
  const lock = new Database(join(directory, "launch.sqlite"), { create: true })
  const deadline = Date.now() + 20000
  try {
    while (true) {
      if (mode === "background") assertAutomaticStart(config.root)
      try {
        lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE")
        break
      } catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error
        if (await connect()) return true
        if (Date.now() >= deadline) throw new Error("Desktop startup timed out")
        await Bun.sleep(50)
      }
    }
    if (await connect()) return true
    await mkdir(config.logs, { recursive: true })
    const log = await open(join(config.logs, "desktop.log"), "a")
    try {
      const child = spawn(launcher, [], {
        cwd: dirname(launcher),
        detached: true,
        env: {
          ...process.env,
          NEWSNEXT_CONFIG_DIR: config.root,
          NEWSNEXT_DESKTOP_BACKGROUND: mode === "background" ? "1" : "0",
          NEWSNEXT_DESKTOP_PRODUCTION: config.production ? "1" : "0",
          NEWSNEXT_DESKTOP_DATABASE: config.database,
          NEWSNEXT_DESKTOP_ENDPOINT: config.endpoint,
          NEWSNEXT_DESKTOP_READONLY: config.readonly ? "1" : "0",
        },
        stdio: ["ignore", log.fd, log.fd],
      })
      child.unref()
      await new Promise<void>((resolve, reject) => {
        child.once("spawn", resolve)
        child.once("error", reject)
      })
      while (Date.now() < deadline) {
        if (await connect()) return true
        if (child.exitCode !== null && child.exitCode !== 0)
          throw new Error(`Desktop startup failed; see ${join(config.logs, "desktop.log")}`)
        await Bun.sleep(50)
      }
      throw new Error(`Desktop startup timed out; see ${join(config.logs, "desktop.log")}`)
    } finally {
      await log.close()
    }
  } finally {
    lock.close()
  }
}
