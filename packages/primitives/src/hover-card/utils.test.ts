import type { Placement } from "../popper/utils"
import type { Point } from "../utils"
import { describe, expect, it } from "bun:test"
import { isPointInPolygon } from "../utils"
import { getHoverCardSafeArea } from "./utils"

function element(left: number, top: number, width: number, height: number): Element {
  return { getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height, width, height }) } as Element
}

describe("hover card safe area", () => {
  it.each<{ placement: Placement, floating: Element, gap: Point, neighbor: Point }>([
    { placement: "left", floating: element(0, 300, 296, 300), gap: [298, 320], neighbor: [320, 360] },
    { placement: "right", floating: element(404, 300, 296, 300), gap: [402, 320], neighbor: [380, 360] },
    { placement: "top", floating: element(300, 0, 300, 296), gap: [320, 298], neighbor: [420, 310] },
    { placement: "bottom", floating: element(300, 344, 300, 300), gap: [320, 342], neighbor: [420, 330] },
  ])("preserves the gap without covering neighboring items ($placement)", ({ placement, floating, gap, neighbor }) => {
    const polygon = getHoverCardSafeArea(placement, element(300, 300, 100, 40), floating)
    expect(isPointInPolygon(gap, polygon)).toBe(true)
    expect(isPointInPolygon(neighbor, polygon)).toBe(false)
  })
})
