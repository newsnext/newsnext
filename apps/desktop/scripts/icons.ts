import { mkdir } from "node:fs/promises"
import sharp from "sharp"

const root = new URL("../", import.meta.url)
const source = new URL("../../../packages/ui/src/assets/brand/icon.svg", import.meta.url)
await mkdir(new URL(".generated/", root), { recursive: true })
await sharp(source.pathname, { density: 384 }).resize(1024, 1024).png().toFile(new URL(".generated/icon.png", root).pathname)
await sharp(source.pathname, { density: 144 }).resize(32, 32).png().toFile(new URL(".generated/menu-icon.png", root).pathname)
const tray = new URL("tray.svg", root)
await sharp(tray.pathname, { density: 144 }).resize(36, 36).png().toFile(new URL(".generated/tray.png", root).pathname)
