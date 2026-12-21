import type { MacOSConfig } from "mygo-cli"
import { $ } from "bun"
import { copyFile, mkdir, mkdtemp, mkdtempDisposable, open, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { renderDmgArtwork } from "./dmg-artwork.ts"

export async function customizeDmg(target: string, appName: string, macos: MacOSConfig = {}): Promise<void> {
  const artwork = await renderDmgArtwork()
  // Keep the final rename on the target volume. Mounting there can require admin approval.
  await using staging = await mkdtempDisposable(join(dirname(target), ".dmg-"))
  const work = await mkdtemp(join(tmpdir(), "newsnext-dmg-"))
  const mount = join(work, "mount")
  let attached = false
  try {
    const writable = join(work, "writable.dmg")
    const image = join(staging.path, basename(target))
    const artworkPath = join(staging.path, "background.tiff")
    const source = join(dirname(target), appName)
    const kilobytes = Number.parseInt(await $`du -Ask ${source}`.text(), 10)
    if (!Number.isSafeInteger(kilobytes)) throw new TypeError("Could not measure the App bundle")
    const template = join(import.meta.dirname, "../../internal/app/assets/dmg/layout.dmg")
    await $`diskutil image create from --format RAW ${template} ${writable}`
    const mib = 1024 * 1024
    const size = Math.ceil((Bun.file(writable).size + kilobytes * 1024) / mib) + 8
    await mkdir(mount)
    await $`diskutil image resize --size ${size * mib} ${writable}`
    await $`diskutil image attach --mountOptions nobrowse --mountPoint ${mount} ${writable}`
    attached = true
    await $`ditto --noclone ${source} ${join(mount, appName)}`
    await copyFile(join(source, "Contents/Resources/AppIcon.icns"), join(mount, ".VolumeIcon.icns"))
    await $`tiffutil -cathidpicheck ${join(artwork, "background.png")} ${join(artwork, "background@2x.png")} -out ${artworkPath}`
    // Finder's background alias refers to this file ID; keep it when replacing the pixels.
    const background = await open(join(mount, ".background.tiff"), "r+")
    try {
      await background.truncate(0)
      await background.writeFile(await Bun.file(artworkPath).bytes())
    } finally {
      await background.close()
    }
    await $`codesign --verify --deep --strict ${join(mount, appName)}`
    await rm(join(mount, ".fseventsd"), { recursive: true, force: true })
    await $`diskutil eject ${mount}`
    attached = false
    await $`diskutil image create from --format ULMO ${writable} ${image}`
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
    if (attached) await $`diskutil eject force ${mount}`
    await rm(work, { recursive: true, force: true })
  }
}
