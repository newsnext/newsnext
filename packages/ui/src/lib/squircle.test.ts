import { afterEach, describe, expect, it, vi } from "bun:test"
import { resolveSquircleStyle } from "./squircle"

afterEach(() => vi.unstubAllGlobals())

describe("resolveSquircleStyle", () => {
  it.each(["corner-shape", "shape", "round"] as const)("leaves zero-radius surfaces unclipped with %s rendering", (rendering) => {
    expect(resolveSquircleStyle(0, rendering)).toEqual({ "border-radius": "0px" })
  })
  it("uses doubled radii with native continuous corners", () => {
    vi.stubGlobal("CSS", { supports: () => true })
    expect(resolveSquircleStyle(24)).toEqual({
      "border-radius": "48px",
      "corner-shape": "squircle",
    })
  })
  it("uses a generated shape when clip-path shape syntax is supported", () => {
    vi.stubGlobal("CSS", { supports: (property: string) => property === "clip-path" })
    expect(resolveSquircleStyle(24)).toMatchObject({
      "border-radius": "24px",
      "clip-path": expect.stringMatching(/^shape\(/),
    })
  })
  it("falls back to a standard rounded corner", () => {
    vi.stubGlobal("CSS", { supports: () => false })
    expect(resolveSquircleStyle(24)).toEqual({ "border-radius": "24px" })
  })
})
