import type { ResolvedRadarSuggestion } from "./matcher"
import { describe, expect, it } from "vitest"
import { applySourceDescriptor, applySourceLoaderMetadata } from "@/lib/source/live-cards"
import { createRadarLiveCard, createRadarLiveCardInput } from "./radar-live-card"

describe("createRadarLiveCard", () => {
  it("preserves Radar metadata when a Source snapshot arrives", () => {
    const suggestion: ResolvedRadarSuggestion = {
      id: "test-radar:test:feed:{metadata:{title:Radar title}}",
      ruleId: "test-radar",
      sourceId: "test:feed",
      patch: {
        metadata: { title: "Radar title" },
      },
      source: {
        id: "test:feed",
        version: 1,
        provider: {
          title: "Test",
          color: "blue",
        },
        metadata: {
          title: "Static title",
          home: "https://example.com/",
        },
        capabilities: {
          network: [],
          cookies: [],
        },
      },
    }
    const liveCard = createRadarLiveCard(suggestion)

    expect(applySourceDescriptor(liveCard, suggestion.source)).toMatchObject({
      metadata: { title: "Radar title" },
      initialMetadata: { title: "Radar title" },
      metadataValue: {},
    })
    expect(applySourceLoaderMetadata(liveCard, { title: "Loader title" }).metadata.title).toBe("Loader title")

    const draft = { metadata: { title: "User title" } }
    expect(createRadarLiveCardInput(suggestion, draft)).toEqual({
      sourceId: suggestion.sourceId,
      initialMetadata: suggestion.patch.metadata,
      patch: { params: undefined, ...draft },
    })
    expect(applySourceLoaderMetadata(createRadarLiveCard(suggestion, draft), { title: "Loader title" }).metadata.title).toBe("User title")
    expect(createRadarLiveCardInput(suggestion, { params: { username: "other" } }).initialMetadata).toBeUndefined()
  })
})
