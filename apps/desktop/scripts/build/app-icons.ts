import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { generatedDirectory } from "./build-context.ts"

const root = new URL("../../", import.meta.url)
const source = new URL("../../../../packages/ui/src/assets/brand/icon.svg", import.meta.url)
const output = process.argv[2] ?? fileURLToPath(new URL(`${generatedDirectory}/`, root))
await mkdir(output, { recursive: true })
await sharp(fileURLToPath(source), { density: 384 }).resize(1024, 1024).png().toFile(join(output, "icon.png"))
const tray = new URL("src/assets/tray.svg", root)
await sharp(fileURLToPath(tray), { density: 144 }).resize(36, 36).png().toFile(join(output, "tray.png"))
