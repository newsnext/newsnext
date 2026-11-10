import type { ResolvedRadarSuggestion } from "@newsnext/application/radar/matcher"
import type { FeedDescriptor } from "@newsnext/sdk/models"
import { createRadarMatcher } from "@newsnext/application/radar/matcher"
import { feedText } from "@newsnext/sdk/models"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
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
        metadata: { title: [{ name: "Radar title" }] },
      },
      feed: {
        id: "test:feed",
        version: 1,
        source: {
          title: "Test",
          color: "blue",
        },
        metadata: {
          title: [{ name: "Static title", url: "https://example.com/" }],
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
      metadata: { title: [{ name: "Radar title" }] },
      initialMetadata: { title: [{ name: "Radar title" }] },
      metadataValue: {},
    })
    expect(feedText(applyFeedMetadata(liveCard, { title: [{ name: "Loader title" }] }).metadata.title)).toBe("Loader title")

    const draft = { metadata: { title: ["User title"] } }
    expect(createRadarLiveCardInput(suggestion, draft)).toEqual({
      feedId: suggestion.feedId,
      initialMetadata: suggestion.patch.metadata,
      patch: { params: undefined, ...draft },
    })
    expect(feedText(applyFeedMetadata(createRadarLiveCard(suggestion, draft), { title: [{ name: "Loader title" }] }).metadata.title)).toBe("User title")
    expect(createRadarLiveCardInput(suggestion, { params: { username: "other" } }).initialMetadata).toBeUndefined()
  })
})

describe("shared collection metadata across Radar and loading", () => {
  function fixture() {
    const feed: FeedDescriptor = {
      id: "example:issues",
      version: 2,
      source: { title: "Example", color: "blue" },
      capabilities: { network: [], cookies: [] },
      baseUrl: "https://example.com/",
      metadata: { title: [{ name: "{{ scope.params.owner }}/{{ scope.params.repo }}", url: "/{{ scope.params.owner | url_path }}/{{ scope.params.repo | url_path }}/issues" }, "Issues"], url: "/{{ scope.params.owner | url_path }}/{{ scope.params.repo | url_path }}/issues" },
      params: {
        owner: { type: "text", title: "Owner", default: "default" },
        repo: { type: "text", title: "Repository", default: "repo" },
      },
      radar: [{ id: "issues", match: { hosts: ["example.com"], paths: ["/:owner/:repo/issues"] }, patch: { params: { owner: "{{ scope.path.owner }}", repo: "{{ scope.path.repo }}" } } }],
    }
    const suggestion = createRadarMatcher([feed]).getSuggestions({ url: "https://example.com/openai/codex/issues" })[0]!
    return { suggestion: { ...suggestion, feed } }
  }

  it("shows shared defaults without copying them into initialMetadata", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion)
    expect(card.feedMetadata).toMatchObject({ title: [{ name: "openai/codex" }, "Issues"] })
    expect(card.initialMetadata).toEqual({ url: "https://example.com/openai/codex/issues" })
    const updated = createRadarLiveCard({
      ...suggestion,
      feed: { ...suggestion.feed, metadata: { ...suggestion.feed.metadata, title: [...suggestion.feed.metadata.title!.slice(0, 1), "Recent"] } },
    })
    expect(updated.feedMetadata.title?.[1]).toBe("Recent")
  })

  it("recomputes shared defaults and discards page facts after parameter edits", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion, { params: { owner: "other" } })
    expect(card.feedMetadata).toMatchObject({ title: [{ name: "other/codex", url: "https://example.com/other/codex/issues" }, "Issues"], url: "https://example.com/other/codex/issues" })
    expect(card.initialMetadata).toBeUndefined()
  })

  it("persists actual resolved defaults and keeps response facts and user overrides separate", () => {
    const { suggestion } = fixture()
    const params = suggestion.patch.params!
    const result = { items: [{ title: ["Post"], url: "https://example.com/post" }], metadata: { title: [{ name: "Response owner" }, "Issues"] } }
    const snapshot = { ...result, feed: {
      id: "example:issues",
      version: suggestion.feed.version,
      source: suggestion.feed.source,
      capabilities: suggestion.feed.capabilities,
      params: suggestion.feed.params,
      metadata: resolveFeedMetadata(suggestion.feed, params),
    } }
    expect(snapshot.feed.metadata).toMatchObject({ title: [{ name: "openai/codex", url: "https://example.com/openai/codex/issues" }, "Issues"], url: "https://example.com/openai/codex/issues" })
    expect(snapshot.metadata).toEqual({ title: [{ name: "Response owner" }, "Issues"] })
    const card = createRadarLiveCard(suggestion)
    const loaded = applyFeedMetadata(applyFeedDescriptor(card, snapshot.feed, snapshot.feed.metadata), snapshot.metadata)
    expect(loaded.feedMetadata).toMatchObject({ title: [{ name: "Response owner" }, "Issues"] })
    const personal = createRadarLiveCard(suggestion, { metadata: { title: ["Mine"] } })
    expect(feedText(applyFeedMetadata(personal, snapshot.metadata).metadata.title)).toBe("Mine")
  })

  it("does not interpolate already resolved snapshot facts a second time", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion)
    const metadata = { title: [{ name: "Literal {{ scope.params.owner }}" }, "Issues"] }
    expect(applyFeedDescriptor(card, suggestion.feed, metadata).feedMetadata.title).toEqual(metadata.title)
  })
})
