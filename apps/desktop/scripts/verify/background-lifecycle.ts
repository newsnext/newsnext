import type { Status } from "../../internal/control/control.gen.ts"
import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { parseHostMessage, PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { endpointPath, rpcCall, scopedIpcName } from "@newsnext/tooling/daemon/dev/ipc-client"
import { encodeFrame, FrameDecoder } from "@newsnext/tooling/daemon/dev/ipc-framing"
import { stopDaemon } from "@newsnext/tooling/daemon/dev/server-process"
import { connectBrowser } from "@newsnext/tooling/daemon/dev/test-fixtures"
import { desktopEndpoint, serverPausePath } from "./desktop-paths.ts"
import { connectedDesktop, waitForDesktopExit } from "./server-harness.ts"

export async function verifyBackground(app: string, production = false): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "newsnext-background-"))
  const database = join(root, "data", "newsnext.history.db")
  const name = scopedIpcName(database, root, production)
  const endpoint = endpointPath(name)
  const entrypoint = join(app, "Contents/Resources/bin/newsnext")
  const cli = async (...args: string[]) => {
    const child = Bun.spawn([entrypoint, ...args], { env: { ...process.env, NEWSNEXT_CONFIG_DIR: root }, stdout: "pipe", stderr: "pipe" })
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code, stdout, stderr }
  }
  let owner: Bun.Subprocess<"ignore", "ignore", "ignore"> | undefined
  const hosts: Bun.Subprocess<"pipe", "pipe", "pipe">[] = []
  const readers: Promise<void>[] = []
  const sessions = new AbortController()
  let desktopPid: number | undefined
  try {
    const manifest = JSON.parse(await readFile(join(app, "Contents/Resources/build.json"), "utf8"))
    owner = Bun.spawn([resolve(app, "Contents/Resources", manifest.launcher)], {
      env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, NEWSNEXT_DESKTOP_BACKGROUND: "1", NEWSNEXT_WEB_HOST: "127.0.0.1", NEWSNEXT_WEB_PORT: "0" },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    for (let index = 0; index < 2; index++) {
      hosts.push(Bun.spawn([entrypoint, "native-host"], {
        env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, PATH: "/usr/bin:/bin", NEWSNEXT_WEB_HOST: "127.0.0.1", NEWSNEXT_WEB_PORT: "0" },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      }))
    }
    await Promise.all(hosts.map(async (host) => {
      const ready = Promise.withResolvers<{ url: string, ticket: string }>()
      const decoder = new FrameDecoder()
      let stderr = ""
      const timeout = setTimeout(() => ready.reject(new Error(`Background startup timed out: ${stderr}`)), 25000)
      const diagnostics = (async () => {
        for await (const chunk of host.stderr.pipeThrough(new TextDecoderStream())) stderr = (stderr + chunk).slice(-64 * 1024)
      })()
      const frames = (async () => {
        for await (const chunk of host.stdout) {
          for (const value of decoder.push(Buffer.from(chunk))) {
            const message = parseHostMessage(value)
            if (message.type === "error") throw new Error(message.message)
            ready.resolve(message)
          }
        }
        decoder.end()
      })()
      readers.push(diagnostics, frames)
      void diagnostics.catch(ready.reject)
      void frames.catch(ready.reject)
      void host.exited.then(code => ready.reject(new Error(`Host exited (${code}): ${stderr}`)))
      host.stdin.write(encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION, browser: { installationId: randomUUID(), browser: "desktop-verification", extensionVersion: "1.0.0" } }))
      host.stdin.flush()
      try {
        await connectBrowser(await ready.promise, AbortSignal.any([sessions.signal, AbortSignal.timeout(25000)]))
      } finally {
        clearTimeout(timeout)
      }
    }))
    const status = await rpcCall(endpoint, "status") as { pid: number, browsers: { connected: boolean }[] }
    const state = await connectedDesktop(endpoint, status.pid)
    desktopPid = state.pid
    assert.equal(state.settingsVisible, false, "The background App must keep settings closed")
    assert.equal(state.trayVisible, true, "A running daemon must have a menu bar icon")
    assert.notEqual(status.pid, state.pid)
    assert.equal(status.browsers.filter(browser => browser.connected).length, 2, "Both browser connections must share the same daemon")
    const { code, stdout, stderr } = await cli("restart")
    assert.equal(code, 0, stderr)
    assert.match(stdout, /NewsNext Server is running/)
    const restarted = await rpcCall(endpoint, "status") as { pid: number }
    assert.notEqual(restarted.pid, state.daemonPid, "CLI restart must replace the Go server")
    await connectedDesktop(endpoint, restarted.pid)
    const again = await rpcCall(desktopEndpoint(endpoint), "background") as Status
    assert.equal(again.pid, state.pid)
    assert.equal(again.settingsVisible, false)
    await rpcCall(desktopEndpoint(endpoint), "open")
    assert.equal((await fetch(again.backend)).status, 200)
    await stopDaemon(endpoint)
    assert.equal((await rpcCall(desktopEndpoint(endpoint), "status") as Status).pid, desktopPid, "Server Stop must keep the desktop client alive")
    const paused = await cli("eval", "return 42")
    assert.notEqual(paused.code, 0)
    assert.match(paused.stderr, /server is stopped/)
    await assert.rejects(() => rpcCall(endpoint, "status", {}, 500))
    const starting = await cli("start")
    assert.equal(starting.code, 0, starting.stderr)
    const resumed = await connectedDesktop(endpoint, (await rpcCall(endpoint, "status") as { pid: number }).pid)
    assert.equal(resumed.pid, desktopPid, "CLI start must reconnect the running desktop")
    assert.equal((await fetch(resumed.backend)).status, 200)
    await assert.rejects(() => readFile(serverPausePath(root)), { code: "ENOENT" })
    process.kill(desktopPid, "SIGKILL")
    await waitForDesktopExit(desktopPid)
    desktopPid = undefined
    const recover = await cli("eval", "return 42")
    assert.equal(recover.code, 0, recover.stderr)
    assert.equal(recover.stdout.trim(), "42")
    await assert.rejects(() => rpcCall(desktopEndpoint(endpoint), "status"))
    assert.ok(await rpcCall(endpoint, "status"), "Killing the desktop client must keep the server running")
    console.log("Independent server, browser hosts, client reconnect, CLI restart/start/stop and client crash survival verified")
  } catch (error) {
    console.error(await readFile(join(root, "logs/desktop.log"), "utf8").catch(() => "No desktop log"))
    console.error(await readFile(join(root, "logs/startup.log"), "utf8").catch(() => "No daemon startup log"))
    throw error
  } finally {
    sessions.abort()
    for (const host of hosts) {
      host.stdin.end()
      if (host.exitCode === null) host.kill("SIGTERM")
    }
    await Promise.allSettled([...readers, ...hosts.map(host => host.exited)])
    await stopDaemon(endpoint)
    if (desktopPid) process.kill(desktopPid, "SIGTERM")
    if (owner && owner.exitCode === null) owner.kill("SIGTERM")
    await owner?.exited
    if (desktopPid) await waitForDesktopExit(desktopPid)
    await rm(root, { recursive: true, force: true })
  }
}
if (import.meta.main)
  await verifyBackground(resolve(process.argv[2]), process.argv.includes("--production"))
