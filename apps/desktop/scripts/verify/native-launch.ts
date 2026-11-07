import type { Status } from "../../src/control.gen.ts"
import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/dev/ipc-client"
import { stopDaemon } from "@newsnext/daemon/dev/server-process"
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
  const endpoint = endpointPath(scopedIpcName(join(root, "newsnext.history.db"), root, production))
  const directory = await realpath(join(app, "Contents", "MacOS"))
  const manifest = await Bun.file(join(app, "Contents/Resources/build.json")).json()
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
    const result = await rpcCall(endpoint, "javascript.eval", { script: "return (await client.status()).pid", timeoutMs: 5000 }) as { stdout: string }
    assert.equal(JSON.parse(result.stdout), daemonPid)
    assert.ok(nativePid)
    assert.notEqual(nativePid, daemonPid, "The shell and server must be separate processes")
    const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(daemonPid)]).stdout.toString().trim()
    assert.ok(command.includes("/Resources/bin/newsnext-server"), `Unexpected daemon process: ${command}`)
    assert.ok(command.includes("--desktop"), `Unexpected backend entrypoint: ${command}`)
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
    await assert.rejects(() => rpcCall(endpoint, "status"))
    console.log("Native macOS desktop showed its window after the first screen rendered, supervised its Go server and shut down cleanly")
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
