import { describe, expect, it } from "vitest"
import { assignFeedDefaults } from "./resolver"

describe("vM-local Feed defaults", () => {
  it("preserves callback references, explicit replacements and input identity", () => {
    const load = "./loaders.js#load"
    const title: string[] = []
    const defaults = { loader: { type: "custom", load }, metadata: { title: ["Default"], icon: "/icon" } } as const
    const result = assignFeedDefaults({ metadata: { title, icon: undefined } }, defaults)
    expect(result.loader?.type === "custom" && result.loader.load).toBe(load)
    expect(result.metadata?.title).toBe(title)
    expect(result.metadata?.icon).toBe("/icon")
    expect(defaults.metadata.title).toEqual(["Default"])
    const rss = { type: "rss", url: "https://example.test/feed" } as const
    expect(assignFeedDefaults({ loader: rss }, defaults).loader).toBe(rss)
  })
})
