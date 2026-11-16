import type { Status } from "../../internal/control/control.gen.ts"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/tooling/daemon/dev/ipc-client"
import { stopDaemon } from "@newsnext/tooling/daemon/dev/server-process"
import { desktopEndpoint } from "./desktop-paths.ts"

function terminate(pid: number): void {
  try {
    process.kill(pid, "SIGTERM")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
  }
}

export async function verifyNative(app: string, production = false): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "newsnext-native-"))
  const endpoint = endpointPath(scopedIpcName(join(root, "data", "newsnext.history.db"), root, production))
  const directory = await realpath(join(app, "Contents", "MacOS"))
  const manifest = await Bun.file(join(app, "Contents/Resources/build.json")).json()
  const release = join(root, "release-source")
  const loading = join(root, "source-loading")
  const unused = join(root, "unused-source-executed")
  const source = join(root, "sources/startup")
  await mkdir(source, { recursive: true })
  await writeFile(join(source, "source.json"), JSON.stringify({
    title: "Startup",
    color: "slate",
    feeds: [{ id: "feed", transport: "native", loader: { type: "custom", load: "./loaders.mjs#loadFeed" } }],
  }))
  await writeFile(join(source, "loaders.mjs"), `
import { access, writeFile } from "node:fs/promises";
export async function loadFeed(_, {signal}) {
  await writeFile(${JSON.stringify(loading)}, "loading");
  while (!await access(${JSON.stringify(release)}).then(() => true, () => false)) {
    signal.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return {items: [{title: "Post", url: "https://example.test/post"}]};
}
`)
  await Promise.all(Array.from({ length: 500 }, async (_, index) => {
    const directory = join(root, `sources/unused-${index}`)
    await mkdir(directory)
    await writeFile(join(directory, "source.json"), JSON.stringify({
      title: "Unused",
      color: "slate",
      feeds: [{ id: "feed", transport: "native", loader: { type: "custom", load: "./loaders.mjs#loadFeed" } }],
    }))
    await writeFile(join(directory, "loaders.mjs"), `
import { writeFile } from "node:fs/promises";
export async function loadFeed() {
  await writeFile(${JSON.stringify(unused)}, "executed");
  throw new Error("Unrequested Feed executed");
}
`)
  }))
  const child = Bun.spawn([resolve(app, "Contents/Resources", manifest.launcher)], {
    cwd: directory,
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_WEB_PORT: "0", NEWSNEXT_WEB_HOST: "127.0.0.1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  let output = ""
  const capture = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>) => {
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) output = (output + chunk).slice(-64 * 1024)
  }
  const diagnostics = Promise.all([capture(child.stdout), capture(child.stderr)])
  let nativePid: number | undefined
  let daemonPid: number | undefined
  try {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (child.exitCode !== null && child.exitCode !== 0)
        throw new Error(`Native launcher exited: ${output}`)
      try {
        daemonPid = (await rpcCall(endpoint, "status", {}, 500) as { pid: number }).pid
        break
      } catch {}
      await Bun.sleep(100)
    }
    assert.ok(daemonPid, `Native desktop failed to start its daemon: ${output}`)
    let visible = false
    for (let attempt = 0; attempt < 250; attempt++) {
      const state = await rpcCall(desktopEndpoint(endpoint), "status") as Status
      nativePid = state.pid
      assert.equal(state.daemonPid, daemonPid)
      if (state.windowState === "failed") throw new Error(`Native page failed to render: ${output}`)
      if (state.windowVisible) {
        assert.equal(state.windowState, "ready", "The window became visible before its page rendered")
        visible = true
        break
      }
      await Bun.sleep(100)
    }
    assert.ok(visible, `The rendered desktop window was not shown: ${output}`)
    await assert.rejects(() => stat(loading), { code: "ENOENT" })
    await assert.rejects(() => stat(unused), { code: "ENOENT" })
    assert.equal((await rpcCall(endpoint, "status") as { sourceCount: number }).sourceCount, 501)
    const descriptor = await rpcCall(endpoint, "actions.execute", { name: "feed.get", input: { feedId: "startup:feed" } }) as { id: string }
    assert.equal(descriptor.id, "startup:feed")
    await assert.rejects(() => stat(loading), { code: "ENOENT" })
    const requested = rpcCall(endpoint, "actions.execute", { name: "feed.load", input: { feedId: "startup:feed" } }, 10000)
    void requested.catch(() => {})
    let resolving = false
    for (let attempt = 0; attempt < 200; attempt++) {
      if (await stat(loading).catch(() => undefined)) {
        resolving = true
        break
      }
      await Bun.sleep(10)
    }
    assert.ok(resolving, "The requested Feed must execute on demand")
    assert.ok(await rpcCall(endpoint, "app.state", {}, 500), "An executing Feed must not block application state")
    assert.equal((await rpcCall(desktopEndpoint(endpoint), "status") as Status).windowVisible, true)
    await writeFile(release, "ready")
    assert.equal((await requested as { items: { url: string }[] }).items[0]?.url, "https://example.test/post")
    await assert.rejects(() => stat(unused), { code: "ENOENT" })
    const result = await rpcCall(endpoint, "javascript.eval", { script: "return (await client.status()).pid", timeoutMs: 5000 }) as { stdout: string }
    assert.equal(JSON.parse(result.stdout), daemonPid)
    assert.ok(nativePid)
    assert.notEqual(nativePid, daemonPid, "The shell and server must be separate processes")
    const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(daemonPid)]).stdout.toString().trim()
    assert.ok(command.includes("/runtime/server/snapshot-") && command.includes("/bin/newsnext-server"), `Unexpected daemon process: ${command}`)
    assert.ok(command.includes("--runtime-directory"), `Unexpected backend entrypoint: ${command}`)
    terminate(nativePid)
    let stopped = false
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        process.kill(nativePid, 0)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
        stopped = true
        break
      }
      await Bun.sleep(100)
    }
    assert.ok(stopped, `Native shutdown timed out: ${output}`)
    nativePid = undefined
    assert.equal((await rpcCall(endpoint, "status") as { pid: number }).pid, daemonPid, "Client quit must preserve the server")
    console.log("Native macOS desktop opened with 501 static Sources, executed a requested Feed independently and kept its Go server running after client shutdown")
  } catch (error) {
    console.error(output)
    throw error
  } finally {
    if (nativePid) terminate(nativePid)
    if (child.exitCode === null) child.kill("SIGTERM")
    await stopDaemon(endpoint)
    await diagnostics
    await rm(root, { recursive: true, force: true })
  }
}
if (import.meta.main)
  await verifyNative(resolve(process.argv[2]), process.argv.includes("--production"))
