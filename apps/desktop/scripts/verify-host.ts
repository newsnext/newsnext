import type { Connection, Message, Status } from "../src/bun/control.gen.ts"
import { join } from "node:path"
import process from "node:process"

async function deadline<T>(promise: Promise<T>, milliseconds: number, message: () => string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message())), milliseconds)
    })])
  } finally {
    clearTimeout(timer)
  }
}

/** Exercise the packaged Bun child without starting a native App or user service. */
export function verificationHost(resources: string, root: string) {
  const runtime = join(resources, "bin", process.platform === "win32" ? "bun.exe" : "bun")
  const child = Bun.spawn([runtime, join(resources, "app/daemon/desktop-host.js")], {
    env: { ...process.env, BUN_BE_BUN: undefined, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_DESKTOP_BACKGROUND: "0", NEWSNEXT_DEV_WEB_URL: undefined, NEWSNEXT_WEB_PORT: "0", NEWSNEXT_WEB_HOST: "127.0.0.1" },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  const ready = Promise.withResolvers<Connection | undefined>()
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<Message>>>()
  let nextId = 0
  let connection: Connection | undefined
  let output = ""
  const send = (message: Message) => {
    child.stdin.write(`${JSON.stringify(message)}\n`)
    child.stdin.flush()
  }
  const diagnostics = (async () => {
    for await (const chunk of child.stderr.pipeThrough(new TextDecoderStream())) output = (output + chunk).slice(-64 * 1024)
  })()
  const reading = (async () => {
    let buffer = ""
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      let end: number
      while (buffer.includes("\n")) {
        end = buffer.indexOf("\n")
        const frame = JSON.parse(buffer.slice(0, end)) as Message
        buffer = buffer.slice(end + 1)
        if (frame.kind === "ready") {
          if (frame.error) {
            ready.reject(new Error(`${frame.error}\n${output}`))
          } else {
            connection = frame.connection
            ready.resolve(connection)
          }
        } else if (frame.kind === "forwarded") {
          ready.resolve(undefined)
        } else if (frame.kind === "response") {
          const waiter = pending.get(frame.id!)
          pending.delete(frame.id!)
          if (frame.error) waiter?.reject(new Error(frame.error))
          else waiter?.resolve(frame)
        } else if (frame.kind === "connection") {
          connection = frame.connection
        } else if (frame.kind === "request") {
          const status: Status = { resources, pid: process.pid, daemonPid: child.pid, windowVisible: false, windowState: "closed", settingsVisible: false, trayVisible: false, backend: connection?.backend ?? "", frontend: connection?.frontend ?? "" }
          send({ kind: "response", id: frame.id, status })
        }
      }
    }
  })()
  void reading.catch(ready.reject)
  void child.exited.then(() => {
    const error = new Error(`Packaged Bun child exited (${child.exitCode}): ${output}`)
    ready.reject(error)
    for (const waiter of pending.values()) waiter.reject(error)
    pending.clear()
  })
  return {
    child,
    ready: () => deadline(ready.promise, 30000, () => `Desktop child startup timed out: ${output}`),
    async call(method: string, options: Partial<Message> = {}): Promise<Message> {
      const id = ++nextId
      const waiter = Promise.withResolvers<Message>()
      pending.set(id, waiter)
      send({ ...options, kind: "request", id, method })
      try {
        return await deadline(waiter.promise, 20000, () => `Control timed out: ${method}`)
      } finally {
        pending.delete(id)
      }
    },
    async close(eof = false): Promise<void> {
      if (child.exitCode === null && !eof) await this.call("quit").catch(() => {})
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 15000)
      try {
        await child.exited
        await Promise.all([reading, diagnostics])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
