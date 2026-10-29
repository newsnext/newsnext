import { mkdir } from "node:fs/promises"
import sharp from "sharp"

const root = new URL("../", import.meta.url)
const source = new URL("../../../packages/ui/src/assets/brand/icon.svg", import.meta.url)
const output = new URL(".generated/icon.iconset/", root)
await mkdir(output, { recursive: true })
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    await sharp(source.pathname, { density: 384 }).resize(size * scale, size * scale).png().toFile(new URL(`icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`, output).pathname)
  }
}
await sharp(source.pathname, { density: 384 }).resize(512, 512).png().toFile(new URL(".generated/icon.png", root).pathname)
const tray = new URL("tray.svg", root)
await sharp(tray.pathname, { density: 144 }).resize(36, 36).png().toFile(new URL(".generated/tray.png", root).pathname)
