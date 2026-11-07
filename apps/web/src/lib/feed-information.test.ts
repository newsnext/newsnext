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
  it("omits null entries and unavailable entities from decoded information", () => {
    const info = JSON.parse(JSON.stringify({
      missing: null,
      author: { name: null, icon: "/missing" },
      unnamed: { icon: "/unnamed" },
      artists: [null, { name: null }, { name: "" }, { name: "  " }, { name: "Alice" }],
      price: { value: 0, text: null },
      available: false,
      hidden: { value: 42, hidden: true },
      blank: { value: 5, text: "" },
      empty: { value: null },
    }))
    const before = JSON.stringify(info)
    const parts = infoParts(info)
    expect(informationText(parts)).toBe("Alice · 0 · false")
    expect(parts.every(part => typeof part.text === "string")).toBe(true)
    expect(JSON.stringify(info)).toBe(before)
  })
})
