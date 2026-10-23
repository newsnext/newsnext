import type { ResolvedRadarSuggestion } from "@newsnext/application/radar/matcher"
import { describe, expect, it } from "vitest"
import { applyFeedDescriptor, applyFeedMetadata } from "@/lib/feed/live-cards"
import { createRadarLiveCard, createRadarLiveCardInput } from "./radar-live-card"

describe("createRadarLiveCard", () => {
  it("preserves Radar metadata when a Feed snapshot arrives", () => {
    const suggestion: ResolvedRadarSuggestion = {
      id: "test-radar:test:feed:{metadata:{title:Radar title}}",
      ruleId: "test-radar",
      feedId: "test:feed",
      patch: {
        metadata: { name: "Radar title" },
      },
      feed: {
        id: "test:feed",
        version: 1,
        source: {
          title: "Test",
          color: "blue",
        },
        metadata: {
          name: "Static title",
          url: "https://example.com/",
        },
        capabilities: {
          network: [],
          cookies: [],
        },
      },
    }
    const liveCard = createRadarLiveCard(suggestion)

    expect(applyFeedDescriptor(liveCard, suggestion.feed)).toMatchObject({
      metadata: { title: "Radar title" },
      initialMetadata: { name: "Radar title" },
      metadataValue: {},
    })
    expect(applyFeedMetadata(liveCard, { name: "Loader title" }).metadata.title).toBe("Loader title")

    const draft = { metadata: { title: "User title" } }
    expect(createRadarLiveCardInput(suggestion, draft)).toEqual({
      feedId: suggestion.feedId,
      initialMetadata: suggestion.patch.metadata,
      patch: { params: undefined, ...draft },
    })
    expect(applyFeedMetadata(createRadarLiveCard(suggestion, draft), { name: "Loader title" }).metadata.title).toBe("User title")
    expect(createRadarLiveCardInput(suggestion, { params: { username: "other" } }).initialMetadata).toBeUndefined()
  })
})
