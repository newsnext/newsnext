import type { startDaemon as StartDaemon } from "@newsnext/daemon"
import { randomBytes } from "node:crypto"
import { join, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { configFor, defaultConfigRoot } from "@newsnext/daemon/config"
import { desktopEndpoint } from "@newsnext/daemon/desktop"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/ipc"

// The supervised Bun child loads the reusable daemon module. Its bundle keeps
// Worker, SDK and Web asset URLs relative to the packaged daemon directory.
export class DesktopDaemon {
  readonly token = randomBytes(32).toString("base64url")
  readonly config: ReturnType<typeof configFor>
  private readonly modulePath: string
  private readonly frontendOrigin?: string

  constructor(resources: string, production: boolean, frontendOrigin?: string) {
    const root = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(production))
    const database = process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(root, "newsnext.history.db")
    const endpoint = process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, root, production))
    this.config = configFor(database, endpoint, { root, production, create: true, readonly: process.env.NEWSNEXT_DESKTOP_READONLY === "1" })
    this.modulePath = join(resources, "app", "daemon", "daemon.js")
    this.frontendOrigin = frontendOrigin
  }

  async start(signal: AbortSignal, onStop: () => void): Promise<Awaited<ReturnType<typeof StartDaemon>>> {
    const { startDaemon } = await import(pathToFileURL(this.modulePath).href) as { startDaemon: typeof StartDaemon }
    signal.throwIfAborted()
    return startDaemon({ ...this.config, frontendOrigin: this.frontendOrigin, desktopToken: this.token, onStop, onOpenRadar: async (connection) => {
      await rpcCall(desktopEndpoint(this.config.endpoint), "radar", connection, 15000, signal)
    } })
  }
}
