import type { MacOSSigning } from "./macos-signing"
import { $ } from "bun"
import { copyFile, mkdir, mkdtemp, open, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { renderDmgArtwork } from "./dmg-artwork.ts"

export async function customizeDmg(image: string, appName: string, { identity, notaryProfile }: MacOSSigning): Promise<void> {
  const artwork = await renderDmgArtwork()
  // Mounting on the workspace volume can require admin approval.
  const work = await mkdtemp(join(tmpdir(), "newsnext-dmg-"))
  const mount = join(work, "mount")
  let attached = false
  try {
    const writable = join(work, "writable.dmg")
    const artworkPath = join(work, "background.tiff")
    const source = join(dirname(image), appName)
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
  } finally {
    if (attached) await $`diskutil eject force ${mount}`
    await rm(work, { recursive: true, force: true })
  }
  await $`codesign --timestamp --sign ${identity} ${image}`
  if (!notaryProfile) return
  console.log(`Submitting ${basename(image)} to Apple for notarization and waiting for the result...`)
  const result = await $`xcrun notarytool submit ${image} --keychain-profile ${notaryProfile} --wait --output-format json`.text()
  if (JSON.parse(result).status !== "Accepted") throw new Error(`DMG notarization failed: ${result}`)
  await $`xcrun stapler staple ${image}`
  await $`xcrun stapler validate ${image}`
}
