import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"

if (process.platform !== "darwin") throw new Error("WidgetKit verification requires macOS")
const root = resolve(import.meta.dirname, "../..")
const application = resolve(process.argv.slice(2).find(value => !value.startsWith("--")) ?? join(root, `build/development/darwin-${process.arch === "x64" ? "amd64" : process.arch}/NewsNext Dev.app`))
const run = async (args: string[], input?: Uint8Array): Promise<string> => {
  const child = Bun.spawn(args, { stdin: input ?? "ignore", stdout: "pipe", stderr: "pipe" })
  const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(`${args[0]} failed: ${error}`)
  return output
}
await run(["codesign", "--verify", "--deep", "--strict", application])
const exports = await run(["nm", "-gU", join(application, "Contents/Resources/native/widgetkit.dylib")])
for (const name of ["newsnextWidgetsConnect", "newsnextWidgetsRefresh", "newsnextWidgetsStop"]) {
  assert.ok(exports.includes(` _${name}\n`), `Missing host bridge export: ${name}`)
}
const metadata = Bun.spawnSync(["codesign", "--display", "--verbose=4", application]).stderr.toString()
const authority = metadata.match(/^Authority=((?:Apple Development|Developer ID Application):[^\n]+)/m)?.[1]
if (!authority) throw new Error("The packaged App needs an Apple signing identity")
const info = JSON.parse(await run(["plutil", "-convert", "json", "-o", "-", join(application, "Contents/Info.plist")]))
const extension = join(application, "Contents/PlugIns/NewsNextLiveCard.appex")
const extensionInfo = JSON.parse(await run(["plutil", "-convert", "json", "-o", "-", join(extension, "Contents/Info.plist")]))
for (const key of ["NewsNextWidgetAppGroup", "NewsNextWidgetEnvironment", "NewsNextWidgetKind"]) {
  assert.equal(extensionInfo[key], info[key], key)
}
assert.equal(extensionInfo.CFBundleIdentifier, `${info.CFBundleIdentifier}.livecard`)
const output = join(root, "build/widgetkit")
await mkdir(output, { recursive: true })
const staging = await mkdtemp(join(output, ".readback-"))
try {
  // Headless diagnostics only: no extension registration, windows or services.
  const probe = join(staging, "WidgetProbe.app")
  await mkdir(join(probe, "Contents/MacOS"), { recursive: true })
  await copyFile(join(application, "Contents/embedded.provisionprofile"), join(probe, "Contents/embedded.provisionprofile"))
  await writeFile(join(probe, "Contents/Info.plist"), JSON.stringify({ ...info, CFBundleIdentifier: `${info.CFBundleIdentifier}.widgetprobe`, CFBundleExecutable: "WidgetProbe", CFBundleURLTypes: [] }))
  await run(["plutil", "-convert", "xml1", join(probe, "Contents/Info.plist")])
  await cp(join(extension, "Contents/Resources"), join(probe, "Contents/Resources"), { recursive: true })
  const sources = ["WidgetRuntime", "LiveCardSnapshot", "LiveCardAppearance", "LiveCardView", "WidgetLinks", "WidgetJSON", "WidgetProjection", "WidgetStore", "DaemonClient", "WidgetPublisher", "WidgetProbe"].map(name => join(root, `widgetkit/${name}.swift`))
  const executable = join(probe, "Contents/MacOS/WidgetProbe")
  await run(["xcrun", "swiftc", "-swift-version", "6", "-O", "-target", `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx14.0`, ...sources, "-o", executable])
  const entitlements = join(staging, "probe.entitlements")
  const groups = `<key>com.apple.security.application-groups</key><array><string>${info.NewsNextWidgetAppGroup}</string></array><key>com.apple.developer.team-identifier</key><string>${info.NewsNextWidgetAppGroup.split(".")[0]}</string>`
  const plist = (sandbox: boolean) => `<?xml version="1.0"?><plist version="1.0"><dict>${groups}${sandbox ? "<key>com.apple.security.app-sandbox</key><true/>" : ""}</dict></plist>`
  await writeFile(entitlements, plist(false))
  const sign = () => run(["codesign", "--force", "--sign", authority, "--options", "runtime", "--timestamp=none", "--entitlements", entitlements, "--generate-entitlement-der", probe])
  await sign()
  await run([executable, "--render", join(output, "samples")])
  if (process.argv.includes("--sync")) {
    assert.equal(info.NewsNextWidgetEnvironment, "development", "Real-data diagnostics require the development App")
    // Authenticate only to the already-running dev daemon. Never launch one.
    const backend = "http://127.0.0.1:2333"
    const response = await fetch(`${backend}/api/login`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: "{}" })
    assert.equal(response.status, 200, "The existing development daemon must be available")
    const { token } = await response.json() as { token: string }
    const result = JSON.parse(await run([executable, "--sync", join(output, "previews")], Buffer.from(JSON.stringify({ backend, token }))))
    console.log(`Published ${result.cards.length} LiveCards from the running development daemon`)
  }
  for (const option of process.argv.slice(2).filter(value => value.startsWith("--card="))) {
    const id = option.slice("--card=".length)
    assert.match(id, /^[\w-]{1,128}$/, "Invalid preview card ID")
    await run([executable, "--render-card", id, join(output, "cards", id)])
  }
  // The same read path under the extension's sandbox, without network access.
  await writeFile(entitlements, plist(true))
  await sign()
  console.log((await run([executable, "--read-shared"])).trim())
  console.log("Verified host/extension signing, identities and sandboxed shared-container access")
} finally {
  await rm(staging, { recursive: true, force: true })
}
