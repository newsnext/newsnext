import type { Buffer } from "node:buffer"
import type { Connection, Message } from "./control.gen.ts"
import { existsSync, readFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { isWebServerChange } from "@newsnext/application/web-settings"
import { desktopPausePath, pauseDesktop } from "@newsnext/daemon/desktop"
import { DesktopDaemon } from "./daemon.ts"
import { desktopInstance } from "./instance.ts"
import { JsonLineDecoder } from "./json-lines.ts"
import { desktopDevelopmentUrl } from "./navigation.ts"

// stdout belongs to the parent's bounded lifecycle channel.
// eslint-disable-next-line no-console -- Reserve stdout for protocol frames.
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args)
const resources = resolve(import.meta.dirname, "../..")
const build = JSON.parse(readFileSync(join(resources, "build.json"), "utf8")) as { production: boolean, developmentUrl: string | null }
const production = build.production
const background = process.env.NEWSNEXT_DESKTOP_BACKGROUND === "1"
const developmentUrl = desktopDevelopmentUrl(build.developmentUrl, build.production)
const daemon = new DesktopDaemon(resources, production, developmentUrl)
const pending = new Map<number, { resolve: (message: Message) => void, reject: (error: Error) => void }>()
let nextId = 0
let release: (() => Promise<void>) | undefined
let unsubscribeBackend: (() => void) | undefined
let closing = false
let closePromise: Promise<void> | undefined
const send = (message: Message) => process.stdout.write(`${JSON.stringify(message)}\n`)
function parent(method: string): Promise<Message> {
  if (closing) return Promise.reject(new Error("NewsNext is closing"))
  if (pending.size >= 64) return Promise.reject(new Error("Desktop control channel is full"))
  const id = ++nextId
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Desktop control timed out: ${method}`))
    }, 20000)
    pending.set(id, { resolve: (value) => {
      clearTimeout(timer)
      resolve(value)
    }, reject: (error) => {
      clearTimeout(timer)
      reject(error)
    } })
    send({ kind: "request", id, method })
  })
}
function connection(): Connection {
  return { backend: daemon.backend, token: daemon.token, root: daemon.config.root, endpoint: daemon.config.endpoint, pid: process.pid, frontend: developmentUrl ?? "mygo://localhost/index.html" }
}
function observeBackend(): void {
  unsubscribeBackend?.()
  unsubscribeBackend = daemon.client.subscribe((event) => {
    if (isWebServerChange(event)) send({ kind: "connection", connection: connection() })
  })
}
async function close(explicit = false): Promise<void> {
  if (closePromise) return closePromise
  closing = true
  closePromise = (async () => {
    if (release && explicit) pauseDesktop(daemon.config.root)
    for (const waiter of pending.values()) waiter.reject(new Error("Desktop parent disconnected"))
    pending.clear()
    unsubscribeBackend?.()
    await daemon.close()
    await release?.()
    send({ kind: "stopped" })
  })()
  return closePromise
}
async function command(input: Message): Promise<Message> {
  if (input.method === "quit") {
    await close(input.explicit)
    return { kind: "response" }
  }
  if (closing) throw new Error("NewsNext is closing")
  if (input.method === "restart") {
    await daemon.restart()
    observeBackend()
    send({ kind: "connection", method: "restart", connection: connection() })
  } else if (input.method !== "connect") {
    throw new Error("Unknown desktop control method")
  }
  return { kind: "response", connection: connection() }
}
function receive(input: Message): void {
  if (input.kind === "response") {
    const waiter = pending.get(input.id!)
    pending.delete(input.id!)
    if (input.error) waiter?.reject(new Error(input.error))
    else waiter?.resolve(input)
  } else if (input.kind === "request") {
    void command(input).then(value => send({ ...value, id: input.id })).catch(error => send({ kind: "response", id: input.id, error: String(error) }))
  }
}
const decoder = new JsonLineDecoder()
process.stdin.on("data", (chunk: Buffer) => {
  try {
    for (const message of decoder.push(chunk)) receive(message)
  } catch (error) {
    console.error(error)
    terminate(1)
  }
})
function terminate(code: number): void {
  const timeout = setTimeout(() => process.exit(code), 15000)
  void close().finally(() => {
    clearTimeout(timeout)
    process.exit(code)
  })
}
// EOF also cleans up when the owning Go process crashes or is killed.
process.stdin.on("end", () => terminate(0))
process.once("SIGTERM", () => terminate(0))
process.once("SIGINT", () => terminate(0))

async function start(): Promise<void> {
  if (!developmentUrl && !existsSync(join(resources, "app", "daemon", "web", "index.html"))) {
    throw new Error("The bundled NewsNext page is missing. Rebuild the desktop App.")
  }
  if (developmentUrl) {
    const deadline = Date.now() + 10000
    while (true) {
      if (closing) return
      try {
        const response = await fetch(new URL("/__newsnext_dev", developmentUrl), { signal: AbortSignal.timeout(1000) })
        const server = await response.json() as { app?: string, endpoint?: string }
        if (!response.ok || server.app !== "newsnext-app" || server.endpoint !== daemon.config.endpoint) throw new Error("Incorrect NewsNext development server")
        break
      } catch (error) {
        if (Date.now() >= deadline) throw new Error("Web development server unavailable; run bun run dev:web first", { cause: error })
        await Bun.sleep(100)
      }
    }
  }
  if (closing) return
  const acquired = await desktopInstance(daemon.config, background, async (method) => {
    if (!["background", "open", "status", "restart"].includes(method)) throw new Error("Unknown desktop command")
    if (method === "restart") await command({ kind: "request", method: "restart" })
    return (await parent(method === "open" ? "open" : "status")).status
  })
  if (closing) {
    await acquired?.()
    return
  }
  release = acquired
  if (!release) {
    send({ kind: "forwarded" })
    await close()
    return
  }
  if (background && existsSync(desktopPausePath(daemon.config.root))) throw new Error("NewsNext was stopped. Open the app to resume.")
  if (!background) await rm(desktopPausePath(daemon.config.root), { force: true })
  await daemon.connect()
  if (closing) return
  observeBackend()
  send({ kind: "ready", connection: connection() })
  void daemon.closed.then(() => {
    if (!closing) void close()
  })
}
void start().catch(async (error) => {
  if (!closing) send({ kind: "ready", error: String(error) })
  await close()
})
