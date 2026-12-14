import type { TitleIslandFeature } from "./feature"
import { describe, expect, it } from "bun:test"
import { resolveTitleIslandFeature } from "./feature"

function createFeature(id: string, priority: number): TitleIslandFeature {
  return {
    content: id,
    height: 80,
    priority,
    width: 200,
  }
}

describe("resolveTitleIslandFeature", () => {
  it("selects the highest-priority available feature", () => {
    expect(resolveTitleIslandFeature([
      null,
      createFeature("interaction", 300),
      createFeature("notification", 200),
    ])?.content).toBe("interaction")
  })

  it("keeps declaration order when priorities match", () => {
    expect(resolveTitleIslandFeature([
      createFeature("first", 100),
      createFeature("second", 100),
    ])?.content).toBe("first")
  })
})
