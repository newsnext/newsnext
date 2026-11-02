import { Database } from "bun:sqlite"
import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import process from "node:process"
import { encodeFrame, FrameDecoder } from "@newsnext/daemon/framing"
import { rpcCall } from "@newsnext/daemon/ipc"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { verifyBackground } from "./verify-background.ts"
import { verifyFrontend } from "./verify-frontend.ts"
import { verificationHost, verifyStartupShutdown } from "./verify-host.ts"
import { verifyNative } from "./verify-native.ts"
import { verifyRuntime } from "./verify-runtime.ts"

const rootPath = resolve(import.meta.dirname, "..")
const platform = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`
const builds = join(rootPath, "build/verification", platform)
const argument = process.argv.slice(2).find(value => !value.startsWith("--"))
const app = argument ? resolve(argument) : process.platform === "darwin" ? join(builds, `${appEnvironment(false).desktopName}.app`) : builds
const resources = process.platform === "darwin" ? join(app, "Contents/Resources") : app
const runtime = join(resources, "bin", process.platform === "win32" ? "bun.exe" : "bun")
const manifest = JSON.parse(await readFile(join(resources, "build.json"), "utf8"))
assert.equal(manifest.framework, "mygo")
const metadata = JSON.parse(await readFile(join(resources, "bin/runtime.json"), "utf8"))
assert.equal(metadata.cli, false)
assert.equal(metadata.revision, manifest.bunRevision)
const html = await readFile(join(resources, "app/daemon/web/index.html"), "utf8")
assert.ok(html.includes("<html"))
for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)) await readFile(join(resources, "app/daemon/web", match[1]!))
const root = await mkdtemp(join(tmpdir(), "newsnext-mygo-"))
const host = verificationHost(resources, root)
try {
  await verifyFrontend(resources, join(root, "frontend"))
  await verifyStartupShutdown(resources, join(root, "startup"))
  await verifyRuntime(runtime, root)
  const connection = await host.ready()
  assert.ok(connection)
  const endpoint = connection.endpoint
  const status = await rpcCall(endpoint, "status") as { pid: number }
  assert.equal(status.pid, host.child.pid)
  const logs = await rpcCall(endpoint, "logsFollow", { limit: 20, follow: false }) as { entries: { target: string, message: string }[] }
  const timings = logs.entries.filter(entry => entry.target === "newsnext::startup").map(entry => entry.message).join("\n")
  assert.match(timings, /database=[\d.]+ms/)
  assert.match(timings, /http=[\d.]+ms, ipc=[\d.]+ms/)
  console.log(timings)
  const script = /src="(\/assets\/[^"?#]+\.js)"/.exec(html)![1]!
  const scriptFile = Bun.file(join(resources, "app/daemon/web", script))
  const compressedFile = Bun.file(`${scriptFile.name}.br`)
  const compressed = await fetch(`${connection.backend}${script}`, { headers: { "Accept-Encoding": "br" } })
  assert.equal(compressed.headers.get("content-encoding"), "br")
  assert.equal(compressed.headers.get("content-length"), String(compressedFile.size))
  assert.equal(await compressed.text(), await scriptFile.text())
  assert.match(compressed.headers.get("cache-control") ?? "", /immutable/)
  assert.equal((await fetch(`${connection.backend}${script}`, { headers: { "Accept-Encoding": "br", "If-None-Match": compressed.headers.get("etag")! } })).status, 304)
  console.log(`Packaged static asset: ${scriptFile.size} bytes → ${compressedFile.size} bytes with Brotli`)
  const executable = join(resources, "bin", process.platform === "win32" ? "newsnext.exe" : "newsnext")
  const native = join(resources, "bin", process.platform === "win32" ? "newsnext-native-host.exe" : "newsnext-native-host")
  if (process.platform !== "win32") assert.equal(await readlink(native), "newsnext")
  const registrationDirectory = join(root, "browser registration")
  await mkdir(registrationDirectory)
  const registration = Bun.spawn([executable, "install-native-host", "--current-dir", "chromium-based"], {
    cwd: registrationDirectory,
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: join(root, "ignored-custom-config"), PATH: "/usr/bin:/bin" },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [registrationCode, registrationOutput, registrationError] = await Promise.all([registration.exited, new Response(registration.stdout).text(), new Response(registration.stderr).text()])
  assert.equal(registrationCode, 0, registrationError)
  assert.match(registrationOutput, /Registered browser bridge/)
  const registered = JSON.parse(await readFile(join(registrationDirectory, `${appEnvironment(manifest.production).nativeHost}.json`), "utf8"))
  assert.equal(registered.path, join(await realpath(resources), "bin", basename(native)))
  await assert.rejects(() => readFile(join(root, "runtime/native-host")), { code: "ENOENT" })
  const bridge = Bun.spawn([native, "chrome-extension://browser-supplied-origin/"], {
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: join(root, "ignored-custom-config"), PATH: "/usr/bin:/bin" },
    stdin: encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION + 1, browser: { id: "verification", browser: "Test", extensionVersion: "1" } }),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [bridgeCode, bridgeOutput, bridgeError] = await Promise.all([bridge.exited, new Response(bridge.stdout).arrayBuffer(), new Response(bridge.stderr).text()])
  assert.equal(bridgeCode, 0, bridgeError)
  const decoder = new FrameDecoder(1024 * 1024)
  assert.deepEqual(decoder.push(Buffer.from(bridgeOutput)).map(frame => (frame as { code: string }).code), ["PROTOCOL_INCOMPATIBLE"])
  decoder.end()
  await assert.rejects(() => readFile(join(resources, "app/daemon/cli.js")), { code: "ENOENT" })
  let installed = executable
  if (process.platform !== "win32") {
    const directory = join(root, "command line tools")
    await mkdir(directory)
    installed = join(directory, "newsnext")
    await symlink(executable, installed)
  }
  const cli = Bun.spawn([installed, "eval", "return 42"], { env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" })
  const [code, output, error] = await Promise.all([cli.exited, new Response(cli.stdout).text(), new Response(cli.stderr).text()])
  assert.equal(code, 0, error)
  assert.equal(JSON.parse(output), 42)
  const sdk = Bun.spawn([installed, "__sdk"], {
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, PATH: "/usr/bin:/bin" },
    stdin: new TextEncoder().encode(JSON.stringify({ version: 1, method: "history.query", query: { type: "datasets" }, timeoutMs: 5000 })),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [sdkCode, sdkOutput, sdkError] = await Promise.all([sdk.exited, new Response(sdk.stdout).text(), new Response(sdk.stderr).text()])
  assert.equal(sdkCode, 0, sdkError)
  assert.deepEqual(sdkOutput.trim().split("\n").map(line => JSON.parse(line)), [{ version: 1, type: "data", data: { datasets: [], hasMore: false } }, { version: 1, type: "end" }])
  for (const origin of ["null", "mygo://localhost", "http://mygo.localhost"]) {
    const options: { method: string, headers: Record<string, string>, body: string } = { method: "POST", headers: { "Origin": origin, "Content-Type": "application/json", "X-NewsNext-Client": "web", "Authorization": `Bearer ${connection.token}` }, body: JSON.stringify({ method: "app.state" }) }
    assert.equal((await fetch(`${connection.backend}/api/rpc`, options)).status, 200)
    assert.equal((await fetch(`${connection.backend}/api/rpc`, { ...options, headers: { ...options.headers, Authorization: "Bearer incorrect" } })).status, 403)
  }
  const worker = await rpcCall(endpoint, "javascript.eval", { script: "return { revision: Bun.revision, value: 42 }", timeoutMs: 5000 }) as { stdout: string }
  assert.deepEqual(JSON.parse(worker.stdout), { revision: manifest.bunRevision, value: 42 })
  const reservation = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const nextPort = reservation.port
  await reservation.stop(true)
  await rpcCall(endpoint, "app.updateWebAccess", { port: nextPort, lanAccess: false, requirePassword: false })
  assert.equal((await host.call("connect")).connection?.backend, `http://127.0.0.1:${nextPort}`, "Desktop reconnect must use the changed backend address")
  await host.close(true)
  await assert.rejects(() => rpcCall(endpoint, "status"))
  await assert.rejects(() => readFile(join(root, "runtime/desktop/paused")), { code: "ENOENT" })
  const retiringLock = new Database(join(root, "runtime/desktop/instance.sqlite"))
  retiringLock.run("BEGIN EXCLUSIVE")
  let lockReleased = false
  const releaseLock = () => {
    if (lockReleased) return
    lockReleased = true
    retiringLock.close()
  }
  const releaseRetiringLock = setTimeout(releaseLock, 500)
  const restarted = verificationHost(resources, root)
  try {
    assert.ok(await restarted.ready(), "A new child must acquire ownership after the old child releases its lock")
    await restarted.call("quit", { explicit: true })
  } finally {
    clearTimeout(releaseRetiringLock)
    releaseLock()
    await restarted.close(true)
  }
  assert.ok((await readFile(join(root, "runtime/desktop/paused"), "utf8")).includes("explicitly stopped"))
  const recovery = Bun.spawn(["go", "test", "./src", "-run", "^TestPackagedBackendRecovery$", "-count=1"], {
    cwd: rootPath,
    env: { ...process.env, NEWSNEXT_DESKTOP_TEST_RESOURCES: resources },
    stdout: "inherit",
    stderr: "inherit",
  })
  assert.equal(await recovery.exited, 0, "Packaged native control and backend crash recovery failed")
  console.log("Packaged CLI, native singleton ownership, authenticated HTTP, SDK Worker, server restart/recovery, retiring-owner takeover, parent EOF cleanup and explicit-stop suppression verified with isolated data")
  if (process.argv.includes("--native")) {
    await verifyNative(app, manifest.production)
    await verifyBackground(app, manifest.production)
  }
} finally {
  await host.close(true)
  await rm(root, { recursive: true, force: true })
}
