import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { PROTOCOL_VERSION } from "@newsnext/daemon/config"
import { desktopEndpoint, desktopPausePath } from "@newsnext/daemon/desktop"
import { encodeFrame, FrameDecoder } from "@newsnext/daemon/framing"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/daemon/ipc"
import { stopDaemon } from "@newsnext/daemon/service"

export async function verifyBackground(app: string, production = false): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "newsnext-background-"))
  const database = join(root, "newsnext.history.db")
  const name = scopedIpcName(database, root, production)
  const endpoint = endpointPath(name)
  const entrypoint = join(app, "Contents/Resources/bin/newsnext")
  let owner: Bun.Subprocess<"ignore", "ignore", "ignore"> | undefined
  const hosts: Bun.Subprocess<"pipe", "pipe", "pipe">[] = []
  const readers: Promise<void>[] = []
  let desktopPid: number | undefined
  try {
    // Development lifecycle belongs to its owner, never to a browser connection.
    if (!production) {
      const manifest = JSON.parse(await readFile(join(app, "Contents/Resources/build.json"), "utf8"))
      owner = Bun.spawn([resolve(app, "Contents/Resources", manifest.launcher)], {
        env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_DESKTOP_BACKGROUND: "1", NEWSNEXT_WEB_HOST: "127.0.0.1", NEWSNEXT_WEB_PORT: "0" },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      })
    }
    for (let index = 0; index < 2; index++) {
      hosts.push(Bun.spawn([entrypoint, "native-host", "--db", database, "--config-dir", root, "--ipc-name", name, ...(production ? ["--production"] : [])], {
        env: { ...process.env, PATH: "/usr/bin:/bin", NEWSNEXT_WEB_HOST: "127.0.0.1", NEWSNEXT_WEB_PORT: "0" },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      }))
    }
    await Promise.all(hosts.map(async (host) => {
      const ready = Promise.withResolvers<void>()
      const decoder = new FrameDecoder()
      let stderr = ""
      const timeout = setTimeout(() => ready.reject(new Error(`Background startup timed out: ${stderr}`)), 25000)
      const diagnostics = (async () => {
        for await (const chunk of host.stderr.pipeThrough(new TextDecoderStream())) stderr = (stderr + chunk).slice(-64 * 1024)
      })()
      const frames = (async () => {
        for await (const chunk of host.stdout) {
          for (const value of decoder.push(Buffer.from(chunk))) {
            const message = value as { type: string }
            if (message.type === "error") throw new Error(JSON.stringify(value))
            if (message.type === "ready") ready.resolve()
          }
        }
        decoder.end()
      })()
      readers.push(diagnostics, frames)
      void diagnostics.catch(ready.reject)
      void frames.catch(ready.reject)
      void host.exited.then(code => ready.reject(new Error(`Host exited (${code}): ${stderr}`)))
      host.stdin.write(encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { id: randomUUID(), browser: "desktop-verification", extensionVersion: "1.0.0" } }))
      host.stdin.flush()
      try {
        await ready.promise
      } finally {
        clearTimeout(timeout)
      }
    }))
    const state = await rpcCall(desktopEndpoint(endpoint), "status") as { pid: number, daemonPid: number, windowVisible: boolean, trayVisible: boolean }
    desktopPid = state.pid
    assert.equal(state.windowVisible, false, "Extension startup must not create a window")
    assert.equal(state.trayVisible, true, "A running daemon must have a menu bar icon")
    const status = await rpcCall(endpoint, "status") as { pid: number, browsers: unknown[] }
    assert.equal(status.pid, state.daemonPid, "The daemon must be the supervised Bun child")
    assert.notEqual(status.pid, state.pid)
    assert.equal(status.browsers.length, 2, "Both browser connections must share the same daemon")
    const restarting = Bun.spawn([entrypoint, "restart", "--db", database, "--config-dir", root, "--ipc-name", name, ...(production ? ["--production"] : [])], { stdout: "pipe", stderr: "pipe" })
    const [code, stdout, stderr] = await Promise.all([restarting.exited, new Response(restarting.stdout).text(), new Response(restarting.stderr).text()])
    assert.equal(code, 0, stderr)
    assert.equal(JSON.parse(stdout).pid, state.daemonPid, "CLI restart must preserve the Bun child")
    const again = await rpcCall(desktopEndpoint(endpoint), "background") as { pid: number, windowVisible: boolean }
    assert.equal(again.pid, state.pid)
    assert.equal(again.windowVisible, false)
    await rpcCall(desktopEndpoint(endpoint), "open")
    let shown = false
    for (let attempt = 0; attempt < 250; attempt++) {
      const opened = await rpcCall(desktopEndpoint(endpoint), "status") as { windowVisible: boolean, windowState?: string }
      if (opened.windowState === "failed") throw new Error("The background desktop page failed to render")
      if (opened.windowVisible) {
        assert.equal(opened.windowState, "ready")
        shown = true
        break
      }
      await Bun.sleep(100)
    }
    assert.ok(shown, "Explicit open must show the window after rendering")
    for (const host of hosts) host.stdin.end()
    await stopDaemon(endpoint)
    let stopped = false
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        process.kill(desktopPid, 0)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error
        stopped = true
        break
      }
      await Bun.sleep(100)
    }
    assert.ok(stopped, "Desktop and menu bar must exit after the daemon stops")
    desktopPid = undefined
    const paused = Bun.spawn([entrypoint, "eval", "return 42", "--db", database, "--config-dir", root, "--ipc-name", name, ...(production ? ["--production"] : [])], { stdout: "pipe", stderr: "pipe" })
    assert.notEqual(await paused.exited, 0)
    assert.match(await new Response(paused.stderr).text(), /NewsNext was stopped/)
    await assert.rejects(() => rpcCall(endpoint, "status", {}, 500))
    const starting = Bun.spawn([entrypoint, "start", "--db", database, "--config-dir", root, "--ipc-name", name, ...(production ? ["--production"] : [])], { stdout: "pipe", stderr: "pipe" })
    const [startCode, , startError] = await Promise.all([starting.exited, new Response(starting.stdout).text(), new Response(starting.stderr).text()])
    assert.equal(startCode, 0, startError)
    desktopPid = (await rpcCall(desktopEndpoint(endpoint), "status") as { pid: number }).pid
    assert.ok(desktopPid, "CLI start must resume an explicitly stopped App")
    let resumed = false
    for (let attempt = 0; attempt < 250; attempt++) {
      const state = await rpcCall(desktopEndpoint(endpoint), "status") as { windowVisible: boolean, windowState?: string }
      if (state.windowState === "failed") throw new Error("CLI start failed to render the App")
      if (state.windowVisible) {
        resumed = true
        break
      }
      await Bun.sleep(100)
    }
    assert.ok(resumed, "CLI start must show the App window")
    await assert.rejects(() => readFile(desktopPausePath(root)), { code: "ENOENT" })
    process.kill(desktopPid, "SIGKILL")
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        process.kill(desktopPid, 0)
      } catch {
        break
      }
      await Bun.sleep(50)
    }
    desktopPid = undefined
    const recover = Bun.spawn([entrypoint, "eval", "return 42", "--db", database, "--config-dir", root, "--ipc-name", name, ...(production ? ["--production"] : [])], { stdout: "pipe", stderr: "pipe" })
    assert.equal(await recover.exited, 0, await new Response(recover.stderr).text())
    const recovered = await rpcCall(desktopEndpoint(endpoint), "status") as { pid: number, daemonPid: number, windowVisible: boolean, trayVisible: boolean }
    desktopPid = recovered.pid
    assert.equal(recovered.windowVisible, false)
    assert.equal(recovered.trayVisible, true)
    assert.equal((await rpcCall(endpoint, "status") as { pid: number }).pid, recovered.daemonPid)
    console.log("Supervised Bun child, concurrent background hosts, menu bar, CLI restart, opening windows, explicit-stop suppression, CLI start/resume and crash recovery verified")
  } catch (error) {
    console.error(await readFile(join(root, "logs/desktop.log"), "utf8").catch(() => "No desktop log"))
    console.error(await readFile(join(root, "logs/startup.log"), "utf8").catch(() => "No daemon startup log"))
    throw error
  } finally {
    for (const host of hosts) {
      host.stdin.end()
      if (host.exitCode === null) host.kill("SIGTERM")
    }
    await Promise.allSettled([...readers, ...hosts.map(host => host.exited)])
    await stopDaemon(endpoint)
    if (owner && owner.exitCode === null) owner.kill("SIGTERM")
    await owner?.exited
    if (desktopPid) {
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          process.kill(desktopPid, 0)
        } catch {
          break
        }
        await Bun.sleep(50)
      }
    }
    await rm(root, { recursive: true, force: true })
  }
}
if (import.meta.main)
  await verifyBackground(resolve(process.argv[2]), process.argv.includes("--production"))
