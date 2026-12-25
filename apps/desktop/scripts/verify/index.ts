import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import process from "node:process"
import { appEnvironment } from "@newsnext/internal-contracts/environment"
import { PROTOCOL_VERSION } from "@newsnext/internal-contracts/native-protocol"
import { rpcCall } from "@newsnext/tooling/daemon/dev/ipc-client"
import { encodeFrame, FrameDecoder } from "@newsnext/tooling/daemon/dev/ipc-framing"
import { verifyBackground } from "./background-lifecycle.ts"
import { verifyFrontend } from "./frontend-loading.ts"
import { verifyNative } from "./native-launch.ts"
import { verifyRuntime } from "./script-runtime.ts"
import { verificationHost, verifyFeedShutdown } from "./server-harness.ts"

const rootPath = resolve(import.meta.dirname, "../..")
const platform = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`
const builds = join(rootPath, "build/verification", platform)
const argument = process.argv.slice(2).find(value => !value.startsWith("--"))
const app = argument ? resolve(argument) : process.platform === "darwin" ? join(builds, `${appEnvironment(false).desktopName}.app`) : builds
const resources = process.platform === "darwin" ? join(app, "Contents/Resources") : app
const runtime = join(resources, "bin", process.platform === "win32" ? "newsnext-server.exe" : "newsnext-server")
const manifest = JSON.parse(await readFile(join(resources, "build.json"), "utf8"))
assert.equal(manifest.framework, "mygo")
const html = await readFile(join(resources, "app/daemon/web/index.html"), "utf8")
assert.ok(html.includes("<html"))
for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)) await readFile(join(resources, "app/daemon/web", match[1]!))
const root = await mkdtemp(join(tmpdir(), "newsnext-mygo-"))
const host = verificationHost(resources, root)
try {
  await verifyFrontend(resources, join(root, "frontend"))
  await verifyFeedShutdown(resources, join(root, "feed-shutdown"))
  const connection = await host.ready()
  assert.ok(connection)
  await verifyRuntime(runtime, root)
  const endpoint = connection.endpoint
  const status = await rpcCall(endpoint, "status") as { pid: number }
  assert.equal(status.pid, (await host.process()).pid)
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
    stdin: encodeFrame({ type: "hello", protocolVersion: PROTOCOL_VERSION + 1, browser: { installationId: "verification", browser: "Test", extensionVersion: "1" } }),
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
  const sdk = Bun.spawn([installed, "eval", "return await client.history.datasetPage({limit: 1})"], {
    env: { ...process.env, NEWSNEXT_CONFIG_DIR: root, PATH: "/usr/bin:/bin" },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [sdkCode, sdkOutput, sdkError] = await Promise.all([sdk.exited, new Response(sdk.stdout).text(), new Response(sdk.stderr).text()])
  assert.equal(sdkCode, 0, sdkError)
  assert.deepEqual(JSON.parse(sdkOutput), { datasets: [], hasMore: false })
  const options = { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ method: "app.state" }) }
  assert.equal((await fetch(`${connection.backend}/api/rpc`, options)).status, 200)
  await rpcCall(connection.endpoint, "app.updateWebAccess", { enabled: false, lanAccess: false })
  assert.equal((await fetch(`${connection.backend}/api/rpc`, options)).status, 403)
  assert.equal((await fetch(`${connection.backend}/api/rpc`, { ...options, headers: { ...options.headers, Authorization: `Bearer ${connection.token}` } })).status, 200)
  await rpcCall(connection.endpoint, "app.updateWebAccess", { enabled: true, lanAccess: false })
  const worker = await rpcCall(endpoint, "javascript.eval", { script: "return { value: 42 }", timeoutMs: 5000 }) as { stdout: string }
  assert.deepEqual(JSON.parse(worker.stdout), { value: 42 })
  const reservation = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const nextPort = reservation.port
  await reservation.stop(true)
  await rpcCall(endpoint, "app.updateWebAccess", { port: nextPort, lanAccess: false })
  assert.equal((await host.connection()).backend, `http://127.0.0.1:${nextPort}`, "Desktop reconnect must use the changed backend address")
  host.disconnect()
  assert.equal((await rpcCall(endpoint, "status") as { pid: number }).pid, (await host.process()).pid, "Closing a desktop session must keep the server running")
  await host.close()
  await assert.rejects(() => rpcCall(endpoint, "status"))
  await assert.rejects(() => readFile(join(root, "runtime/server/paused")), { code: "ENOENT" })
  const retiring = verificationHost(resources, root)
  let restarted: ReturnType<typeof verificationHost> | undefined
  try {
    await retiring.ready()
    restarted = verificationHost(resources, root)
    const ready = restarted.ready()
    assert.equal(await Promise.race([ready.then(() => true), Bun.sleep(150).then(() => false)]), false, "A new child must wait for the retiring daemon")
    await retiring.close()
    assert.ok(await ready, "A new child must acquire ownership after the old daemon drains")
    await restarted.shutdown(true)
  } finally {
    await retiring.close()
    await restarted?.close()
  }
  assert.ok((await readFile(join(root, "runtime/server/paused"), "utf8")).includes("Server stopped"))
  const recovery = Bun.spawn(["go", "test", "./internal/app", "-run", "^TestPackaged", "-count=1"], {
    cwd: rootPath,
    env: { ...process.env, NEWSNEXT_DESKTOP_TEST_RESOURCES: resources },
    stdout: "inherit",
    stderr: "inherit",
  })
  assert.equal(await recovery.exited, 0, "Packaged native control and backend crash recovery failed")
  console.log("Packaged CLI, native singleton ownership, authenticated HTTP, moejs SDK, server restart/recovery, retiring-owner takeover, client disconnect survival and explicit-stop suppression verified with isolated data")
  if (process.argv.includes("--native")) {
    await verifyNative(app, manifest.production)
    await verifyBackground(app, manifest.production)
  }
} finally {
  await host.close()
  await rm(root, { recursive: true, force: true })
}
