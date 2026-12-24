import type { LiveCardSummary } from "@newsnext/sdk/models"
import type { LiveCard } from "./live-cards"
import type { FeedDescriptor } from "@/types/feed"
import { resolveFeedLoadMetadata } from "@newsnext/application/feed/live-cards"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { createCardPresentation } from "./card-presentation"
import {
  applyFeedDescriptor,
  buildCardSearchGroups,
  createLiveCard,
  mergeLiveCardPatch,
} from "./live-cards"

const testFeeds: FeedDescriptor[] = [
  {
    id: "test:feed",
    source: {
      title: "Test",
      category: "social",
      icon: "https://example.com/icon.png",
      color: "blue",
    },
    metadata: {
      url: "https://example.com",
    },
    network: [],
    version: 1,
  },
  {
    id: "test:latest",
    source: {
      title: "Latest",
      category: "social",
      color: "green",
    },
    metadata: {
      url: "https://latest.example.com",
    },
    network: [],
    version: 1,
  },
]

function createCustomLiveCard(patch: Partial<LiveCard> = {}): LiveCard {
  return {
    cardId: "AbCdEfGh12345678",
    historyScopeId: "worker-a",
    feedId: "test:feed",
    source: { color: "blue", title: "Test" },
    patch: {},
    createdAt: 1,
    ...patch,
  }
}

const testSummaries: LiveCardSummary[] = [
  { cardId: "AbCdEfGh12345678", feed: testFeeds[0]!, metadata: testFeeds[0]!.metadata, revision: 1, inputKey: "test", definitionStatus: "available" },
  { cardId: "ZyXwVuTs98765432", feed: testFeeds[1]!, metadata: testFeeds[1]!.metadata, revision: 1, inputKey: "test", definitionStatus: "available" },
]

describe("createLiveCard", () => {
  it("prefers the saved source while the Feed definition is missing", () => {
    const source = { color: "purple" as const, icon: "https://example.com/saved.png", title: "Saved source" }
    const card = createCustomLiveCard({ source })
    expect(createLiveCard(card, "board").source).toEqual(source)
    expect(createLiveCard(card, "board", { feed: null }).source).toEqual(source)
  })

  it("keeps placement, parameters and personal titles together", () => {
    const card = createCustomLiveCard({ patch: { params: { topic: "custom" }, metadata: { title: ["Custom Radar Title"] } } })
    expect(createLiveCard(card, "reading", testSummaries[0])).toMatchObject({
      id: card.cardId,
      boardId: "reading",
      feedId: "test:feed",
      paramsValue: { topic: "custom" },
      metadata: { title: ["Custom Radar Title"] },
    })
  })

  it("applies display overrides without accepting changes to source identity", () => {
    const display = { title: ["Custom Title"], badge: "https://custom.example.com/badge.png", desc: "Custom description", home: "https://custom.example.com" }
    const patch = { metadata: { ...display, category: "forum", icon: "injected-icon", color: "red", source: { title: "Injected Source" } } }
    const liveCard = createLiveCard(createCustomLiveCard({ patch }), "board", testSummaries[0])
    expect(liveCard.metadata).toMatchObject(display)
    expect(liveCard.source).toEqual(testFeeds[0]!.source)
    expect(liveCard.metadata).not.toHaveProperty("color")
    expect(liveCard).not.toHaveProperty("category")
    expect(liveCard).not.toHaveProperty("icon")
    expect(liveCard).not.toHaveProperty("color")
  })
})

describe("buildCardSearchGroups", () => {
  const board = (id: string, ...liveCards: LiveCard[]) => ({ id, name: id, nowLayer: { liveCards } })

  it("preserves Board membership and order, skipping empty Boards and unplaced definitions", () => {
    const first = createCustomLiveCard()
    const latest = createCustomLiveCard({ cardId: testSummaries[1]!.cardId, feedId: "test:latest" })
    const summaries = new Map(testSummaries.map(summary => [summary.cardId, summary]))
    const groups = buildCardSearchGroups([board("reading", latest), board("empty"), board("news", first)], summaries)
    expect(groups.map(group => group.id)).toEqual(["reading", "news"])
    expect(groups.flatMap(group => group.items.map(item => [item.id, item.boardId]))).toEqual([
      [latest.cardId, "reading"],
      [first.cardId, "news"],
    ])
    expect(buildCardSearchGroups([board("empty")], summaries)).toEqual([])
  })

  it("sorts by Feed and creation time without mutating Board order or mixing up summaries", () => {
    const first = createCustomLiveCard({ metadata: { title: ["Old Radar title"] } })
    const second = createCustomLiveCard({ cardId: "second", createdAt: 2 })
    const latest = createCustomLiveCard({ cardId: "latest", feedId: "test:latest" })
    const reading = board("reading", latest, second, first)
    const groups = buildCardSearchGroups([reading], new Map([
      [first.cardId, { ...testSummaries[0]!, metadata: { title: ["Literal {{ feed.params.name }}"] } }],
      [second.cardId, { ...testSummaries[0]!, cardId: second.cardId, metadata: { title: ["Second collection"] } }],
    ]))
    const items = groups[0]!.items
    expect(items.map(item => item.id)).toEqual([first.cardId, second.cardId, latest.cardId])
    expect(items[0]?.metadata.title).toEqual(["Literal {{ feed.params.name }}"])
    expect(items[1]?.metadata.title).toEqual(["Second collection"])
    expect(reading.nowLayer.liveCards).toEqual([latest, second, first])
  })
})

describe("metadata updates and explicit overrides", () => {
  it("keeps Radar defaults until the loader supplies a field", () => {
    const cardDefaults = { title: [{ id: "test:user:1", name: "Radar owner", url: "https://radar.example.com" }], id: "test:user:1", description: "Radar description", url: "https://radar.example.com" }
    const base = createLiveCard(createCustomLiveCard({ metadata: cardDefaults }), "reading", { ...testSummaries[0]!, metadata: { ...testFeeds[0]!.metadata, ...cardDefaults } })
    const loaded = applyFeedDescriptor(base, testFeeds[0]!, resolveFeedLoadMetadata({ metadata: { title: [{ name: "Loaded owner", icon: "/owner" }], icon: "/owner" } }, base.cardDefaults))
    expect(loaded.feedMetadata).toEqual({ ...cardDefaults, title: [{ name: "Loaded owner", icon: "/owner" }], icon: "/owner" })
    expect(loaded.metadata).toMatchObject({ title: [{ name: "Loaded owner" }], desc: "Radar description", home: cardDefaults.url, badge: "/owner" })
    expect(loaded.cardDefaults).toEqual(cardDefaults)
  })
  it("rebases descriptor fields without feeding display labels back into metadata data", () => {
    const base = createLiveCard(createCustomLiveCard(), "reading", testSummaries[0])
    const loaded = applyFeedDescriptor(base, testFeeds[0]!, { title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }, "Latest"], id: "test:playlist:1", icon: "/cover" })
    const refreshed = applyFeedDescriptor(loaded, testFeeds[0]!)
    expect(feedText(refreshed.metadata.title)).toBe("Playlist · Latest")
    expect(refreshed.feedMetadata.title?.[0]).toMatchObject({ name: "Playlist" })
    expect(refreshed.feedMetadata.id).toBe("test:playlist:1")
    expect(refreshed.id).toBe(base.id)
  })
  it("preserves personal titles/images and restores automatic values on reset", () => {
    const base = createLiveCard(createCustomLiveCard({ patch: { metadata: { title: ["Mine"], badge: "/mine" } } }), "reading", testSummaries[0])
    const loaded = applyFeedDescriptor(base, testFeeds[0]!, { title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }], id: "test:playlist:1", icon: "/cover" })
    expect(loaded.metadata).toMatchObject({ title: ["Mine"], badge: "/mine" })
    expect(loaded.metadata.title).toEqual(["Mine"])
    expect(loaded.feedMetadata).toMatchObject({ title: [{ id: "test:playlist:1", name: "Playlist" }], id: "test:playlist:1" })
    const presentation = createCardPresentation({
      card: { title: loaded.metadata.title!, collection: loaded.feedMetadata },
      item: { title: ["Song"], url: "/song", info: { playlist: { id: "test:playlist:1", name: "Playlist" }, artist: { id: "test:artist:1", name: "Artist" } } },
    })
    expect(presentation.header.name).toBe("Mine")
    expect(presentation.annotation.map(part => part.text)).toEqual(["Artist"])
    const reset = applyFeedDescriptor({ ...loaded, metadataValue: {} }, testFeeds[0]!)
    expect(reset.metadata).toMatchObject({ title: [{ name: "Playlist" }], badge: "/cover" })
    expect(reset.feedMetadata.id).toBe("test:playlist:1")
  })
})

describe("mergeLiveCardPatch", () => {
  it("merges params independently of explicit display overrides", () => {
    expect(mergeLiveCardPatch({ params: { user: "alice" }, metadata: { title: ["Mine"] } }, { params: { order: "latest", user: undefined }, metadata: { desc: "Notes" } })).toEqual({ params: { user: "alice", order: "latest" }, metadata: { title: ["Mine"], desc: "Notes" } })
  })
})

it("uses an explicit automatic title without replacing collection identity", () => {
  const card = createLiveCard(createCustomLiveCard(), "reading", testSummaries[0])
  const title = [{ id: "topic:ai", name: "AI" }, "Latest"]
  const loaded = applyFeedDescriptor(card, testFeeds[0]!, { title, id: "collection:1" })
  expect(loaded.metadata.title).toEqual(title)
  expect(loaded.feedMetadata.id).toBe("collection:1")
})
