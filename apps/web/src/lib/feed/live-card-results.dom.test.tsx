/** @jest-environment happy-dom */
import type { LiveCardReadResult } from "@newsnext/sdk/models"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { AppProvider } from "@/components/app-provider"
import { getFeedQueryOptions } from "@/hooks/feed-query"
import { useDocumentVisible } from "@/hooks/use-document-visible"
import { useFeedQuery } from "@/hooks/use-feed-query"
import { daemonEvents } from "@/lib/daemon"
import { daemonState } from "@/store/daemon-state"
import { getLiveCardInputKey } from "./live-card-presentation"
import { setLiveCardResult } from "./live-card-results"
import { createLiveCard } from "./live-cards"

const mocks = vi.hoisted(() => ({ load: vi.fn(), readSnapshot: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: mocks } }))

const feed = { id: "test:feed", version: 1, source: { title: "Test", color: "blue" as const }, metadata: {}, network: [] }
function result(loadedAt: number): LiveCardReadResult {
  return {
    id: "card",
    inputKey: getLiveCardInputKey({ feedId: feed.id, patch: {} }),
    revision: loadedAt,
    refreshed: false,
    definitionStatus: "available",
    feed,
    content: { fetchedAt: loadedAt, feedVersion: 1, params: {}, kind: "list", items: [{ position: 1, value: { title: [`Item ${loadedAt}`], url: "https://example.com/item" } }] },
  }
}
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})
function mountCard(client: QueryClient, active = () => true, params: () => Record<string, string> = () => ({})) {
  const card = createLiveCard({ boardId: "board", id: "card", historyScopeId: "history", feedId: feed.id, source: feed.source, createdAt: 1 }, { feed, metadata: feed.metadata })
  function Panel() {
    const documentVisible = useDocumentVisible()
    const query = useFeedQuery({
      get feed() {
        return { ...card, paramsValue: params() }
      },
      cardId: "card",
      get active() {
        return active() && documentVisible()
      },
    })
    return <output data-history={JSON.stringify(query.rankingHistory)}>{query.collection?.items[0]?.value.title.join("") ?? "Loading"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  return root
}

it("renders a persisted LiveCard snapshot before the first refresh settles", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<LiveCardReadResult>()
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockReturnValue(refresh.promise)
  const root = mountCard(client)
  await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  refresh.reject(new Error("Offline"))
  await vi.waitFor(() => expect(client.getQueryState(["card", "card"])?.status).toBe("error"))
  expect(root.textContent).toBe("Item 100")
})

it("uses the collection kind for ranking history even when display metadata says ranking", async () => {
  const client = new QueryClient()
  const displayRanking = { ...result(100), metadata: { type: "ranking" as const } }
  mocks.readSnapshot.mockResolvedValue(displayRanking)
  mocks.load.mockResolvedValue(displayRanking)
  const root = mountCard(client)
  const history = () => root.querySelector("output")?.dataset.history
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  expect(history()).toBeUndefined()
  const ranked = result(200)
  setLiveCardResult(client, { ...ranked, content: { ...ranked.content!, kind: "ranking" } })
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  expect(JSON.parse(history()!)).toEqual({ cardId: "card", feedVersion: 1, params: {} })
})

it("renders a newly mounted card's snapshot while other cards are still refreshing", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<LiveCardReadResult>()
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockReturnValue(refresh.promise)
  const pending = Array.from({ length: 8 }, (_, index) => client.fetchQuery(getFeedQueryOptions({ cardId: `busy-${index}` }, client)))
  try {
    await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(pending.length))
    const root = mountCard(client)
    await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
    refresh.resolve(result(200))
    await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  } finally {
    refresh.resolve(result(200))
    await Promise.all(pending)
  }
})

it("keeps the initial refresh when the stream opens late and recovers after a real disconnect", async () => {
  const client = new QueryClient()
  const refresh = Promise.withResolvers<LiveCardReadResult>()
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockReturnValueOnce(refresh.promise).mockResolvedValue(result(300))
  disposers.push(render(() => <AppProvider queryClient={client} />, document.createElement("div")))
  const root = mountCard(client)
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  const signal = mocks.load.mock.calls[0]![1].signal as AbortSignal
  daemonEvents.dispatchEvent(new CustomEvent("reconnected", { detail: { initial: true } }))
  expect(signal.aborted).toBe(false)
  refresh.resolve(result(200))
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  expect(mocks.readSnapshot).toHaveBeenCalledOnce()
  expect(mocks.load).toHaveBeenCalledOnce()
  daemonEvents.dispatchEvent(new CustomEvent("reconnected", { detail: { initial: false } }))
  await vi.waitFor(() => expect(root.textContent).toBe("Item 300"))
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(2)
  expect(mocks.load).toHaveBeenCalledTimes(2)
})

it("reprojects cached cards on rule changes without collecting again or refreshing for unrelated settings", async () => {
  const client = new QueryClient()
  const settings = createDefaultPersistedSettings()
  daemonState.receive({ ...daemonState.snapshot, revision: 0, settings })
  const update = () => {
    daemonState.receiveSettings({ revision: daemonState.snapshot.revision + 1, settings: structuredClone(settings) })
    flush()
  }
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockResolvedValue(result(200))
  disposers.push(render(() => <AppProvider queryClient={client} />, document.createElement("div")))
  const root = mountCard(client)
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  settings.appearance.fontSize = 18
  update()
  await Promise.resolve()
  expect(mocks.readSnapshot).toHaveBeenCalledOnce()
  const sameSnapshot = result(200)
  mocks.readSnapshot.mockResolvedValue({
    ...sameSnapshot,
    content: { ...sameSnapshot.content!, items: [], blockedCount: 1 },
  })
  settings.general.blockRules = [{ scope: "all", field: "title", text: "Item 200" }]
  update()
  await vi.waitFor(() => expect(root.textContent).toBe("Loading"))
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(2)
  mocks.readSnapshot.mockResolvedValue(sameSnapshot)
  settings.general.blockRules = []
  update()
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  expect(mocks.load).toHaveBeenCalledOnce()
})

it("retains offscreen content without refreshing invalidated queries until re-entry", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [active, setActive] = createSignal(false)
  setLiveCardResult(client, result(100))
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockResolvedValue(result(200))
  const root = mountCard(client, active)
  const output = root.querySelector("output")
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  await client.invalidateQueries({ queryKey: ["card", "card"] })
  expect(mocks.load).not.toHaveBeenCalled()
  expect(mocks.readSnapshot).not.toHaveBeenCalled()
  expect(root.textContent).toBe("Item 100")
  setActive(true)
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  expect(mocks.load).toHaveBeenCalledOnce()
  setActive(false)
  flush()
  await client.invalidateQueries({ queryKey: ["card", "card"] })
  expect(mocks.load).toHaveBeenCalledOnce()
  expect(root.querySelector("output")).toBe(output)
  expect(root.textContent).toBe("Item 200")
})

it("keeps hidden-document content readable and resumes refreshing on visibility", async () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  setLiveCardResult(client, result(100))
  mocks.readSnapshot.mockResolvedValue(result(100))
  mocks.load.mockResolvedValue(result(200))
  const root = mountCard(client)
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  await client.invalidateQueries({ queryKey: ["card", "card"] })
  expect(mocks.load).not.toHaveBeenCalled()
  visibility.mockReturnValue("visible")
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.waitFor(() => expect(root.textContent).toBe("Item 200"))
  expect(mocks.load).toHaveBeenCalledOnce()
})

it("cancels a saved card's previous request when its inputs change under the same key", async () => {
  const client = new QueryClient()
  const [params, setParams] = createSignal({ user: "alice" })
  const first = Promise.withResolvers<LiveCardReadResult>()
  const next = Promise.withResolvers<LiveCardReadResult>()
  mocks.readSnapshot.mockResolvedValueOnce(result(100)).mockResolvedValue({ ...result(200), content: null })
  mocks.load.mockReturnValueOnce(first.promise).mockReturnValueOnce(next.promise)
  const root = mountCard(client, () => true, params)
  await vi.waitFor(() => expect(root.textContent).toBe("Item 100"))
  const signal = mocks.load.mock.calls[0]![1].signal as AbortSignal
  setParams({ user: "bob" })
  await vi.waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2))
  expect(signal.aborted).toBe(true)
  first.resolve(result(400))
  await first.promise
  expect(root.textContent).toBe("Item 100")
  next.resolve({ ...result(300), inputKey: getLiveCardInputKey({ feedId: feed.id, patch: { params: params() } }) })
  await vi.waitFor(() => expect(root.textContent).toBe("Item 300"))
  expect(client.getQueryCache().getAll().map(query => query.queryKey)).toEqual([["card", "card"]])
})
