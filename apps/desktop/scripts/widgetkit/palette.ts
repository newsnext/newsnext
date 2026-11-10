export interface RGB { red: number, green: number, blue: number }

/** Resolve this checkout's Tailwind OKLCH tokens into bounded sRGB resources. */
export function webPaletteToken(css: string, name: string): RGB {
  if (!/^[a-z]+-\d+$/.test(name)) throw new Error(`Invalid Web palette token name: ${name}`)
  const match = css.match(new RegExp(`--color-${name}: oklch\\(([^)]+)\\)`))
  if (!match) throw new Error(`Missing Web palette token: ${name}`)
  const components = match[1]!.trim().split(/\s+/)
  const lightness = Number.parseFloat(components[0]!) / (components[0]!.endsWith("%") ? 100 : 1)
  const chroma = Number(components[1])
  const angle = components[2] === "none" ? 0 : Number(components[2])
  if (components.length !== 3 || ![lightness, chroma, angle].every(Number.isFinite)) throw new Error(`Invalid Web palette token: ${name}`)
  const a = chroma * Math.cos(angle * Math.PI / 180)
  const b = chroma * Math.sin(angle * Math.PI / 180)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const gamma = (value: number) => Math.min(1, Math.max(0, value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055))
  return { red: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), green: gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), blue: gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s) }
}
