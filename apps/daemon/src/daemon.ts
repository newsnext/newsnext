import type { RadarWindowConnection } from "@newsnext/application/radar/window"
import { chmod, lstat, mkdir, realpath, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { basename, dirname, join } from "node:path"
import process from "node:process"
import { ApplicationClient } from "./application-client.ts"
import { Application } from "./application.ts"
import { configFor } from "./config.ts"
import { rpcCall } from "./ipc.ts"
import { RpcPeer } from "./rpc.ts"
import { sdkStream } from "./sdk.ts"
import { WebServer } from "./web-server.ts"

export interface DaemonOptions { database: string, endpoint: string, root?: string, production?: boolean, create?: boolean, readonly?: boolean, onStop?: () => void, desktopToken?: string, frontendOrigin?: string, onOpenRadar?: (connection: RadarWindowConnection) => Promise<void> }
export async function startDaemon(options: DaemonOptions) {
  const started = performance.now()
  await mkdir(dirname(options.database), { recursive: true })
  let database: string
  try {
    database = await realpath(options.database)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    database = join(await realpath(dirname(options.database)), basename(options.database))
  }
  options = { ...options, database }
  const peers = new Set<RpcPeer>()
  const application = await Application.create(configFor(options.database, options.endpoint, options))
  const initialized = performance.now()
  const client = new ApplicationClient(application)
  const web = new WebServer(client, options.desktopToken, options.frontendOrigin, options.onOpenRadar)
  let closing = false
  let resolveClosed: () => void
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })
  const server = createServer((socket) => {
    const peer = new RpcPeer(socket)
    peers.add(peer)
    peer.on("failure", error => application.logs.write("warn", "newsnext::rpc", String(error)))
    peer.on("closed", () => peers.delete(peer))
    peer.handler = async (method, params, context) => {
      if (context?.browserId && !["browser.openRadar", "browser.badge"].includes(method)) throw new Error("Browser RPC method is not allowed")
      if (method === "sdk.request") {
        if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error("Invalid SDK request")
        for await (const data of sdkStream(params as Record<string, unknown>, {
          signal: context?.signal,
          call: (method, params, options) => application.call(method, params, { ...context, signal: options.signal }),
        })) {
          // A paged export uses an inactivity limit instead of a total deadline.
          context?.refreshTimeout?.()
          await peer.notify("sdk.data", data)
        }
        return null
      }
      return application.call(method, params, context)
    }
    peer.onEnvelope = async (frame) => {
      if (peer.context.browserId) throw new Error("Browser is already registered")
      await application.browsers.register(peer, frame)
    }
    peer.on("responded", (method) => {
      if (method === "stop") {
        options.onStop?.()
        socket.end(() => {
          void close()
        })
      }
    })
  })
  async function close() {
    if (closing) return closed
    closing = true
    try {
      await web.close()
      for (const peer of peers) peer.destroy()
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
      await application.close()
    } finally {
      resolveClosed!()
    }
  }
  try {
    await web.start()
    const httpReady = performance.now()
    if (process.platform !== "win32") {
      try {
        const existing = await lstat(options.endpoint)
        if (!existing.isSocket()) throw new Error("IPC path exists and is not a socket")
        let active = false
        try {
          await rpcCall(options.endpoint, "status", {}, 500)
          active = true
        } catch (error) {
          if (!["ECONNREFUSED", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        }
        if (active) throw new Error("JS daemon is already running")
        await rm(options.endpoint)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      }
    }
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(options.endpoint, resolve)
    })
    if (process.platform !== "win32") await chmod(options.endpoint, 0o600)
    const ready = performance.now()
    application.logs.write("info", "newsnext::startup", `Server ready in ${(ready - started).toFixed(1)}ms: application=${(initialized - started).toFixed(1)}ms, http=${(httpReady - initialized).toFixed(1)}ms, ipc=${(ready - httpReady).toFixed(1)}ms`)
    return { close, closed, database: application.database, application, client, web, endpoint: options.endpoint }
  } catch (error) {
    await close()
    throw error
  }
}
