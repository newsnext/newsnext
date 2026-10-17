import { expect, it } from "vitest"
import { restoreFrame, restoreZoom } from "./window-state.ts"

const primary = { x: 0, y: 24, width: 1440, height: 876 }
const secondary = { x: -1920, y: 0, width: 1920, height: 1080 }
it("restores a window on a connected display with negative coordinates", () => {
  const frame = { x: -1700, y: 100, width: 1000, height: 700 }
  expect(restoreFrame(frame, [primary, secondary])).toEqual(frame)
})
it("moves a disconnected display's window onto the primary work area", () => {
  expect(restoreFrame({ x: -1700, y: 100, width: 1000, height: 700 }, [primary])).toEqual({ x: 220, y: 112, width: 1000, height: 700 })
})
it("clamps restored windows away from the Dock and screen edges", () => {
  expect(restoreFrame({ x: 1400, y: 850, width: 1800, height: 1200 }, [primary])).toEqual(primary)
})
it("ignores invalid saved geometry and zoom without losing a usable window", () => {
  expect(restoreFrame({ x: null, y: 10, width: -1, height: 20 }, [primary])).toEqual({ x: 80, y: 52, width: 1280, height: 820 })
  expect(restoreFrame(null, [])).toEqual({ width: 1280, height: 820 })
  for (const value of [null, "1.25", NaN, Infinity, 0, 10])
    expect(restoreZoom(value)).toBe(1)
  expect(restoreZoom(1.25)).toBe(1.25)
})
