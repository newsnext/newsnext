import type { Connection, Message } from "../../src/control.gen.ts"
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import { rpcCall } from "@newsnext/daemon/dev/ipc-client"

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

/** Exercise the packaged Go server child without starting a native App or user service. */
export function verificationHost(resources: string, root: string) {
  const runtime = join(resources, "bin", process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server")
  const child = Bun.spawn([runtime, "--desktop", "--resources", resources], {
    env: { ...process.env, BUN_BE_BUN: undefined, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_DESKTOP_BACKGROUND: "0", NEWSNEXT_DEV_WEB_URL: undefined, NEWSNEXT_WEB_PORT: "0", NEWSNEXT_WEB_HOST: "127.0.0.1" },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })
  const ready = Promise.withResolvers<Connection>()
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<Message>>>()
  let nextId = 0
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
          if (frame.error || !frame.connection) {
            ready.reject(new Error(`${frame.error ?? "Missing desktop connection"}\n${output}`))
          } else {
            ready.resolve(frame.connection)
          }
        } else if (frame.kind === "forwarded") {
          ready.reject(new Error("Unexpected forwarding from an isolated Go server child"))
        } else if (frame.kind === "response") {
          const waiter = pending.get(frame.id!)
          pending.delete(frame.id!)
          if (frame.error) waiter?.reject(new Error(frame.error))
          else waiter?.resolve(frame)
        } else if (frame.kind === "request") {
          if (frame.method !== "claim") throw new Error(`Unexpected native request: ${frame.method}`)
          send({ kind: "response", id: frame.id, owned: true })
        }
      }
    }
  })()
  void reading.catch(ready.reject)
  void child.exited.then(() => {
    const error = new Error(`Packaged Go server child exited (${child.exitCode}): ${output}`)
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

export async function verifyFeedShutdown(resources: string, root: string): Promise<void> {
  const started = join(root, "sources/starting")
  const resume = join(root, "sources/resume")
  const source = join(root, "sources/slow")
  await mkdir(source, { recursive: true })
  await writeFile(join(source, "source.json"), JSON.stringify({
    title: "Slow",
    color: "slate",
    feeds: [{ id: "feed", transport: "native", loader: { type: "custom", load: "./loaders.mjs#loadFeed" } }],
  }))
  await writeFile(join(source, "loaders.mjs"), `
    import { writeFile, access } from "node:fs/promises";
    export async function loadFeed(_, {signal}) {
      await writeFile(${JSON.stringify(started)}, "starting");
      while (!await access(${JSON.stringify(resume)}).then(()=>true,()=>false)) {
        signal.throwIfAborted();
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      return {items: [{title: "Post", url: "https://example.com/post"}]};
    }
  `)
  const host = verificationHost(resources, root)
  let replacement: ReturnType<typeof verificationHost> | undefined
  try {
    const connection = await host.ready()
    const requested = rpcCall(connection.endpoint, "actions.execute", { name: "feed.load", input: { feedId: "slow:feed" } }, 20000).then(() => true, () => false)
    const deadline = Date.now() + 15000
    while (!await Bun.file(started).exists()) {
      assert.ok(Date.now() < deadline && host.child.exitCode === null, "The Feed loader must begin execution")
      await Bun.sleep(20)
    }
    replacement = verificationHost(resources, root)
    const ready = replacement.ready()
    assert.equal(await Promise.race([ready.then(() => true), Bun.sleep(150).then(() => false)]), false, "Feed execution must retain daemon ownership")
    await host.call("quit")
    assert.equal(await requested, false, "Interrupted Feed execution must not return a result")
    assert.ok(await ready, "Ownership must become available after Feed shutdown drains")
  } finally {
    await writeFile(resume, "resume")
    await replacement?.close(true)
    await host.close(true)
  }
  assert.equal(host.child.exitCode, 0)
  console.log("Shutdown cancels on-demand Feed execution before releasing ownership")
}
