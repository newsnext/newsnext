import type { MacOSConfig } from "mygo-cli"
import { createHash } from "node:crypto"
import { copyFile, mkdir, mkdtemp, open, rename, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { renderDmgArtwork } from "./dmg-artwork.ts"

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn(command, { stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error(`DMG packaging failed: ${command[0]}`)
}

export async function customizeDmg(target: string, appName: string, macos: MacOSConfig = {}): Promise<void> {
  const artwork = await renderDmgArtwork()
  const work = await mkdtemp(join(dirname(target), ".dmg-"))
  const mount = join(work, "mount")
  let attached = false
  try {
    const writable = join(work, "writable.dmg")
    const image = join(work, basename(target))
    const source = join(dirname(target), appName)
    const measure = Bun.spawn(["du", "-Ask", source], { stdout: "pipe", stderr: "inherit" })
    const kilobytes = Number.parseInt(await new Response(measure.stdout).text(), 10)
    if (await measure.exited !== 0 || !Number.isSafeInteger(kilobytes)) throw new Error("Could not measure the App bundle")
    await run(["hdiutil", "convert", new URL("../src/assets/dmg/layout.dmg", import.meta.url).pathname, "-format", "UDRW", "-o", writable])
    const size = Math.ceil((Bun.file(writable).size + kilobytes * 1024) / 1024 / 1024) + 8
    await run(["hdiutil", "resize", "-size", `${size}m`, writable])
    await mkdir(mount)
    await run(["hdiutil", "attach", "-readwrite", "-noverify", "-noautoopen", "-nobrowse", "-mountpoint", mount, writable])
    attached = true
    await run(["ditto", "--noclone", source, join(mount, appName)])
    await copyFile(join(source, "Contents/Resources/AppIcon.icns"), join(mount, ".VolumeIcon.icns"))
    await run(["tiffutil", "-cathidpicheck", join(artwork, "background.png"), join(artwork, "background@2x.png"), "-out", join(work, "background.tiff")])
    // Finder's background alias refers to this file ID; keep it when replacing the pixels.
    const background = await open(join(mount, ".background.tiff"), "r+")
    try {
      await background.truncate(0)
      await background.writeFile(await Bun.file(join(work, "background.tiff")).bytes())
    } finally {
      await background.close()
    }
    await run(["codesign", "--verify", "--deep", "--strict", join(mount, appName)])
    await rm(join(mount, ".fseventsd"), { recursive: true, force: true })
    await run(["hdiutil", "detach", mount])
    attached = false
    await run(["hdiutil", "convert", writable, "-format", "ULMO", "-o", image])
    const identity = macos.signingIdentity
    if (identity && identity !== "-") await run(["codesign", "--force", "--timestamp", "--sign", identity, image])
    if (macos.notarize) {
      if (!identity || identity === "-") throw new Error("DMG notarization requires a Developer ID signing identity")
      const args = ["xcrun", "notarytool", "submit", image, "--keychain-profile", macos.notarize.keychainProfile, "--wait", "--output-format", "json"]
      if (macos.notarize.keychain) args.push("--keychain", macos.notarize.keychain)
      const notary = Bun.spawn(args, { stdout: "pipe", stderr: "inherit" })
      const result = await new Response(notary.stdout).text()
      if (await notary.exited !== 0 || (JSON.parse(result) as { status: string }).status !== "Accepted")
        throw new Error(`DMG notarization failed: ${result}`)
      await run(["xcrun", "stapler", "staple", image])
    }
    await rename(image, target)
    console.log(`NewsNext installer: ${target}`)
  } finally {
    if (attached) await run(["hdiutil", "detach", "-force", mount])
    await rm(work, { recursive: true, force: true })
  }
}

export async function refreshDmgChecksum(target: string, checksums: string): Promise<void> {
  const file = Bun.file(checksums)
  if (!await file.exists()) return
  const name = basename(target)
  const lines = (await file.text()).trim().split("\n").filter(line => line && line.slice(66) !== name)
  const hash = createHash("sha256")
  for await (const chunk of Bun.file(target).stream()) hash.update(chunk)
  lines.push(`${hash.digest("hex")}  ${name}`)
  await Bun.write(checksums, `${lines.sort((left, right) => left.slice(66).localeCompare(right.slice(66))).join("\n")}\n`)
}
