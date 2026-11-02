import { Database } from "bun:sqlite"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"

/** Keep ownership with the process that drains the databases after parent EOF. */
export async function acquireBackendOwnership(root: string, signal: AbortSignal): Promise<() => void> {
  const directory = join(root, "runtime", "desktop")
  await mkdir(directory, { recursive: true })
  const lock = new Database(join(directory, "instance.sqlite"), { create: true })
  const deadline = Date.now() + 20000
  try {
    while (true) {
      signal.throwIfAborted()
      try {
        lock.run("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE")
        return () => lock.close()
      } catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_BUSY" || Date.now() >= deadline) throw error
        await Bun.sleep(50)
      }
    }
  } catch (error) {
    lock.close()
    throw error
  }
}
