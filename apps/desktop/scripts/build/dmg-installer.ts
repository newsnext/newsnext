import type { MacOSConfig } from "mygo-cli"
import { $ } from "bun"
import { createHash } from "node:crypto"
import { copyFile, mkdir, mkdtemp, open, rename, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { renderDmgArtwork } from "./dmg-artwork.ts"

export async function customizeDmg(target: string, appName: string, macos: MacOSConfig = {}): Promise<void> {
  const artwork = await renderDmgArtwork()
  const work = await mkdtemp(join(dirname(target), ".dmg-"))
  const mount = join(work, "mount")
  let attached = false
  try {
    const writable = join(work, "writable.dmg")
    const image = join(work, basename(target))
    const source = join(dirname(target), appName)
    const kilobytes = Number.parseInt(await $`du -Ask ${source}`.text(), 10)
    if (!Number.isSafeInteger(kilobytes)) throw new Error("Could not measure the App bundle")
    await $`hdiutil convert ${join(import.meta.dirname, "../../src/assets/dmg/layout.dmg")} -format UDRW -o ${writable}`
    const size = Math.ceil((Bun.file(writable).size + kilobytes * 1024) / 1024 / 1024) + 8
    await $`hdiutil resize -size ${size}m ${writable}`
    await mkdir(mount)
    await $`hdiutil attach -readwrite -noverify -noautoopen -nobrowse -mountpoint ${mount} ${writable}`
    attached = true
    await $`ditto --noclone ${source} ${join(mount, appName)}`
    await copyFile(join(source, "Contents/Resources/AppIcon.icns"), join(mount, ".VolumeIcon.icns"))
    await $`tiffutil -cathidpicheck ${join(artwork, "background.png")} ${join(artwork, "background@2x.png")} -out ${join(work, "background.tiff")}`
    // Finder's background alias refers to this file ID; keep it when replacing the pixels.
    const background = await open(join(mount, ".background.tiff"), "r+")
    try {
      await background.truncate(0)
      await background.writeFile(await Bun.file(join(work, "background.tiff")).bytes())
    } finally {
      await background.close()
    }
    await $`codesign --verify --deep --strict ${join(mount, appName)}`
    await rm(join(mount, ".fseventsd"), { recursive: true, force: true })
    await $`hdiutil detach ${mount}`
    attached = false
    await $`hdiutil convert ${writable} -format ULMO -o ${image}`
    const identity = macos.signingIdentity
    if (identity && identity !== "-") await $`codesign --force --timestamp --sign ${identity} ${image}`
    if (macos.notarize) {
      if (!identity || identity === "-") throw new Error("DMG notarization requires a Developer ID signing identity")
      const keychain = macos.notarize.keychain ? ["--keychain", macos.notarize.keychain] : []
      const result = await $`xcrun notarytool submit ${image} --keychain-profile ${macos.notarize.keychainProfile} --wait --output-format json ${keychain}`.text()
      if ((JSON.parse(result) as { status: string }).status !== "Accepted")
        throw new Error(`DMG notarization failed: ${result}`)
      await $`xcrun stapler staple ${image}`
    }
    await rename(image, target)
    console.log(`NewsNext installer: ${target}`)
  } finally {
    if (attached) await $`hdiutil detach -force ${mount}`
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
