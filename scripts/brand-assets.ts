import { Buffer } from "node:buffer"
import { mkdir } from "node:fs/promises"
import { parseArgs } from "node:util"
import sharp from "sharp"

const { values: { check } } = parseArgs({ options: { check: { type: "boolean", default: false } } })
const source = new URL("../packages/ui/src/assets/brand/icon.svg", import.meta.url)
const svg = await Bun.file(source).bytes()
const assets = new Map<string, Uint8Array>([["icon.svg", svg]])
for (const size of [16, 32, 48, 96, 128]) {
  assets.set(`${size}.png`, await sharp(svg, { density: 384 }).resize(size, size).png().toBuffer())
}
const stale: string[] = []
for (const app of ["web", "extension"]) {
  const directory = new URL(`../apps/${app}/public/icon/`, import.meta.url)
  if (!check) await mkdir(directory, { recursive: true })
  for (const [name, bytes] of assets) {
    const target = new URL(name, directory)
    if (check) {
      const file = Bun.file(target)
      if (!await file.exists() || !Buffer.from(await file.bytes()).equals(bytes))
        stale.push(`apps/${app}/public/icon/${name}`)
    } else {
      await Bun.write(target, bytes)
    }
  }
}
if (stale.length) throw new Error(`Brand assets are stale: ${stale.join(", ")}. Run bun run assets:generate and commit the results.`)
console.log(check ? "Brand assets are up to date." : "Brand assets generated.")
