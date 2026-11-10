import { describe, expect, it } from "vitest"
import { webPaletteToken } from "./palette"

describe("widgetkit Web palette resources", () => {
  it("supports percentage lightness and achromatic tokens with no hue", () => {
    const color = webPaletteToken("--color-neutral-700: oklch(37.1% 0 none);", "neutral-700")
    expect(color.red).toBeCloseTo(64 / 255, 2)
    expect(color.green).toBeCloseTo(color.red, 6)
    expect(color.blue).toBeCloseTo(color.red, 6)
  })

  it("preserves black and white endpoints", () => {
    expect(webPaletteToken("--color-neutral-0: oklch(0 0 none);", "neutral-0")).toEqual({ red: 0, green: 0, blue: 0 })
    const white = webPaletteToken("--color-neutral-0: oklch(100% 0 none);", "neutral-0")
    for (const component of Object.values(white)) expect(component).toBeCloseTo(1, 6)
  })

  it("clips wide-gamut colors to finite sRGB channels", () => {
    const blue = webPaletteToken("--color-blue-500: oklch(62.3% 0.214 259.815);", "blue-500")
    expect(blue.blue).toBeGreaterThan(blue.red)
    for (const component of Object.values(blue)) {
      expect(Number.isFinite(component)).toBe(true)
      expect(component).toBeGreaterThanOrEqual(0)
      expect(component).toBeLessThanOrEqual(1)
    }
  })

  it("rejects changed or missing tokens instead of emitting null JSON channels", () => {
    expect(() => webPaletteToken("", "blue-400")).toThrow("Missing")
    expect(() => webPaletteToken("--color-blue-400: oklch(broken);", "blue-400")).toThrow("Invalid")
    expect(() => webPaletteToken("", "blue-.*")).toThrow("Invalid")
  })
})
