/** @jest-environment happy-dom */
import type { ApplicationState } from "@newsnext/application/transport"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { daemonEvents } from "@/lib/daemon"
import { getLiveCardInputKey } from "@/lib/feed/live-card-presentation"
import { initializeDaemonState } from "@/store/daemon-state"
import { createApplicationDataFixture } from "@/test/application-data"
import { NowLayer } from "./index"

vi.mock(import("@/lib/daemon"), async importOriginal => ({ ...await importOriginal(), connectDaemonEvents: vi.fn() }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-in-view", () => ({ useInView: () => ({ visible: true, retained: true, initiallyVisible: true }) }))

afterEach(() => vi.unstubAllGlobals())

it("cancels the departing card's refresh and applies confirmed deletion before the daemon event", async () => {
  const data = createApplicationDataFixture()
  const card = { feedId: "example:feed", source: { title: "Example", color: "blue" as const }, historyScopeId: "history", patch: {}, createdAt: 1 }
  data.liveCards = { removed: card, retained: { ...card, createdAt: 2 } }
  data.boards.board!.nowLayer.liveCards = ["removed", "retained"]
  const initial: ApplicationState = { revision: 0, data, settings: createDefaultPersistedSettings() }
  const updated = structuredClone(initial)
  updated.revision++
  updated.data.boards.board!.nowLayer.liveCards = ["retained"]
  delete updated.data.liveCards.removed
  const snapshotRequested = Promise.withResolvers<void>()
  const pendingSnapshot = Promise.withResolvers<Response>()
  const refreshRequested = Promise.withResolvers<AbortSignal>()
  const rpc = vi.fn(async (_path: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as { method: string, params: { name?: string, input?: { cardId: string } } }
    if (request.method === "app.state")
      return Response.json({ result: initial })
    if (request.params.name === "liveCard.delete")
      return Response.json({ result: {}, state: updated })
    if (request.params.name === "liveCard.readSummaries")
      return Response.json({ result: [] })
    if (request.params.name === "liveCard.readSnapshot" && request.params.input?.cardId === "removed") {
      snapshotRequested.resolve()
      return pendingSnapshot.promise
    }
    if (request.params.name === "liveCard.load" && request.params.input?.cardId === "removed") {
      const signal = init.signal!
      refreshRequested.resolve(signal)
      return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))
    }
    return Response.json({ error: { message: "Feed unavailable in fixture" } }, { status: 400 })
  })
  vi.stubGlobal("fetch", rpc)
  await initializeDaemonState()

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [active, setActive] = createSignal(true)
  const [entered, setEntered] = createSignal(false)
  const onLayoutReady = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <ScrollProgressContext value={{ rootScrollContainer: null, rootScrollContainerRef: { current: null } }}>
        <NowLayer boardId="board" active={active()} entered={entered()} onLayoutReady={onLayoutReady} />
      </ScrollProgressContext>
    </QueryClientProvider>
  ), root)
  try {
    const flip = "[data-board-item-id=removed] button[aria-label=showLiveCardDetails]"
    await snapshotRequested.promise
    const reservedSlot = root.querySelector("[data-board-item-id=removed]")
    expect(reservedSlot?.querySelector("[data-board-transition]")).toBeTruthy()
    expect(onLayoutReady).toHaveBeenCalledOnce()
    expect(root.querySelector(flip)).toBeNull()
    pendingSnapshot.resolve(Response.json({ result: {
      cardId: "removed",
      inputKey: getLiveCardInputKey(card),
      revision: 1,
      definitionStatus: "available",
      feed: { id: card.feedId, version: 1, source: card.source },
      metadata: { title: ["Saved card"] },
      content: { fetchedAt: 1, feedVersion: 1, params: {}, kind: "list", items: [] },
    } }))
    await vi.waitFor(() => expect(root.querySelector(flip)).toBeTruthy())
    expect(root.querySelector("[data-board-item-id=removed]")).toBe(reservedSlot)
    const refreshSignal = await refreshRequested.promise
    const flipButton = root.querySelector<HTMLButtonElement>(flip)!
    const draggable = () => reservedSlot?.querySelector("[draggable=true]")
    expect(draggable()).toBeNull()
    setEntered(true)
    flush()
    expect(draggable()?.contains(flipButton)).toBe(true)
    setActive(false)
    setEntered(false)
    flush()
    expect(draggable()).toBeNull()
    expect(refreshSignal.aborted).toBe(true)
    expect(root.querySelector(flip)).toBe(flipButton)
    expect(reservedSlot?.textContent).toContain("Saved card")
    setActive(true)
    setEntered(true)
    flush()
    flipButton.click()
    const remove = "[data-board-item-id=removed] button[aria-label=deleteLiveCard]"
    await vi.waitFor(() => expect(root.querySelector(remove)).toBeTruthy())
    const button = root.querySelector<HTMLButtonElement>(remove)!
    expect(draggable()?.contains(button)).toBe(true)
    expect(reservedSlot?.querySelectorAll("[data-card-header][role=group]")).toHaveLength(1)
    const retained = root.querySelector("[data-board-item-id=retained]")
    button.click()
    await vi.waitFor(() => expect(button.dataset.confirmation).toBe("armed"))
    button.click()
    await vi.waitFor(() => expect(root.querySelector("[data-board-item-id=removed]")).toBeNull())
    daemonEvents.dispatchEvent(new CustomEvent("state", { detail: initial }))
    flush()
    expect(root.querySelector("[data-board-item-id=removed]")).toBeNull()
    expect(root.querySelector("[data-board-item-id=retained]")).toBe(retained)
    const requests = rpc.mock.calls.map(([, init]) => JSON.parse(String(init.body)) as { method: string, params: unknown })
    expect(requests.filter(request => request.method === "app.state")).toHaveLength(1)
    expect(requests).toContainEqual({ method: "app.action", params: { name: "liveCard.delete", input: { cardId: "removed" } } })

    // A Board can disappear before this Now layer is disposed by navigation.
    const replacement = { ...updated, revision: 2, data: createApplicationDataFixture({ boardId: "other" }) }
    daemonEvents.dispatchEvent(new CustomEvent("state", { detail: replacement }))
    flush()
    expect(root.querySelector("[data-board-item-id=retained]")).toBeNull()
    expect(root.textContent).toBe("")
  } finally {
    dispose()
    client.clear()
    root.remove()
  }
})
