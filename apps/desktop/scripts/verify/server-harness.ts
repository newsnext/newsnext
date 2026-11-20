import type { Connection } from "../../internal/control/control.gen.ts"
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import { rpcCall } from "@newsnext/tooling/daemon/dev/ipc-client"
import { RpcPeer } from "@newsnext/tooling/daemon/dev/rpc-peer"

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
        return await peer.call("desktop.connect", { version: 1 }) as Connection
      } catch (error) {
        peer?.destroy()
        peer = undefined
        if ((error as { code?: string }).code === "PAGE_MISSING") throw error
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

export async function verifyFeedShutdown(resources: string, root: string): Promise<void> {
  const started = join(root, "sources/starting")
  const resume = join(root, "sources/resume")
  const source = join(root, "sources/slow")
  await mkdir(source, { recursive: true })
  await writeFile(join(source, "source.json"), JSON.stringify({
    title: "Slow",
    color: "slate",
    feeds: [{ id: "feed", loader: { type: "custom", transport: "native", load: "./loaders.mjs#loadFeed" } }],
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
      assert.ok(Date.now() < deadline, "The Feed loader must begin execution")
      await Bun.sleep(20)
    }
    replacement = verificationHost(resources, root)
    const ready = replacement.ready()
    assert.equal(await Promise.race([ready.then(() => true), Bun.sleep(150).then(() => false)]), false, "Feed execution must retain daemon ownership")
    await host.shutdown()
    assert.equal(await requested, false, "Interrupted Feed execution must not return a result")
    assert.ok(await ready, "Ownership must become available after Feed shutdown drains")
  } finally {
    await writeFile(resume, "resume")
    await replacement?.close()
    await host.close()
  }
  assert.equal(await (await host.process()).exited, 0)
  console.log("Shutdown cancels on-demand Feed execution before releasing ownership")
}
