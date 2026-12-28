import type { Status } from "../../internal/control/control.gen.ts"
import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/tooling/daemon/dev/ipc-client"
import { stopDaemon } from "@newsnext/tooling/daemon/dev/server-process"
import { desktopEndpoint } from "./desktop-paths.ts"
import { connectedDesktop, deferredFeed, waitForDesktopExit } from "./server-harness.ts"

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
  await using feed = deferredFeed()
  await feed.install(root, "slow")
  await Promise.all(Array.from({ length: 500 }, (_, index) => feed.install(root, `unused-${index}`)))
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
    const state = await connectedDesktop(endpoint, daemonPid)
    nativePid = state.pid
    assert.ok(state.trayVisible)
    assert.equal(state.settingsVisible, false)
    assert.equal((await fetch(state.backend)).status, 200)
    assert.equal((await rpcCall(endpoint, "status") as { sourceCount: number }).sourceCount, 501)
    const { requested } = await feed.start(endpoint)
    assert.equal((await rpcCall(desktopEndpoint(endpoint), "status") as Status).trayVisible, true)
    feed.release()
    const { result: loaded } = await requested as { result: { items: { value: { url: string } }[] } }
    assert.equal(loaded.items[0]?.value.url, "https://example.com/post")
    const result = await rpcCall(endpoint, "javascript.eval", { script: "return (await client.status()).pid", timeoutMs: 5000 }) as { stdout: string }
    assert.equal(JSON.parse(result.stdout), daemonPid)
    assert.ok(nativePid)
    assert.notEqual(nativePid, daemonPid, "The shell and server must be separate processes")
    const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(daemonPid)]).stdout.toString().trim()
    assert.ok(command.includes("/runtime/server/snapshot-") && command.includes("/bin/newsnext-server"), `Unexpected daemon process: ${command}`)
    assert.ok(command.includes("--runtime-directory"), `Unexpected backend entrypoint: ${command}`)
    terminate(nativePid)
    await waitForDesktopExit(nativePid)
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
