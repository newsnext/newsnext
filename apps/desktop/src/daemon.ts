import type { startDaemon as StartDaemon } from "@newsnext/daemon"
import { randomBytes } from "node:crypto"
import { join, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { configFor, defaultConfigRoot } from "@newsnext/daemon/config"
import { pauseDesktop } from "@newsnext/daemon/desktop"
import { endpointPath, scopedIpcName } from "@newsnext/daemon/ipc"

// The supervised Bun child loads the reusable daemon module. Its bundle keeps
// Worker, SDK and Web asset URLs relative to the packaged daemon directory.
export class DesktopDaemon {
  readonly token = randomBytes(32).toString("base64url")
  readonly config: ReturnType<typeof configFor>
  readonly closed: Promise<void>
  private resolveClosed!: () => void
  private readonly modulePath: string
  private readonly frontendOrigin?: string
  private service?: Awaited<ReturnType<typeof StartDaemon>>
  private starting?: Promise<string>
  private closing = false
  private restarting?: Promise<string>

  get backend(): string {
    return this.service?.application.webUrl ?? ""
  }

  get client() {
    if (!this.service) throw new Error("Desktop daemon is not connected")
    return this.service.client
  }

  constructor(resources: string, production: boolean, frontendOrigin?: string) {
    const root = resolve(process.env.NEWSNEXT_CONFIG_DIR ?? defaultConfigRoot(production))
    const database = process.env.NEWSNEXT_DESKTOP_DATABASE ?? join(root, "newsnext.history.db")
    const endpoint = process.env.NEWSNEXT_DESKTOP_ENDPOINT ?? endpointPath(scopedIpcName(database, root, production))
    this.config = configFor(database, endpoint, { root, production, create: true, readonly: process.env.NEWSNEXT_DESKTOP_READONLY === "1" })
    this.modulePath = join(resources, "app", "daemon", "daemon.js")
    this.frontendOrigin = frontendOrigin
    this.closed = new Promise(resolve => this.resolveClosed = resolve)
  }

  connect(): Promise<string> {
    if (this.closing) return Promise.reject(new Error("NewsNext is closing"))
    if (this.restarting) return this.restarting
    if (this.service) return Promise.resolve(this.service.application.webUrl)
    this.starting ??= this.start().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  private async start(): Promise<string> {
    const { startDaemon } = await import(pathToFileURL(this.modulePath).href) as { startDaemon: typeof StartDaemon }
    if (this.closing) throw new Error("NewsNext is closing")
    this.service = await startDaemon({ ...this.config, frontendOrigin: this.frontendOrigin, desktopToken: this.token, onStop: () => pauseDesktop(this.config.root) })
    void this.service.closed.then(() => {
      if (!this.restarting) this.resolveClosed()
    })
    if (this.closing) {
      await this.service.close()
      throw new Error("NewsNext is closing")
    }
    return this.service.application.webUrl
  }

  restart(): Promise<string> {
    if (this.closing) return Promise.reject(new Error("NewsNext is closing"))
    this.restarting ??= (async () => {
      await this.starting
      await this.service?.close()
      this.service = undefined
      return this.start()
    })().finally(() => {
      this.restarting = undefined
    })
    return this.restarting
  }

  async close(): Promise<void> {
    this.closing = true
    await this.starting?.catch(() => {})
    await this.restarting?.catch(() => {})
    await this.service?.close()
    this.resolveClosed()
  }
}
