import type { LiveCardLayoutItem } from "./live-card-reorder"
import { describe, expect, it } from "bun:test"
import { createLiveCardHitTest } from "./live-card-reorder"

const ITEMS: LiveCardLayoutItem[] = [
  { id: "a", top: 0, right: 400, bottom: 500, left: 0 },
  { id: "b", top: 0, right: 824, bottom: 500, left: 424 },
  { id: "c", top: 0, right: 1248, bottom: 500, left: 848 },
  { id: "d", top: 524, right: 400, bottom: 1024, left: 0 },
  { id: "e", top: 524, right: 824, bottom: 1024, left: 424 },
  { id: "f", top: 524, right: 1248, bottom: 1024, left: 848 },
]

describe("createLiveCardHitTest", () => {
  it("places a LiveCard before or after a slot in the same row", () => {
    const hit = createLiveCardHitTest(ITEMS, "a")
    expect(hit({ x: 500, y: 250 })).toBe(0)
    expect(hit({ x: 750, y: 250 })).toBe(1)
    expect(hit({ x: 1248, y: 250 })).toBe(2)
  })

  it("selects the nearest visual row before resolving its horizontal slot", () => {
    const hit = createLiveCardHitTest(ITEMS, "a")
    expect(hit({ x: 100, y: 600 })).toBe(2)
    expect(hit({ x: 300, y: 950 })).toBe(3)
    expect(hit({ x: 1248, y: 950 })).toBe(5)
    expect(hit({ x: 100, y: 512 })).toBe(0)
  })

  it("preserves the source slot when it is alone in the target row", () => {
    const hit = createLiveCardHitTest([
      ...ITEMS.slice(0, 3),
      { id: "d", top: 524, right: 824, bottom: 1024, left: 424 },
    ], "d")
    expect(hit({ x: 600, y: 800 })).toBe(3)
  })
})
