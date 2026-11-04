import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"
import { createLiveCard } from "@/store/board"
import { RadarDeck } from "./radar-deck"

const navigate = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => navigate }))
vi.mock("@/components/live-card", () => ({ LiveCard: () => <div>Preview</div> }))
vi.mock("@/components/common/board-select", () => ({ BoardSelect: () => <span>Board</span> }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/store/settings", () => ({ currentBoardId: () => "board" }))
vi.mock("@/store/board", () => ({ boards: () => [{ id: "board" }], createLiveCard: vi.fn() }))

const suggestion: ResolvedRadarSuggestion = {
  id: "rss:example",
  ruleId: "rss-subscription",
  kind: "rss",
  feedId: "rss:feed",
  patch: { params: { url: "https://example.com/rss" } },
  feed: { id: "rss:feed", version: 1, source: { title: "RSS", color: "orange" }, metadata: {}, capabilities: { network: ["*"], cookies: [] } },
}
const created: Awaited<ReturnType<typeof createLiveCard>> = {
  cardId: "card",
  liveCard: { cardId: "card", historyScopeId: "daemon", feedId: "rss:feed", source: suggestion.feed.source, patch: {}, createdAt: 1 },
}

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}

beforeEach(() => vi.clearAllMocks())

it("passes the saved card and preview to the creation animation and prevents duplicates", async () => {
  const saved = Promise.withResolvers<typeof created>()
  vi.mocked(createLiveCard).mockReturnValueOnce(saved.promise)
  const onCreated = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion]} onCreated={onCreated} />, root)
  try {
    await settle()
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "board" }, search: { layer: "now" } })
    const button = root.querySelector<HTMLButtonElement>("button[aria-label='createLiveCard']")!
    button.click()
    button.click()
    await settle()
    expect(createLiveCard).toHaveBeenCalledExactlyOnceWith({ boardId: "board", feedId: "rss:feed", initialMetadata: undefined, patch: { params: { url: "https://example.com/rss" } } })
    expect(onCreated).not.toHaveBeenCalled()
    saved.resolve(created)
    await settle()
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("card", "board", expect.any(HTMLElement))
    expect(button.disabled).toBe(true)
    button.click()
    expect(createLiveCard).toHaveBeenCalledOnce()
  } finally {
    dispose()
    root.remove()
  }
})

it("keeps creation errors open and permits retry", async () => {
  vi.mocked(createLiveCard).mockRejectedValueOnce(new Error("Save failed")).mockResolvedValueOnce(created)
  const onCreated = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion]} onCreated={onCreated} />, root)
  try {
    await settle()
    const button = root.querySelector<HTMLButtonElement>("button[aria-label='createLiveCard']")!
    button.click()
    await settle()
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Save failed")
    expect(button.disabled).toBe(false)
    expect(onCreated).not.toHaveBeenCalled()
    button.click()
    await settle()
    expect(createLiveCard).toHaveBeenCalledTimes(2)
    expect(onCreated).toHaveBeenCalledOnce()
  } finally {
    dispose()
    root.remove()
  }
})

it("keeps only front content interactive and creates a selected side card", async () => {
  vi.mocked(createLiveCard).mockResolvedValueOnce(created)
  const onCreated = vi.fn()
  const suggestions = [0, 1, 2].map(index => ({ ...suggestion, id: `rss:${index}`, patch: { params: { url: `https://example.com/${index}/rss` } } }))
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={suggestions} onCreated={onCreated} />, root)
  try {
    await settle()
    const cards = [...root.querySelectorAll<HTMLElement>("[data-radar-card]")]
    expect(cards.map(card => (card.firstElementChild as HTMLElement).inert)).toEqual([false, true, true])
    root.querySelector<HTMLButtonElement>("button[aria-label='nextRadarSuggestion']")!.click()
    await settle()
    expect(root.querySelector("[data-radar-active]")).toBe(cards[1])
    expect(cards.map(card => (card.firstElementChild as HTMLElement).inert)).toEqual([true, false, true])
    expect(cards[0]!.getAttribute("aria-hidden")).toBe("true")
    cards[2]!.querySelector<HTMLButtonElement>("button")!.click()
    await settle()
    expect(root.querySelector("[data-radar-active]")).toBe(cards[2])
    expect(cards.map(card => (card.firstElementChild as HTMLElement).inert)).toEqual([true, true, false])
    root.querySelector<HTMLButtonElement>("button[aria-label='createLiveCard']")!.click()
    await settle()
    expect(createLiveCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ patch: { params: { url: "https://example.com/2/rss" } } }))
    expect(onCreated).toHaveBeenCalledExactlyOnceWith("card", "board", cards[2])
  } finally {
    dispose()
    root.remove()
  }
})

it("cancels a swipe without changing selection and cycles completed swipes", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion, { ...suggestion, id: "second" }]} onCreated={() => {}} />, root)
  const swipe = async (start: number, end: number, event: "pointerup" | "pointercancel") => {
    root.querySelector("[data-radar-active]")!.firstElementChild!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: start }))
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: end }))
    window.dispatchEvent(new PointerEvent(event))
    await settle()
  }
  const selected = () => root.querySelector<HTMLElement>("[data-radar-active]")?.dataset.radarCard
  try {
    await settle()
    await swipe(200, 50, "pointercancel")
    expect(selected()).toBe(suggestion.id)
    await swipe(200, 50, "pointerup")
    expect(selected()).toBe("second")
    await swipe(200, 50, "pointerup")
    expect(selected()).toBe(suggestion.id)
    await swipe(50, 200, "pointerup")
    expect(selected()).toBe("second")
  } finally {
    dispose()
    root.remove()
  }
})
