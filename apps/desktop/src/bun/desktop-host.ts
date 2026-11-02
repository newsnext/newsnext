import type { Buffer } from "node:buffer"
import type { Connection, Message } from "./control.gen.ts"
import { existsSync, readFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import { isWebServerChange } from "@newsnext/application/web-settings"
import { desktopPausePath, pauseDesktop } from "@newsnext/daemon/desktop"
import { DesktopDaemon } from "./daemon.ts"
import { acquireBackendOwnership } from "./instance.ts"
import { JsonLineDecoder } from "./json-lines.ts"
import { desktopDevelopmentUrl } from "./navigation.ts"

type DaemonService = Awaited<ReturnType<DesktopDaemon["start"]>>

// stdout belongs to the parent's bounded lifecycle channel.
// eslint-disable-next-line no-console -- Reserve stdout for protocol frames.
console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args)
const resources = resolve(import.meta.dirname, "../..")
const build = JSON.parse(readFileSync(join(resources, "build.json"), "utf8")) as { production: boolean, developmentUrl: string | null }
const production = build.production
const background = process.env.NEWSNEXT_DESKTOP_BACKGROUND === "1"
const developmentUrl = desktopDevelopmentUrl(build.developmentUrl, build.production)
const daemon = new DesktopDaemon(resources, production, developmentUrl)
const ownership = Promise.withResolvers<boolean>()
let service: DaemonService | undefined
let starting: Promise<DaemonService> | undefined
let release: (() => void) | undefined
let unsubscribeBackend: (() => void) | undefined
let stoppedExplicitly = false
let closePromise: Promise<void> | undefined
const lifecycle = new AbortController()
const { signal } = lifecycle
const send = (message: Message) => process.stdout.write(`${JSON.stringify(message)}\n`)
function connection(): Connection {
  return { backend: service?.application.webUrl ?? "", token: daemon.token, root: daemon.config.root, endpoint: daemon.config.endpoint, pid: process.pid, frontend: developmentUrl ?? "mygo://localhost/index.html" }
}
async function close(explicit = false): Promise<void> {
  if (closePromise) return closePromise
  lifecycle.abort(new Error("NewsNext is closing"))
  closePromise = (async () => {
    if (release && explicit) pauseDesktop(daemon.config.root)
    ownership.reject(new Error("Desktop parent disconnected"))
    unsubscribeBackend?.()
    const running = await starting?.catch(() => undefined)
    await running?.close()
    release?.()
    send({ kind: "stopped", explicit: explicit || stoppedExplicitly })
  })()
  return closePromise
}
async function command(input: Message): Promise<Message> {
  if (input.method === "quit") {
    await close(input.explicit)
    return { kind: "response" }
  }
  signal.throwIfAborted()
  if (input.method !== "connect") {
    throw new Error("Unknown desktop control method")
  }
  return { kind: "response", connection: connection() }
}
function receive(input: Message): void {
  if (input.kind === "response") {
    if (input.id !== 1) return
    if (input.error) ownership.reject(new Error(input.error))
    else ownership.resolve(input.owned === true)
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
  const timeout = setTimeout(() => ownership.reject(new Error("Desktop ownership claim timed out")), 20000)
  send({ kind: "request", id: 1, method: "claim", connection: connection() })
  const owned = await ownership.promise.finally(() => clearTimeout(timeout))
  if (!owned) {
    send({ kind: "forwarded" })
    await close()
    return
  }
  if (!developmentUrl && !existsSync(join(resources, "app", "daemon", "web", "index.html"))) {
    throw new Error("The bundled NewsNext page is missing. Rebuild the desktop App.")
  }
  if (developmentUrl) {
    const deadline = Date.now() + 10000
    while (true) {
      if (signal.aborted) return
      try {
        const response = await fetch(new URL("/__newsnext_dev", developmentUrl), { signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) })
        const server = await response.json() as { app?: string, endpoint?: string }
        if (!response.ok || server.app !== "newsnext-app" || server.endpoint !== daemon.config.endpoint) throw new Error("Incorrect NewsNext development server")
        break
      } catch (error) {
        signal.throwIfAborted()
        if (Date.now() >= deadline) throw new Error("Web development server unavailable; run bun run dev:web first", { cause: error })
        await Bun.sleep(100)
      }
    }
  }
  if (signal.aborted) return
  const acquired = await acquireBackendOwnership(daemon.config.root, signal)
  if (signal.aborted) {
    acquired()
    return
  }
  release = acquired
  if (background && existsSync(desktopPausePath(daemon.config.root))) throw new Error("NewsNext was stopped. Open the app to resume.")
  if (!background) await rm(desktopPausePath(daemon.config.root), { force: true })
  starting = daemon.start(signal, () => {
    stoppedExplicitly = true
    pauseDesktop(daemon.config.root)
  })
  service = await starting
  if (signal.aborted) return
  unsubscribeBackend = service.client.subscribe((event) => {
    if (isWebServerChange(event)) send({ kind: "connection", connection: connection() })
  })
  send({ kind: "ready", connection: connection() })
  void service.closed.then(() => close())
}
void start().catch(async (error) => {
  if (!signal.aborted) send({ kind: "ready", error: String(error) })
  await close()
})
