import { Buffer } from "node:buffer"
import { mkdir } from "node:fs/promises"
import sharp from "sharp"

const root = new URL("../", import.meta.url)
const source = new URL("../../extension/public/icon/icon.svg", import.meta.url)
const output = new URL(".generated/icon.iconset/", root)
await mkdir(output, { recursive: true })
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    await sharp(source.pathname, { density: 384 }).resize(size * scale, size * scale).png().toFile(new URL(`icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`, output).pathname)
  }
}
await sharp(source.pathname, { density: 384 }).resize(512, 512).png().toFile(new URL(".generated/icon.png", root).pathname)
const tray = Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"36\" height=\"36\" viewBox=\"0 0 36 36\"><path fill=\"black\" d=\"M6 7h5l14 17V7h5v22h-5L11 12v17H6z\"/></svg>")
await sharp(tray).png().toFile(new URL(".generated/tray.png", root).pathname)
