import { describe, expect, it } from "bun:test"
import { resolveSquircleRendering, resolveSquircleStyle } from "./squircle"

describe("resolveSquircleRendering", () => {
  it("uses shape geometry by default", () => {
    expect(resolveSquircleRendering("shape")).toBe("shape")
  })
  it("skips shape geometry when border-radius fallback is enabled", () => {
    expect(resolveSquircleRendering("shape", "border-radius")).toBe("round")
  })
  it("preserves native continuous corners regardless of fallback", () => {
    expect(resolveSquircleRendering("corner-shape", "border-radius")).toBe("corner-shape")
  })
})
describe("resolveSquircleStyle", () => {
  it.each(["corner-shape", "shape", "round"] as const)("leaves zero-radius surfaces unclipped with %s rendering", (rendering) => {
    expect(resolveSquircleStyle(0, rendering)).toEqual({ "border-radius": "0px" })
  })
  it("uses doubled radii with native continuous corners", () => {
    expect(resolveSquircleStyle(24, "corner-shape")).toEqual({
      "border-radius": "48px",
      "corner-shape": "squircle",
    })
  })
  it("uses a generated shape when clip-path shape syntax is supported", () => {
    expect(resolveSquircleStyle(24, "shape")).toMatchObject({
      "border-radius": "24px",
      "clip-path": expect.stringMatching(/^shape\(/),
    })
  })
  it("falls back to a standard rounded corner", () => {
    expect(resolveSquircleStyle(24, "round")).toEqual({ "border-radius": "24px" })
  })
})
