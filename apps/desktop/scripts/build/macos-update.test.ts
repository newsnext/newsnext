import { $ } from "bun"
import { Buffer } from "node:buffer"
import { createHash, generateKeyPairSync, verify } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import desktop from "../../package.json"
import { writeMacUpdate } from "./macos-update"

it("archives the embedded extension and signs the final archive in the updater format", async () => {
  const directory = await mkdtemp(join(tmpdir(), "newsnext-widget-update-"))
  try {
    const app = join(directory, "NewsNext.app")
    const extension = join(app, "Contents/PlugIns/LiveCard.appex/Contents")
    await mkdir(extension, { recursive: true })
    await writeFile(join(extension, "Info.plist"), "extension")
    const keys = generateKeyPairSync("ed25519")
    const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32)
    const seed = keys.privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32)
    await writeMacUpdate({ slug: "newsnext", version: desktop.version, updates: { publicKey: publicKey.toString("base64"), github: "newsnext/app" } }, directory, "darwin-arm64", app, Buffer.concat([seed, publicKey]).toString("base64"))
    const manifest = JSON.parse(await readFile(join(directory, "update-darwin-arm64.json"), "utf8"))
    const archive = await readFile(join(directory, `newsnext-${desktop.version}-darwin-arm64.tar.gz`))
    expect(manifest.size).toBe(archive.length)
    expect(verify(null, createHash("sha256").update(archive).digest(), keys.publicKey, Buffer.from(manifest.signature, "base64"))).toBe(true)
    expect(await $`tar -tzf ${join(directory, `newsnext-${desktop.version}-darwin-arm64.tar.gz`)}`.text()).toContain("Contents/PlugIns/LiveCard.appex/Contents/Info.plist")
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
