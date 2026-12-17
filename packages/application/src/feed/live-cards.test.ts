import { describe, expect, it } from "bun:test"
import { resolveFeedLoadMetadata, resolveLiveCardMetadata } from "./live-cards"

describe("liveCard metadata", () => {
  it("resolves each automatic field before applying independent presentation overrides", () => {
    const input = {
      defaults: resolveFeedLoadMetadata({
        metadata: { id: "collection:alice", title: [{ name: "Alice" }], icon: "/alice", description: "Default", url: "/default", type: "ranking" },
        defaultedFields: ["description", "url", "type"],
      }, { title: ["Radar"], description: "Radar description" }),
      overrides: { title: ["Mine"], badge: "", desc: "My description", type: "list" as const },
    }
    const resolved = resolveLiveCardMetadata(input)
    expect(resolved.feedMetadata).toEqual({ id: "collection:alice", title: [{ name: "Alice" }], icon: "/alice", url: "/default", type: "ranking", description: "Radar description" })
    expect(resolved.metadata).toEqual({ title: ["Mine"], badge: "", desc: "My description", home: "/default", type: "list" })
    expect(input.defaults).toEqual(resolved.feedMetadata)
    expect(resolveLiveCardMetadata({ ...input, overrides: {} }).metadata).toEqual({ title: [{ name: "Alice" }], badge: "/alice", desc: "Radar description", home: "/default", type: "ranking" })
  })
})
