import { Buffer } from "node:buffer"
import { mkdir } from "node:fs/promises"
import { join, resolve } from "node:path"
import process from "node:process"
import sharp from "sharp"

const dmgLayout = {
  width: 600,
  height: 400,
  iconSize: 96,
  textSize: 13,
  app: { x: 172, y: 220 },
  applications: { x: 428, y: 220 },
} as const

const root = resolve(import.meta.dirname, "..")

export async function renderDmgArtwork(): Promise<string> {
  const directory = join(root, ".generated/dmg")
  const { default: palette } = await import(Bun.resolveSync("tailwindcss/colors", new URL("../../../packages/ui/", import.meta.url).pathname)) as {
    default: Record<"red" | "neutral", Record<number, string>>
  }
  const accent = Bun.color(palette.red[400], "hex")
  const heading = Bun.color(palette.neutral[900], "hex")
  const muted = Bun.color(palette.neutral[600], "hex")
  const foreground = Bun.color(palette.neutral[700], "hex")
  if (!accent || !heading || !muted || !foreground) throw new Error("The shared NewsNext palette is missing")
  // Match apps/landing/src/styles.css: precompose its red-400 wash in sRGB.
  const wash = (opacity: number) => `#${[1, 3, 5].map(channelOffset => Math.round(Number.parseInt(accent.slice(channelOffset, channelOffset + 2), 16) * opacity + 247 * (1 - opacity)).toString(16).padStart(2, "0")).join("")}`
  await mkdir(directory, { recursive: true })
  const { width, height, iconSize, app, applications } = dmgLayout
  const outcomes = [
    { x: 100, label: "Live updates", shape: `<circle cx="18" cy="10" r="2" fill="${accent}" stroke="none"/><path d="M13 6A6 6 0 0 0 13 14M23 6A6 6 0 0 1 23 14M9 3A10 10 0 0 0 9 17M27 3A10 10 0 0 1 27 17"/>` },
    { x: 242, label: "Track changes", shape: "<path d=\"M1 13H9L14 5L21 16L27 9H35\"/>" },
    { x: 390, label: "Spot trends", shape: "<path d=\"M1 17L11 13L19 15L34 3M26 3H34V11\"/>" },
  ].map(({ x, label, shape }) => `<g transform="translate(${x} 108)"><svg width="26" height="15" viewBox="0 0 36 20" fill="none" stroke="${accent}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${shape}</svg><text x="32" y="12">${label}</text></g>`).join("")
  const backplates = [app, applications].map(({ x, y }) => `<rect x="${x - 64}" y="${y + iconSize / 2 + 4}" width="128" height="27" rx="13.5"/>`).join("")
  const background = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <radialGradient id="wash" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${width / 2} ${height * 1.15 * -0.25}) scale(${width * 1.2} ${height * 1.15 * 0.95})">
      <stop stop-color="${wash(0.144)}"/>
      <stop offset=".38" stop-color="${wash(0.084)}"/>
      <stop offset=".64" stop-color="${wash(0.03)}"/>
      <stop offset=".88" stop-color="#f7f7f7"/>
    </radialGradient>
    <radialGradient id="grid-fade" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${width / 2} ${height}) scale(${width * 0.7} ${height * 0.6})">
      <stop offset=".6" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="24" height="32" patternUnits="userSpaceOnUse">
      <path d="M24 0H0V32" fill="none" stroke="${foreground}" stroke-opacity=".01" stroke-width="1"/>
    </pattern>
    <mask id="grid-mask"><rect width="${width}" height="${height}" fill="url(#grid-fade)"/></mask>
  </defs>
  <rect width="${width}" height="${height}" fill="#f7f7f7"/>
  <rect width="${width}" height="${height}" fill="url(#wash)"/>
  <rect width="${width}" height="${height}" fill="url(#grid)" mask="url(#grid-mask)"/>
  <g font-family="Helvetica Neue, Helvetica, Arial, sans-serif">
    <text x="300" y="80" font-size="24" font-weight="500" letter-spacing="-.5" text-anchor="middle" fill="${heading}">Your personal dashboard</text>
    <g fill="${muted}" font-size="11.5">${outcomes}</g>
    <path d="M281 220H319M310 211L319 220L310 229" fill="none" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <g fill="${foreground}" fill-opacity=".055">${backplates}</g>
  </g>
</svg>`
  for (const scale of [1, 2]) {
    await sharp(Buffer.from(background), { density: 72 * scale })
      .png()
      .toFile(join(directory, scale === 1 ? "background.png" : "background@2x.png"))
  }
  return directory
}

async function renderPreview(directory: string): Promise<void> {
  if (process.platform !== "darwin") throw new Error("The DMG preview uses the macOS Applications folder icon")
  const folder = join(directory, "applications.png")
  const converted = Bun.spawn(["sips", "-s", "format", "png", "/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/ApplicationsFolderIcon.icns", "--out", folder], { stdout: "ignore", stderr: "inherit" })
  if (await converted.exited !== 0) throw new Error("Could not render the macOS Applications icon")
  const { width, height, iconSize, textSize, app, applications } = dmgLayout
  const size = iconSize * 2
  const brand = await sharp(new URL("../../../packages/ui/src/assets/brand/icon.svg", import.meta.url).pathname, { density: 144 }).resize(size, size).png().toBuffer()
  const folderIcon = await sharp(folder).resize(size, size).png().toBuffer()
  const labelY = app.y + iconSize / 2 + 22
  const labels = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width * 2}" height="${height * 2}" viewBox="0 0 ${width} ${height}"><g fill="#303030" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${textSize}" text-anchor="middle"><text x="${app.x}" y="${labelY}">NewsNext</text><text x="${applications.x}" y="${labelY}">Applications</text></g></svg>`)
  const target = join(root, "build/dmg-preview.png")
  await mkdir(join(root, "build"), { recursive: true })
  await sharp(join(directory, "background@2x.png")).composite([
    { input: brand, left: app.x * 2 - size / 2, top: app.y * 2 - size / 2 },
    { input: folderIcon, left: applications.x * 2 - size / 2, top: applications.y * 2 - size / 2 },
    { input: labels },
  ]).png().toFile(target)
  console.log(`DMG preview: ${target}`)
}

if (import.meta.main) await renderPreview(await renderDmgArtwork())
