import type { FeedDescriptor, ResolvedRadarSuggestion } from "@newsnext/sdk/models"
import { feedText } from "@newsnext/sdk/models"
import { resolveFeedMetadata } from "@newsnext/source-engine/feed/metadata"
import { describe, expect, it } from "bun:test"
import { callNative } from "../../../../../scripts/test-feed-host"
import { applyFeedDescriptor } from "@/lib/feed/live-cards"
import { createRadarLiveCard, createRadarLiveCardInput } from "./radar-live-card"

describe("createRadarLiveCard", () => {
  it("keeps personal titles separate from automatic titles", () => {
    const feed: FeedDescriptor = {
      id: "test:feed",
      version: 1,
      network: [],
      source: { title: "Test", color: "blue" },
      metadata: { title: ["Static title"] },
    }
    const suggestion: ResolvedRadarSuggestion = { id: "test", ruleId: "test", feedId: feed.id, feed, patch: {} }
    const loaded = { title: ["Loader title"] }
    expect(applyFeedDescriptor(createRadarLiveCard(suggestion), feed, loaded).metadata.title).toEqual(loaded.title)
    const draft = { metadata: { title: ["User title"] } }
    expect(createRadarLiveCardInput(suggestion, draft)).toEqual({ feedId: feed.id, params: undefined, ...draft })
    expect(applyFeedDescriptor(createRadarLiveCard(suggestion, draft), feed, loaded).metadata.title).toEqual(draft.metadata.title)
  })
})

describe("shared collection metadata across Radar and loading", () => {
  function fixture() {
    const feed: FeedDescriptor = {
      id: "example:issues",
      version: 2,
      source: { title: "Example", color: "blue" },
      network: [],

      metadata: { title: [{ name: "{{ feed.params.owner }}/{{ feed.params.repo }}", url: "https://example.com/{{ feed.params.owner | url_path }}/{{ feed.params.repo | url_path }}/issues" }, "Issues"], url: "https://example.com/{{ feed.params.owner | url_path }}/{{ feed.params.repo | url_path }}/issues" },
      params: {
        owner: { type: "text", title: "Owner", default: "default" },
        repo: { type: "text", title: "Repository", default: "repo" },
      },
      radar: [{ id: "issues", match: { hosts: ["example.com"], paths: ["/:owner/:repo/issues"] }, patch: { params: { owner: "{{ radar.path.owner }}", repo: "{{ radar.path.repo }}" } } }],
    }
    const suggestions: ResolvedRadarSuggestion[] = callNative("radar", [feed], { url: "https://example.com/openai/codex/issues" })
    return { suggestion: suggestions[0]! }
  }

  it("keeps the issuing extension through preview, edits and creation", () => {
    const { suggestion } = fixture()
    const bound = { ...suggestion, browserConnectionId: "work" }
    const draft = { params: { owner: "other" } }
    expect(createRadarLiveCardInput(bound, draft).browserConnectionId).toBe("work")
    expect(applyFeedDescriptor(createRadarLiveCard(bound, draft), suggestion.feed).browserConnectionId).toBe("work")
  })

  it("stores only discovered defaults and drops them if the draft target changes", () => {
    const { suggestion } = fixture()
    const metadata = { title: ["Discovered"] }
    const match = { ...suggestion, patch: { ...suggestion.patch, metadata } }
    expect(createRadarLiveCardInput(match).defaultMetadata).toEqual(metadata)
    expect(createRadarLiveCard(match).metadata.title).toEqual(metadata.title)
    expect(createRadarLiveCardInput(match, { params: { owner: "other" } })).not.toHaveProperty("defaultMetadata")
    expect(createRadarLiveCard(match, { metadata: { title: ["Mine"] } }).metadata.title).toEqual(["Mine"])
  })

  it("shows shared defaults without copying them into card defaults", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion)
    expect(card.feedMetadata).toMatchObject({ title: [{ name: "openai/codex" }, "Issues"] })
    expect(createRadarLiveCardInput(suggestion)).not.toHaveProperty("defaultMetadata")
    const updated = createRadarLiveCard({
      ...suggestion,
      feed: { ...suggestion.feed, metadata: { ...suggestion.feed.metadata, title: [...suggestion.feed.metadata.title!.slice(0, 1), "Recent"] } },
    })
    expect(updated.feedMetadata.title?.[1]).toBe("Recent")
  })

  it("recomputes shared defaults after parameter edits", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion, { params: { owner: "other" } })
    expect(card.feedMetadata).toMatchObject({ title: [{ name: "other/codex", url: "https://example.com/other/codex/issues" }, "Issues"], url: "https://example.com/other/codex/issues" })
    expect(card.cardDefaults).toBeUndefined()
  })

  it("persists actual resolved defaults and keeps response facts and user overrides separate", () => {
    const { suggestion } = fixture()
    const params = suggestion.patch.params!
    const result = { kind: "list", items: [{ position: 1, value: { title: ["Post"], url: "https://example.com/post" } }], metadata: { title: [{ name: "Response owner" }, "Issues"] } }
    const snapshot = { ...result, feed: {
      id: "example:issues",
      version: suggestion.feed.version,
      source: suggestion.feed.source,
      network: suggestion.feed.network,
      params: suggestion.feed.params,
      metadata: resolveFeedMetadata(suggestion.feed, params),
    } }
    expect(snapshot.feed.metadata).toMatchObject({ title: [{ name: "openai/codex", url: "https://example.com/openai/codex/issues" }, "Issues"], url: "https://example.com/openai/codex/issues" })
    expect(snapshot.metadata).toEqual({ title: [{ name: "Response owner" }, "Issues"] })
    const card = createRadarLiveCard(suggestion)
    const loaded = applyFeedDescriptor(card, snapshot.feed, snapshot.metadata)
    expect(loaded.feedMetadata).toMatchObject({ title: [{ name: "Response owner" }, "Issues"] })
    const personal = createRadarLiveCard(suggestion, { metadata: { title: ["Mine"] } })
    expect(feedText(applyFeedDescriptor(personal, snapshot.feed, snapshot.metadata).metadata.title)).toBe("Mine")
  })

  it("does not interpolate already resolved snapshot facts a second time", () => {
    const { suggestion } = fixture()
    const card = createRadarLiveCard(suggestion)
    const metadata = { title: [{ name: "Literal {{ feed.params.owner }}" }, "Issues"] }
    expect(applyFeedDescriptor(card, suggestion.feed, metadata).feedMetadata.title).toEqual(metadata.title)
  })
})
