import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { rpcCall } from "@newsnext/daemon/ipc"
import { installDesktopCLI } from "../src/cli.ts"
import { DesktopDaemon } from "../src/daemon.ts"
import { verifyBackground } from "./verify-background.ts"
import { verifyNative } from "./verify-native.ts"
import { verifyRPC } from "./verify-rpc.ts"

const app = resolve(process.argv.slice(2).find(argument => !argument.startsWith("--")) ?? "build/dev-macos-arm64/NewsNext-dev.app")
const resources = join(app, "Contents", "Resources")
const runtime = join(app, "Contents", "MacOS", "bun")
if (!process.argv.includes("--bundled-runtime")) {
  const child = spawn(runtime, [import.meta.path, app, "--bundled-runtime", ...process.argv.slice(2).filter(argument => argument.startsWith("--"))], { stdio: "inherit" })
  const [code] = await once(child, "exit")
  process.exit(code ?? 1)
}
const config = JSON.parse(await readFile(join(resources, "build.json"), "utf8"))
const main = await readFile(join(resources, "app", "bun", "index.js"), "utf8")
assert.doesNotMatch(main, /from\s*["']@newsnext\//, "Packaged host must resolve its shared runtime without workspace packages")
const host = await import(pathToFileURL(join(resources, "app", "daemon", "host.js")).href)
assert.equal(typeof host.configFor, "function")
assert.equal(typeof host.RpcPeer.connect, "function")
assert.ok((await readFile(join(resources, "app", "desktop-bridge.js"))).length > 0, "Desktop RPC bridge is missing")
if (process.platform === "darwin") {
  assert.ok((await readFile(join(resources, "app", "native", "webview-preferences.dylib"))).length > 0, "Desktop WebView preferences library is missing")
}
const html = await readFile(join(resources, "app", "daemon", "web", "index.html"), "utf8")
assert.ok(html.includes("<html"), "Desktop local Web entrypoint is missing")
for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]+)"/g)) {
  await readFile(join(resources, "app", "daemon", "web", match[1]!))
}
assert.equal(Bun.version, config.runtimeVersions.bun)
assert.equal(config.mainProcess, "bun")
assert.deepEqual(config.availableRenderers, ["native"])
const root = await mkdtemp(join(tmpdir(), "newsnext-desktop-"))
process.env.NEWSNEXT_CONFIG_DIR = root
process.env.NEWSNEXT_WEB_PORT = "0"
process.env.NEWSNEXT_WEB_HOST = "127.0.0.1"
const production = config.buildEnvironment !== "dev"
const owner = new DesktopDaemon(resources, production)
const contender = new DesktopDaemon(resources, production)
try {
  const url = await owner.connect()
  const cli = await installDesktopCLI(resources, join(root, "command line tools"))
  const command = Bun.spawn([cli, "eval", "return 42"], {
    env: { ...process.env, PATH: "/usr/bin:/bin" },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [code, stdout, stderr] = await Promise.all([command.exited, new Response(command.stdout).text(), new Response(command.stderr).text()])
  assert.equal(code, 0, stderr)
  assert.equal(JSON.parse(stdout), 42, "Installed CLI must use the App runtime and connect over IPC")
  await verifyRPC(resources, owner)
  await assert.rejects(() => contender.connect(), /already open for writing/)
  assert.equal((await rpcCall(owner.config.endpoint, "status") as { pid: number }).pid, process.pid)
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.ok((await response.text()).includes("<html"))
  const result = await rpcCall(owner.config.endpoint, "javascript.eval", { script: "return { runtime: Bun.version, value: 42 }", timeoutMs: 5000 }) as { stdout: string }
  assert.deepEqual(JSON.parse(result.stdout), { runtime: Bun.version, value: 42 })
  await contender.close()
  assert.equal((await rpcCall(owner.config.endpoint, "status") as { webUrl: string }).webUrl, url)
  await owner.restart()
  assert.equal((await rpcCall(owner.config.endpoint, "status") as { pid: number }).pid, process.pid)
  await owner.close()
  await assert.rejects(() => rpcCall(owner.config.endpoint, "status"))
  const interrupted = new DesktopDaemon(resources, production)
  const starting = assert.rejects(interrupted.connect(), /closing/)
  await interrupted.close()
  await starting
  await assert.rejects(() => rpcCall(interrupted.config.endpoint, "status"))
  console.log(`Installed CLI, embedded daemon PID, Web assets, SDK Worker, exclusive ownership, shutdown and quitting during startup verified on bundled Bun ${Bun.version}`)
  if (process.argv.includes("--native")) {
    await verifyNative(app)
    await verifyBackground(app)
  }
} finally {
  await contender.close()
  await owner.close()
  await rm(root, { recursive: true, force: true })
}
