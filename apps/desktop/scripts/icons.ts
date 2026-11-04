import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import sharp from "sharp"

const root = new URL("../", import.meta.url)
const source = new URL("../../../packages/ui/src/assets/brand/icon.svg", import.meta.url)
await mkdir(new URL(".generated/", root), { recursive: true })
await sharp(fileURLToPath(source), { density: 384 }).resize(1024, 1024).png().toFile(fileURLToPath(new URL(".generated/icon.png", root)))
const tray = new URL("src/assets/tray.svg", root)
await sharp(fileURLToPath(tray), { density: 144 }).resize(36, 36).png().toFile(fileURLToPath(new URL(".generated/tray.png", root)))
