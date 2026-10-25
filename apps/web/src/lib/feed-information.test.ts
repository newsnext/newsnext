import { describe, expect, it } from "vitest"
import { infoParts, informationText } from "./feed-information"

describe("source info projection", () => {
  it("retains raw values while projecting formatted, hidden and image information", () => {
    const info = {
      author: { id: "test:user:alice", name: "Alice", icon: "/avatar", url: "/alice" },
      price: { value: 0, text: "$0.00" },
      available: { value: false },
      internal: { value: 42, hidden: true },
    }
    const parts = infoParts(info)
    expect(informationText(parts)).toBe("Alice · $0.00 · false")
    expect(parts[0]).toEqual({ entity: info.author, text: "Alice" })
    expect(info.internal.value).toBe(42)
  })
})
