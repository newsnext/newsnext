/** @jest-environment happy-dom */
import type { ApplicationData, FeedDescriptor } from "@newsnext/sdk/models"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "bun:test"
import { getLiveCardInputKey } from "@/lib/feed/live-card-presentation"
import { createApplicationDataFixture } from "@/test/application-data"
import { useNowLayerLiveCards } from "./use-now-layer-live-cards"

const mocks = vi.hoisted(() => ({ data: undefined as ApplicationData | undefined, summaries: vi.fn(), snapshot: vi.fn(), load: vi.fn() }))
vi.mock("@/store/board", () => ({ applicationData: () => mocks.data! }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { readSummaries: mocks.summaries, readSnapshot: mocks.snapshot, load: mocks.load } } }))

const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.resetAllMocks()
})

it("fills Board titles from one summary read before any full card load and preserves personal titles", async () => {
  const source = { title: "Example", color: "blue" as const }
  const feed: FeedDescriptor = { id: "example:feed", version: 1, source, metadata: { title: ["Default"] }, network: [] }
  const data = createApplicationDataFixture({ boardId: "board" })
  data.boards.board!.nowLayer.liveCards = ["first", "bottom"]
  data.liveCards = {
    first: { feedId: feed.id, source, historyScopeId: "history", patch: { metadata: { title: ["Personal"] } }, createdAt: 1 },
    bottom: { feedId: feed.id, source, historyScopeId: "history", patch: {}, createdAt: 2 },
  }
  mocks.data = data
  mocks.summaries.mockResolvedValue(["first", "bottom"].map(cardId => ({ id: cardId, inputKey: getLiveCardInputKey(data.liveCards[cardId]!), definitionStatus: "available", feed, metadata: { title: [`Saved ${cardId}`] }, revision: 100 })))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function Board() {
    const cards = useNowLayerLiveCards(() => "board")
    return <>{cards.cardIds.map(id => <output>{cards.feed(id).metadata.title?.join("")}</output>)}</>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Board /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  await vi.waitFor(() => expect(root.textContent).toBe("PersonalSaved bottom"))
  expect(mocks.summaries).toHaveBeenCalledExactlyOnceWith({ cardIds: ["bottom", "first"] }, expect.objectContaining({ signal: expect.any(AbortSignal) }))
  expect(mocks.snapshot).not.toHaveBeenCalled()
  expect(mocks.load).not.toHaveBeenCalled()
})
