import type { LiveCardSummary } from "@newsnext/sdk/models"
import type { LiveCard } from "./live-cards"
import type { FeedDescriptor } from "@/types/feed"
import { feedText } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { createCardPresentation } from "./card-presentation"
import {
  applyFeedDescriptor,
  applyFeedMetadata,
  buildLiveCards,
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
    capabilities: {
      network: [],
      cookies: [],
    },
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
    capabilities: {
      network: [],
      cookies: [],
    },
    version: 1,
  },
]

function createCustomLiveCard(patch: Partial<LiveCard> = {}): LiveCard {
  return {
    cardId: "test:feed::AbCdEfGh1234",
    historyScopeId: "worker-a",
    feedId: "test:feed",
    source: { color: "blue", title: "Test" },
    patch: {},
    createdAt: 1,
    ...patch,
  }
}

const testSummaries: LiveCardSummary[] = [
  { cardId: "test:feed::AbCdEfGh1234", feed: testFeeds[0]!, metadata: testFeeds[0]!.metadata, revision: 1, inputKey: "test", definitionStatus: "available" },
  { cardId: "test:latest::ZyXwVuTs9876", feed: testFeeds[1]!, metadata: testFeeds[1]!.metadata, revision: 1, inputKey: "test", definitionStatus: "available" },
]

describe("buildLiveCards", () => {
  it("uses each card's resolved metadata when cards share a Feed", () => {
    const first = createCustomLiveCard({ initialMetadata: { title: ["Old Radar title"] } })
    const second = createCustomLiveCard({ cardId: "second", createdAt: 2 })
    const [firstCard, secondCard] = buildLiveCards({
      summaries: [
        { ...testSummaries[0]!, metadata: { title: ["Literal {{ feed.params.name }}"] } },
        { ...testSummaries[0]!, cardId: second.cardId, metadata: { title: ["Second collection"] } },
      ],
      boardId: null,
      liveCards: [first, second],
    })

    expect(firstCard?.metadata.title).toEqual(["Literal {{ feed.params.name }}"])
    expect(secondCard?.metadata.title).toEqual(["Second collection"])
  })

  it("renders the saved source before the Feed registry is available", () => {
    const [liveCard] = buildLiveCards({
      boardId: null,
      liveCards: [createCustomLiveCard({
        source: {
          color: "purple",
          icon: "https://example.com/saved.png",
          title: "Saved source",
        },
      })],
    })

    expect(liveCard?.source).toEqual({
      color: "purple",
      icon: "https://example.com/saved.png",
      title: "Saved source",
    })
  })

  it("projects saved LiveCards as LiveCards", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [
        createCustomLiveCard({ patch: { params: { topic: "custom" } } }),
      ],
    })

    expect(liveCards).toHaveLength(1)
    expect(liveCards[0]).toMatchObject({
      paramsValue: { topic: "custom" },
      feedId: "test:feed",
    })
  })

  it("applies LiveCard title overrides", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: { metadata: { title: ["Custom Radar Title"] } },
        }),
      ],
    })

    expect(liveCards[0]).toMatchObject({
      metadata: {
        title: ["Custom Radar Title"],
      },
    })
  })

  it("applies source-owned card metadata overrides", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: {
            metadata: {
              title: ["Custom Title"],
              badge: "https://custom.example.com/badge.png",
              desc: "Custom description",
              home: "https://custom.example.com",
            },
          },
        }),
      ],
    })

    expect(liveCards[0]).toMatchObject({
      metadata: {
        title: ["Custom Title"],
        badge: "https://custom.example.com/badge.png",
        desc: "Custom description",
        home: "https://custom.example.com",
      },
      source: {
        icon: "https://example.com/icon.png",
        color: "blue",
      },
    })
  })

  it("does not allow persisted card metadata to override source metadata", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: {
            metadata: {
              category: "forum",
              icon: "injected-icon",
              color: "red",
              source: {
                title: "Injected Source",
                category: "forum",
              },
            },
          } as unknown as LiveCard["patch"],
        }),
      ],
    })

    const liveCard = liveCards[0]
    expect(liveCard).toBeDefined()
    expect(liveCard?.source).toEqual({
      title: "Test",
      category: "social",
      icon: "https://example.com/icon.png",
      color: "blue",
    })
    expect(liveCard?.metadata).not.toHaveProperty("color")
    expect(liveCard).not.toHaveProperty("category")
    expect(liveCard).not.toHaveProperty("icon")
    expect(liveCard).not.toHaveProperty("color")
  })

  it("hides base source templates from boards", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [],
    })

    expect(liveCards).toEqual([])
  })

  it("shows every LiveCard in All", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: null,
      liveCards: [
        createCustomLiveCard(),
        createCustomLiveCard({
          cardId: "test:latest::ZyXwVuTs9876",
          feedId: "test:latest",
        }),
      ],
    })

    expect(liveCards.map(liveCard => liveCard.id)).toEqual([
      "test:feed::AbCdEfGh1234",
      "test:latest::ZyXwVuTs9876",
    ])
  })

  it("filters LiveCards in a custom board", () => {
    const liveCards = buildLiveCards({
      summaries: testSummaries,
      boardId: "reading",
      boardCardIds: ["test:latest::ZyXwVuTs9876"],
      liveCards: [
        createCustomLiveCard(),
        createCustomLiveCard({
          cardId: "test:latest::ZyXwVuTs9876",
          feedId: "test:latest",
        }),
      ],
    })

    expect(liveCards.map(liveCard => liveCard.id)).toEqual(["test:latest::ZyXwVuTs9876"])
  })
})

describe("metadata updates and explicit overrides", () => {
  it("keeps Radar defaults until the loader supplies a field", () => {
    const initialMetadata = { title: [{ id: "test:user:1", name: "Radar owner", url: "https://radar.example.com" }], id: "test:user:1", description: "Radar description", url: "https://radar.example.com" }
    const [base] = buildLiveCards({ summaries: [{ ...testSummaries[0]!, metadata: { ...testFeeds[0]!.metadata, ...initialMetadata } }], boardId: null, liveCards: [createCustomLiveCard({ initialMetadata })] })
    const loaded = applyFeedMetadata(base!, { title: [{ name: "Loaded owner", icon: "/owner" }], icon: "/owner" })
    expect(loaded.feedMetadata).toEqual({ ...initialMetadata, title: [{ name: "Loaded owner", icon: "/owner" }], icon: "/owner" })
    expect(loaded.metadata).toMatchObject({ title: [{ name: "Loaded owner" }], desc: "Radar description", home: initialMetadata.url, badge: "/owner" })
    expect(loaded.initialMetadata).toEqual(initialMetadata)
    expect(applyFeedMetadata(loaded, undefined)).toBe(loaded)
  })
  it("rebases descriptor fields without feeding display labels back into metadata data", () => {
    const [base] = buildLiveCards({ summaries: testSummaries, boardId: null, liveCards: [createCustomLiveCard()] })
    const loaded = applyFeedMetadata(base!, { title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }, "Latest"], id: "test:playlist:1", icon: "/cover" })
    const refreshed = applyFeedMetadata(loaded, { description: "Updated" })
    expect(feedText(refreshed.metadata.title)).toBe("Playlist · Latest")
    expect(refreshed.feedMetadata.title?.[0]).toMatchObject({ name: "Playlist" })
    expect(refreshed.feedMetadata.id).toBe("test:playlist:1")
    expect(applyFeedDescriptor(loaded, testFeeds[0]!).id).toBe(base!.id)
  })
  it("preserves personal titles/images and restores automatic values on reset", () => {
    const [base] = buildLiveCards({ summaries: testSummaries, boardId: null, liveCards: [createCustomLiveCard({ patch: { metadata: { title: ["Mine"], badge: "/mine" } } })] })
    const loaded = applyFeedMetadata(base!, { title: [{ id: "test:playlist:1", name: "Playlist", icon: "/cover" }], id: "test:playlist:1", icon: "/cover" })
    expect(loaded.metadata).toMatchObject({ title: ["Mine"], badge: "/mine" })
    expect(loaded.metadata.title).toEqual(["Mine"])
    expect(loaded.feedMetadata).toMatchObject({ title: [{ id: "test:playlist:1", name: "Playlist" }], id: "test:playlist:1" })
    const presentation = createCardPresentation({
      card: { title: loaded.metadata.title!, collection: loaded.feedMetadata },
      item: { title: ["Song"], url: "/song", info: { playlist: { id: "test:playlist:1", name: "Playlist" }, artist: { id: "test:artist:1", name: "Artist" } } },
    })
    expect(presentation.header.name).toBe("Mine")
    expect(presentation.annotation.map(part => part.text)).toEqual(["Artist"])
    const reset = applyFeedMetadata({ ...loaded, metadataValue: {} }, { description: "Updated" })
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
  const [card] = buildLiveCards({ summaries: testSummaries, boardId: null, liveCards: [createCustomLiveCard()] })
  const title = [{ id: "topic:ai", name: "AI" }, "Latest"]
  const loaded = applyFeedMetadata(card!, { title, id: "collection:1" })
  expect(loaded.metadata.title).toEqual(title)
  expect(loaded.feedMetadata.id).toBe("collection:1")
})
