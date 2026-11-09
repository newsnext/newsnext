import { Buffer } from "node:buffer"
import { mkdir } from "node:fs/promises"
import { parseArgs } from "node:util"
import sharp from "sharp"
import { COLORS } from "../packages/shared/src/theme.ts"

const { values: { check } } = parseArgs({ options: { check: { type: "boolean", default: false } } })
const source = new URL("../packages/ui/src/assets/brand/icon.svg", import.meta.url)
const svg = await Bun.file(source).bytes()
const assets = new Map<string, Uint8Array>([["icon.svg", svg]])
for (const size of [16, 32, 48, 96, 128]) {
  assets.set(`${size}.png`, await sharp(svg, { density: 384 }).resize(size, size).png().toBuffer())
}
const stale: string[] = []
async function writeAssets(path: string, files: Map<string, Uint8Array>): Promise<void> {
  const directory = new URL(`../${path}/`, import.meta.url)
  if (!check) await mkdir(directory, { recursive: true })
  for (const [name, bytes] of files) {
    const target = new URL(name, directory)
    const file = Bun.file(target)
    if (await file.exists() && Buffer.from(await file.bytes()).equals(bytes)) continue
    if (check) {
      stale.push(`${path}/${name}`)
    } else {
      await Bun.write(target, bytes)
    }
  }
}
await writeAssets("apps/extension/public/icon", assets)
const web = new Map<string, Uint8Array>()
const toolbar = new Map<string, Uint8Array>()

// Resolve the UI package's own Tailwind dependency for the shared theme palette.
const { default: palette } = await import(Bun.resolveSync("tailwindcss/colors", new URL("../packages/ui/", import.meta.url).pathname)) as {
  default: Record<typeof COLORS[number], { 500: string }>
}
const iconColors = COLORS.map((id) => {
  const hex = Bun.color(palette[id][500], "hex")
  if (!hex) throw new Error(`Invalid app icon color: ${id}`)
  return { id, hex }
})
const iconPalette = Object.fromEntries(iconColors.map(({ id, hex }) => [id, hex]))
await writeAssets("apps/extension/src/browser", new Map([
  ["icon-colors.json", Buffer.from(`${JSON.stringify(iconPalette, null, 2)}\n`)],
]))
const native = new Map<string, Uint8Array>([["colors.json", Buffer.from(`${JSON.stringify(iconColors, null, 2)}\n`)]])
const sourceSVG = new TextDecoder().decode(svg)
if (!/<svg\b[^>]+\bcolor="[^"]*"/.test(sourceSVG)) throw new Error("Brand SVG is missing its root color")
for (const { id, hex } of iconColors) {
  const variant = Buffer.from(sourceSVG.replace(/(<svg\b[^>]+\bcolor=")[^"]*(")/, `$1${hex}$2`))
  web.set(`${id}.svg`, variant)
  if (id === "red") web.set("red.png", await sharp(variant, { density: 384 }).resize(96, 96).png().toBuffer())
  toolbar.set(`${id}.png`, await sharp(variant, { density: 384 }).resize(32, 32).png().toBuffer())
  native.set(`${id}.png`, await sharp(variant, { density: 384 }).resize(512, 512).png().toBuffer())
}
await writeAssets("apps/desktop/src/assets/icons", native)
await writeAssets("apps/web/public/icon", web)
await writeAssets("apps/extension/public/icon/colors", toolbar)
if (stale.length) throw new Error(`Brand assets are stale: ${stale.join(", ")}. Run bun run assets:generate and commit the results.`)
console.log(check ? "Brand assets are up to date." : "Brand assets generated.")
