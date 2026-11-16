import { join } from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { buildDirectory } from "@newsnext/build-tools/directory"
import sharp from "sharp"
import { artifactDirectory } from "./artifacts.ts"

const root = new URL("../../", import.meta.url)
const source = new URL("../../../../packages/ui/src/assets/brand/icon.svg", import.meta.url)
await buildDirectory(process.argv[2] ?? join(artifactDirectory, "assets"), async (output) => {
  await sharp(fileURLToPath(source), { density: 384 }).resize(1024, 1024).png().toFile(join(output, "icon.png"))
  const tray = new URL("internal/app/assets/tray.svg", root)
  await sharp(fileURLToPath(tray), { density: 144 }).resize(36, 36).png().toFile(join(output, "tray.png"))
})
