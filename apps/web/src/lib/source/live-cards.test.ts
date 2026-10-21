import type { LiveCard } from "./live-cards"
import type { SourceDescriptor } from "@/typings/source"
import { omitSourceText, sourceText } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import {
  applySourceDescriptor,
  applySourceLoaderMetadata,
  buildLiveCards,
  mergeLiveCardPatch,
} from "./live-cards"

const testSources: SourceDescriptor[] = [
  {
    id: "test:feed",
    provider: {
      title: "Test",
      category: "social",
      icon: "https://example.com/icon.png",
      color: "blue",
    },
    metadata: {
      home: "https://example.com",
    },
    capabilities: {
      network: [],
      cookies: [],
    },
    version: 1,
  },
  {
    id: "test:latest",
    provider: {
      title: "Latest",
      category: "social",
      color: "green",
    },
    metadata: {
      home: "https://latest.example.com",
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
    workerId: "worker-a",
    sourceId: "test:feed",
    provider: { color: "blue", title: "Test" },
    patch: {},
    createdAt: 1,
    ...patch,
  }
}

describe("buildLiveCards", () => {
  it("renders the saved provider before the Source registry is available", () => {
    const [liveCard] = buildLiveCards({
      sources: [],
      boardId: null,
      liveCards: [createCustomLiveCard({
        provider: {
          color: "purple",
          icon: "https://example.com/saved.png",
          title: "Saved provider",
        },
      })],
    })

    expect(liveCard?.provider).toEqual({
      color: "purple",
      icon: "https://example.com/saved.png",
      title: "Saved provider",
    })
  })

  it("projects saved LiveCards as LiveCards", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard({ patch: { params: { topic: "custom" } } }),
      ],
    })

    expect(liveCards).toHaveLength(1)
    expect(liveCards[0]).toMatchObject({
      paramsValue: { topic: "custom" },
      sourceId: "test:feed",
    })
  })

  it("applies LiveCard title overrides", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: { metadata: { title: "Custom Radar Title" } },
        }),
      ],
    })

    expect(liveCards[0]).toMatchObject({
      metadata: {
        title: "Custom Radar Title",
      },
    })
  })

  it("applies source-owned card metadata overrides", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: {
            metadata: {
              title: "Custom Title",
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
        title: "Custom Title",
        badge: "https://custom.example.com/badge.png",
        desc: "Custom description",
        home: "https://custom.example.com",
      },
      provider: {
        icon: "https://example.com/icon.png",
        color: "blue",
      },
    })
  })

  it("does not allow persisted card metadata to override provider metadata", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          patch: {
            metadata: {
              category: "forum",
              icon: "injected-icon",
              color: "red",
              provider: {
                title: "Injected Provider",
                category: "forum",
              },
            },
          } as unknown as LiveCard["patch"],
        }),
      ],
    })

    const liveCard = liveCards[0]
    expect(liveCard).toBeDefined()
    expect(liveCard?.provider).toEqual({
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
      sources: testSources,
      boardId: null,
      liveCards: [],
    })

    expect(liveCards).toEqual([])
  })

  it("shows every LiveCard in All", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard(),
        createCustomLiveCard({
          cardId: "test:latest::ZyXwVuTs9876",
          sourceId: "test:latest",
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
      sources: testSources,
      boardId: "reading",
      boardCardIds: ["test:latest::ZyXwVuTs9876"],
      liveCards: [
        createCustomLiveCard(),
        createCustomLiveCard({
          cardId: "test:latest::ZyXwVuTs9876",
          sourceId: "test:latest",
        }),
      ],
    })

    expect(liveCards.map(liveCard => liveCard.id)).toEqual(["test:latest::ZyXwVuTs9876"])
  })
})

describe("applySourceLoaderMetadata", () => {
  it("uses initial defaults until the loader supplies each field and keeps them across cache replacement", () => {
    const initialMetadata = { title: "Radar title", desc: "Radar description", home: "https://radar.example.com" }
    const [card] = buildLiveCards({ sources: testSources, boardId: null, liveCards: [createCustomLiveCard({ initialMetadata })] })
    expect(card?.metadata).toMatchObject(initialMetadata)
    const base = applySourceDescriptor(card!, testSources[0]!)
    const first = applySourceLoaderMetadata(base, { title: "Loader title" })
    expect(first.metadata).toMatchObject({ ...initialMetadata, title: "Loader title" })
    expect(first.initialMetadata).toEqual(initialMetadata)
    const replaced = applySourceLoaderMetadata(applySourceDescriptor(first, testSources[0]!), { home: "https://new.example.com" })
    expect(replaced.metadata).toMatchObject({ ...initialMetadata, home: "https://new.example.com" })
    expect(replaced.initialMetadata).toEqual(initialMetadata)
    expect(applySourceLoaderMetadata(base, { title: undefined, desc: "" }).metadata).toMatchObject({
      ...initialMetadata,
      desc: "",
    })
  })

  it("preserves explicit card titles while applying automatic metadata", () => {
    const liveCards = buildLiveCards({
      sources: testSources,
      boardId: null,
      liveCards: [
        createCustomLiveCard({
          initialMetadata: { title: "Radar title", desc: "Radar description" },
          patch: { metadata: { title: "User title" } },
        }),
      ],
    })
    const [liveCard] = liveCards

    expect(applySourceLoaderMetadata(liveCard!, {
      title: "Loader title",
      home: "https://loader.example.com",
    })).toMatchObject({
      metadata: {
        title: "User title",
        desc: "Radar description",
        home: "https://loader.example.com",
      },
    })
  })
})

describe("applySourceDescriptor", () => {
  it("renders from the Loader snapshot while preserving LiveCard overrides", () => {
    const card = createCustomLiveCard({
      patch: {
        metadata: { title: "Saved title" },
        params: { topic: "rust" },
      },
    })
    const placeholder: SourceDescriptor = {
      ...testSources[0]!,
      metadata: { title: "Placeholder" },
      provider: { color: "slate", title: "Placeholder" },
      version: 0,
    }
    const liveCard = buildLiveCards({
      sources: [placeholder],
      boardId: "reading",
      liveCards: [card],
    })[0]!

    expect(applySourceDescriptor(liveCard, testSources[0]!)).toMatchObject({
      boardId: "reading",
      id: card.cardId,
      sourceId: card.sourceId,
      version: 1,
      paramsValue: { topic: "rust" },
      metadata: { title: "Saved title" },
      provider: { color: "blue", title: "Test" },
    })
  })
})

describe("mergeLiveCardPatch", () => {
  it("merges params and metadata independently", () => {
    expect(mergeLiveCardPatch(
      {
        params: { username: "newsnext_dev" },
        metadata: { title: "NewsNext" },
      },
      {
        params: { includeReplies: true, username: undefined },
        metadata: { desc: "Developer news" },
      },
    )).toEqual({
      params: {
        username: "newsnext_dev",
        includeReplies: true,
      },
      metadata: {
        title: "NewsNext",
        desc: "Developer news",
      },
    })
  })
})

describe("semantic card titles", () => {
  it("keeps the card owner independent of repost authors and cache replacement", () => {
    const source: SourceDescriptor = { ...testSources[0]!, metadata: { title: "User feed" } }
    const owner = [{ field: "author.name", text: "Account owner" }, "Latest"]
    const [base] = buildLiveCards({ sources: [source], boardId: null, liveCards: [createCustomLiveCard({ initialMetadata: { title: owner } })] })
    expect(base?.metadata.title).toBe("Account owner · Latest")
    const resolved = applySourceLoaderMetadata(base!, { title: owner })
    expect(resolved.titleParts).toEqual([{ field: "author.name", text: "Account owner" }, { text: "Latest" }])
    expect(sourceText(omitSourceText([{ field: "author.name", text: "Account owner" }], resolved.titleParts!))).toBe("")
    expect(sourceText(omitSourceText([{ field: "author.name", text: "Reposted author" }], resolved.titleParts!))).toBe("Reposted author")
    const refreshed = applySourceLoaderMetadata(applySourceDescriptor(resolved, source), { desc: "New response" })
    expect(refreshed.metadata.title).toBe("Account owner · Latest")
    expect(base?.initialMetadata?.title).toEqual(owner)
  })

  it("replaces initial titles with semantic loader titles without inferring user intent from text", () => {
    const [card] = buildLiveCards({ sources: testSources, boardId: null, liveCards: [createCustomLiveCard({ initialMetadata: { title: "Alice | Latest" } })] })
    const title = [{ field: "author.name", text: "Alice" }, { text: "Latest" }]
    const resolved = applySourceLoaderMetadata(card!, { title })
    expect(resolved.metadata.title).toBe("Alice · Latest")
    expect(resolved.titleParts).toEqual(title)
    expect(resolved.initialMetadata?.title).toBe("Alice | Latest")
    for (const override of ["My videos", "Alice · Latest", "Alice | Latest", ""]) {
      const renamed = applySourceLoaderMetadata({ ...card!, metadataValue: { title: override } }, { title })
      expect(renamed.metadata.title).toBe(override || undefined)
      expect(renamed.titleParts).toEqual(override ? [{ text: override }] : [])
    }
  })
})
