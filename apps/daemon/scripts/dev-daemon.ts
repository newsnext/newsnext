import { join, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { defaultConfigRoot } from "../src/config.ts"
import { endpointPath, scopedIpcName } from "../src/ipc.ts"
import { DAEMON_BUSY_EXIT_CODE } from "./dev-service.ts"

async function main() {
  const { values } = parseArgs({ options: {
    "db": { type: "string" },
    "config-dir": { type: "string" },
    "ipc-name": { type: "string" },
    "production": { type: "boolean" },
    "create": { type: "boolean" },
    "readonly": { type: "boolean" },
  } })
  if (values.create && values.readonly) throw new Error("--readonly cannot be combined with --create")
  const root = resolve(values["config-dir"] ?? process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(values.production))
  const database = resolve(values.db ?? join(root, "newsnext.history.db"))
  const endpoint = endpointPath(values["ipc-name"] ?? scopedIpcName(database, root, values.production))
  const module = process.env.NEWSNEXT_DEV_DAEMON_MODULE
    ? pathToFileURL(process.env.NEWSNEXT_DEV_DAEMON_MODULE).href
    : new URL("../src/daemon.ts", import.meta.url).href
  const { startDaemon } = await import(module) as typeof import("../src/daemon.ts")
  const daemon = await startDaemon({ database, endpoint, root, production: values.production, create: values.create, readonly: values.readonly, frontendOrigin: values.production ? undefined : process.env.NEWSNEXT_DEV_WEB_URL })
  console.error(`NewsNext development daemon ready (pid ${process.pid})\nWeb: ${daemon.web.url}`)
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void daemon.close()
    })
  }
  await daemon.closed
}

// Keep the standalone host alive until asynchronous startup and shutdown settle;
// Worker retirement can otherwise leave promises without a referenced handle.
const keepAlive = setInterval(() => {}, 60_000)
void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = (error as NodeJS.ErrnoException).code === "ELOCKED" ? DAEMON_BUSY_EXIT_CODE : 1
}).finally(() => clearInterval(keepAlive))
