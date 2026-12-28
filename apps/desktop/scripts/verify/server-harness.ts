import { DESKTOP_PROTOCOL_VERSION } from "../../internal/control/control.gen.ts"
import type { Connection, Status } from "../../internal/control/control.gen.ts"
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import { rpcCall } from "@newsnext/tooling/daemon/dev/ipc-client"
import { RpcPeer } from "@newsnext/tooling/daemon/dev/rpc-peer"
import { eventually } from "@newsnext/tooling/daemon/dev/test-fixtures"
import { desktopEndpoint } from "./desktop-paths.ts"

export async function connectedDesktop(endpoint: string, daemonPid: number): Promise<Status> {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const state = await rpcCall(desktopEndpoint(endpoint), "status", {}, 1000) as Status
      if (state.daemonPid === daemonPid && state.backendState === "ready") return state
    } catch (error) {
      if (!["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
    }
    await Bun.sleep(50)
  }
  throw new Error(`Desktop did not connect to server ${daemonPid}`)
}

export async function waitForDesktopExit(pid: number): Promise<void> {
  await eventually(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
      return true
    }
  }, 10000)
}

/** Exercise the packaged server and independent desktop session without GUI. */
export function verificationHost(resources: string, root: string) {
  const runtime = join(resources, "bin", process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server")
  const manifest = Bun.file(join(resources, "build.json")).json() as Promise<{ production: boolean, webDirectory?: string }>
  let output = ""
  let peer: RpcPeer | undefined
  // Resolve the manifest before creating the process; callers await ready().
  const spawn = () => manifest.then(manifest => Bun.spawn([runtime, "--config-dir", root, "--resources", join(resources, "app/daemon"), "--web-directory", manifest.webDirectory ?? join(resources, "app/daemon/web"), "--runtime-directory", resources, "--create", ...(manifest.production ? ["--production"] : [])], {
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_DESKTOP_ENDPOINT: "", NEWSNEXT_WEB_PORT: "0", NEWSNEXT_WEB_HOST: "127.0.0.1" },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  }))
  let child: Awaited<ReturnType<typeof spawn>> | undefined
  let closed = false
  const readers: Promise<void>[] = []
  async function start() {
    child = await spawn()
    readers.push((async () => {
      for await (const chunk of child!.stderr.pipeThrough(new TextDecoderStream())) output = (output + chunk).slice(-64 * 1024)
    })())
    return child
  }
  const started = start()
  const ready = (async () => {
    let child = await started
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      if (closed) throw new Error("Verification host closed")
      if (child.exitCode === 75) {
        await Bun.sleep(50)
        if (closed) throw new Error("Verification host closed")
        child = await start()
        continue
      }
      if (child.exitCode !== null) throw new Error(`Server exited (${child.exitCode}): ${output}`)
      try {
        const info = await Bun.file(join(root, "runtime/server.json")).json() as { endpoint: string, pid: number }
        if (info.pid !== child.pid) {
          await Bun.sleep(25)
          continue
        }
        peer = await RpcPeer.connect(info.endpoint)
        return await peer.call("desktop.connect", { version: DESKTOP_PROTOCOL_VERSION }) as Connection
      } catch {
        peer?.destroy()
        peer = undefined
        await Bun.sleep(25)
      }
    }
    throw new Error(`Server startup timed out: ${output}`)
  })()
  void ready.catch(() => {})
  return {
    process: async () => {
      await started
      return child!
    },
    ready: () => ready,
    async connection(): Promise<Connection> {
      await ready
      return await peer!.call("desktop.connection") as Connection
    },
    disconnect() {
      peer?.destroy()
      peer = undefined
    },
    async shutdown(explicit = false) {
      const connection = await ready
      await rpcCall(connection.endpoint, explicit ? "stop" : "server.shutdown")
      await child!.exited
    },
    async close(): Promise<void> {
      closed = true
      await started
      const current = child!
      if (current.exitCode === null) {
        const info = await Bun.file(join(root, "runtime/server.json")).json().catch(() => undefined) as { endpoint: string, pid: number } | undefined
        if (info?.pid === current.pid) await rpcCall(info.endpoint, "server.shutdown", {}, 1000).catch(() => {})
        const timer = setTimeout(() => current.kill(), 15000)
        try {
          await current.exited
        } finally {
          clearTimeout(timer)
        }
      }
      peer?.destroy()
      await Promise.all(readers)
    },
  }
}

/** Hold an authorized request open without granting the loader filesystem access. */
export function deferredFeed() {
  const started = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  const requests: string[] = []
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      requests.push(new URL(request.url).pathname)
      started.resolve()
      return response.promise
    },
  })
  return {
    async install(root: string, id: string) {
      const source = join(root, "sources", id)
      await mkdir(source, { recursive: true })
      await writeFile(join(source, "source.json"), JSON.stringify({
        title: id,
        color: "slate",
        feeds: [{
          id: "feed",
          network: [{ scheme: "http", host: upstream.url.host }],
          loader: { type: "custom", load: "./loaders.js#loadFeed" },
        }],
      }))
      await writeFile(join(source, "loaders.js"), `
        export async function loadFeed(_, {fetch}) {
          await fetch(${JSON.stringify(new URL(id, upstream.url).href)}, {retry: 0})
          return {items: [{title: "Post", url: "https://example.com/post"}]}
        }
      `)
    },
    async start(endpoint: string) {
      const input = { feedId: "slow:feed" }
      const descriptor = await rpcCall(endpoint, "actions.execute", { name: "feed.get", input }) as { id: string }
      assert.equal(descriptor.id, input.feedId)
      assert.deepEqual(requests, [], "Discovery must not execute a Feed")
      const requested = rpcCall(endpoint, "actions.execute", { name: "feed.load", input }, 20000)
      await Promise.race([
        started.promise,
        requested.then(() => {
          throw new Error("The Feed completed before its request reached the upstream")
        }),
      ])
      assert.deepEqual(requests, ["/slow"])
      assert.ok(await rpcCall(endpoint, "app.state", {}, 500), "An executing Feed must not block application state")
      return { requested }
    },
    release() {
      response.resolve(new Response(null, { status: 204 }))
      assert.deepEqual(requests, ["/slow"])
    },
    async [Symbol.asyncDispose]() {
      response.resolve(new Response(null, { status: 204 }))
      await upstream.stop(true)
    },
  }
}

export async function verifyFeedShutdown(resources: string, root: string): Promise<void> {
  await using feed = deferredFeed()
  await feed.install(root, "slow")
  let host: ReturnType<typeof verificationHost> | undefined
  let replacement: ReturnType<typeof verificationHost> | undefined
  try {
    host = verificationHost(resources, root)
    const connection = await host.ready()
    const { requested } = await feed.start(connection.endpoint)
    replacement = verificationHost(resources, root)
    const ready = replacement.ready()
    assert.equal(await Promise.race([ready.then(() => true), Bun.sleep(150).then(() => false)]), false, "Feed execution must retain daemon ownership")
    await host.shutdown()
    await assert.rejects(requested, "Interrupted Feed execution must not return a result")
    assert.ok(await ready, "Ownership must become available after Feed shutdown drains")
    assert.equal(await (await host.process()).exited, 0)
  } finally {
    await replacement?.close()
    await host?.close()
  }
  console.log("Shutdown cancels on-demand Feed execution before releasing ownership")
}
