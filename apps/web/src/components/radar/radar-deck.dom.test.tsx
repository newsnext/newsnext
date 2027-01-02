/** @jest-environment happy-dom */
import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { beforeEach, expect, it, vi } from "bun:test"
import { actions } from "@/lib/actions"
import { RadarDeck } from "./radar-deck"
import { RadarDeckView } from "./radar-deck-view"

vi.mock("@/components/live-card", () => ({ LiveCard: () => <div>Preview</div> }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/store/settings", () => ({ recentBoardId: () => "board" }))
vi.mock("@/store/board", () => ({ boards: () => [{ id: "board", name: "Reading", color: "blue", nowLayer: { liveCards: [] } }] }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { create: vi.fn() } } }))
const createLiveCard = actions.liveCard.create

const suggestion: ResolvedRadarSuggestion = {
  id: "rss:example",
  ruleId: "rss-subscription",
  kind: "rss",
  feedId: "rss:feed",
  patch: { params: { url: "https://example.com/rss" } },
  feed: { id: "rss:feed", version: 1, source: { title: "RSS", color: "orange" }, metadata: {}, network: [] },
}
const created: Awaited<ReturnType<typeof createLiveCard>> = {
  id: "card",
  boardId: "board",
  historyScopeId: "daemon",
  feedId: "rss:feed",
  source: suggestion.feed.source,
  createdAt: 1,
}

async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}

beforeEach(() => vi.clearAllMocks())

function dragCard(root: HTMLElement, end: "drop" | "miss" | "cancel" = "drop") {
  const handle = root.querySelector<HTMLElement>("[data-radar-active]")!.firstElementChild!
  const board = root.querySelector<HTMLElement>("[data-board-folder]")!
  root.querySelector<HTMLElement>("[data-folder-scroll]")!.getBoundingClientRect = board.getBoundingClientRect = () => new DOMRect(100, 10, 200, 40)
  const send = (type: string, x: number, y: number) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y }))
  send("pointerdown", 200, 90)
  send("pointermove", 200, 30)
  if (end === "miss") send("pointermove", 340, 30)
  send(end === "cancel" ? "pointercancel" : "pointerup", end === "miss" ? 340 : 200, 30)
}

it("fits four full folders and scrolls to a fifth Board during a drag", async () => {
  const boards = Array.from({ length: 5 }, (_, index) => ({ id: String(index), name: String(index), color: "blue" as const, total: 0, preview: [] }))
  const root = document.createElement("div")
  document.body.append(root)
  const onCreate = vi.fn(async () => {})
  const dispose = render(() => <RadarDeckView suggestions={[suggestion]} boards={boards} onCreate={onCreate} onCreated={() => {}} Card={() => <div />} />, root)
  try {
    await settle()
    const strip = root.querySelector<HTMLElement>("[data-radar-strip]")!
    const scroll = strip.querySelector<HTMLElement>("[data-folder-scroll]")!
    const folders = [...scroll.querySelectorAll<HTMLElement>("[data-board-folder]")]
    const width = Number.parseFloat(folders[0]!.style.width)
    const step = width + 12
    const viewport = 4 * step - 12
    expect(strip.style.width).toBe(`${viewport + 24}px`)
    Object.defineProperties(scroll, { clientWidth: { value: viewport }, scrollWidth: { value: viewport + step } })
    scroll.getBoundingClientRect = () => new DOMRect(0, 0, viewport, 150)
    folders.forEach((folder, index) => {
      folder.getBoundingClientRect = () => new DOMRect(index * step - scroll.scrollLeft, 0, width, 150)
    })
    const handle = root.querySelector("[data-radar-active]")!.firstElementChild!
    const send = (type: string, clientY: number) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: viewport - 1, clientY }))
    // Start with the fifth folder just beyond the right edge.
    scroll.scrollLeft = 12
    send("pointerdown", 220)
    send("pointermove", 80)
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    flush()
    expect(folders[4]!.hasAttribute("data-over")).toBe(true)
    send("pointerup", 80)
    await settle()
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ boardId: "4" }))
  } finally {
    dispose()
    root.remove()
  }
})

it("dismisses only after saving and prevents duplicates", async () => {
  const saved = Promise.withResolvers<typeof created>()
  vi.mocked(createLiveCard).mockReturnValueOnce(saved.promise)
  const onCreated = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion]} onCreated={onCreated} />, root)
  try {
    await settle()
    expect(root.textContent).not.toContain("RSS")
    dragCard(root)
    dragCard(root)
    await settle()
    expect(createLiveCard).toHaveBeenCalledExactlyOnceWith({ boardId: "board", feedId: "rss:feed", params: { url: "https://example.com/rss" } })
    expect(onCreated).not.toHaveBeenCalled()
    saved.resolve(created)
    await settle()
    expect(onCreated).toHaveBeenCalledOnce()
    expect(root.querySelector("[data-radar-closing=created]")).not.toBeNull()
    await settle()
    expect(root.querySelector<HTMLElement>("[data-radar-deck]")!.inert).toBe(true)
    dragCard(root)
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
    dragCard(root)
    await settle()
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Save failed")
    expect(root.querySelector<HTMLElement>("[data-radar-deck]")!.inert).toBe(false)
    expect(onCreated).not.toHaveBeenCalled()
    dragCard(root)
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
    expect(root.querySelector("[data-radar-active]")).toBe(cards[1]!)
    expect(cards.map(card => (card.firstElementChild as HTMLElement).inert)).toEqual([true, false, true])
    expect(cards[0]!.getAttribute("aria-hidden")).toBe("true")
    cards[2]!.querySelector<HTMLButtonElement>("button")!.click()
    await settle()
    expect(root.querySelector("[data-radar-active]")).toBe(cards[2]!)
    expect(cards.map(card => (card.firstElementChild as HTMLElement).inert)).toEqual([true, true, false])
    dragCard(root)
    await settle()
    expect(createLiveCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { url: "https://example.com/2/rss" } }))
    expect(onCreated).toHaveBeenCalledOnce()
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
    const handle = root.querySelector("[data-radar-active]")!.firstElementChild as HTMLElement
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: start }))
    expect(handle.hasPointerCapture(1)).toBe(true)
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: end }))
    handle.dispatchEvent(new PointerEvent(event, { bubbles: true, pointerId: 1 }))
    await settle()
    expect(handle.hasPointerCapture(1)).toBe(false)
  }
  const selected = () => root.querySelector<HTMLElement>("[data-radar-active]")?.dataset.radarCard
  try {
    await settle()
    const deck = root.querySelector<HTMLElement>("[data-radar-deck]")!
    await swipe(200, 50, "pointercancel")
    expect(deck.hasAttribute("data-radar-opening")).toBe(true)
    expect(selected()).toBe(suggestion.id)
    await swipe(200, 50, "pointerup")
    expect(deck.hasAttribute("data-radar-opening")).toBe(false)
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

it("keeps a captured swipe isolated from other pointers", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion, { ...suggestion, id: "second" }]} onCreated={() => {}} />, root)
  try {
    await settle()
    const card = root.querySelector<HTMLElement>("[data-radar-active]")!
    const handle = card.firstElementChild as HTMLElement
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 200 }))
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 160 }))
    await settle()
    expect(card.style.transform).toContain("translate3d(-40px,")
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, button: 0, clientX: 300 }))
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, clientX: 0 }))
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 2 }))
    await settle()
    expect(root.querySelector("[data-radar-active]")).toBe(card)
    expect(card.style.transform).toContain("translate3d(-40px,")
    expect(handle.hasPointerCapture(1)).toBe(true)
    expect(handle.hasPointerCapture(2)).toBe(false)
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 50 }))
    handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }))
    await settle()
    expect(root.querySelector<HTMLElement>("[data-radar-active]")?.dataset.radarCard).toBe("second")
    expect(handle.hasPointerCapture(1)).toBe(false)
  } finally {
    dispose()
    root.remove()
  }
})

it("resets captured swipes on capture loss and selection changes", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion, { ...suggestion, id: "second" }]} onCreated={() => {}} />, root)
  try {
    await settle()
    const card = root.querySelector<HTMLElement>("[data-radar-active]")!
    const handle = card.firstElementChild as HTMLElement
    const startSwipe = () => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 200 }))
      handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 50 }))
    }
    startSwipe()
    handle.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId: 1 }))
    await settle()
    expect(root.querySelector("[data-radar-active]")).toBe(card)
    expect(card.style.transform).toContain("translate3d(0px,")
    expect(handle.hasPointerCapture(1)).toBe(false)
    startSwipe()
    expect(handle.hasPointerCapture(1)).toBe(true)
    root.querySelector<HTMLButtonElement>("button[aria-label='nextRadarSuggestion']")!.click()
    await settle()
    const selected = root.querySelector<HTMLElement>("[data-radar-active]")!
    expect(selected.dataset.radarCard).toBe("second")
    expect(selected.style.transform).toContain("translate3d(0px,")
    expect(handle.hasPointerCapture(1)).toBe(false)
  } finally {
    dispose()
    root.remove()
  }
})

it("leaves interactive descendants alone and releases capture on disposal", async () => {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion, { ...suggestion, id: "second" }]} onCreated={() => {}} />, root)
  let disposed = false
  try {
    await settle()
    const handle = root.querySelector("[data-radar-active]")!.firstElementChild as HTMLElement
    const button = document.createElement("button")
    handle.append(button)
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 200 }))
    expect(handle.hasPointerCapture(1)).toBe(false)
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 200 }))
    expect(handle.hasPointerCapture(1)).toBe(true)
    dispose()
    disposed = true
    expect(handle.hasPointerCapture(1)).toBe(false)
  } finally {
    if (!disposed)
      dispose()
    root.remove()
  }
})

it("only creates on release inside the destination, including for a single card", async () => {
  vi.mocked(createLiveCard).mockResolvedValueOnce(created)
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => <RadarDeck suggestions={[suggestion]} onCreated={() => {}} />, root)
  try {
    await settle()
    expect(root.querySelector("button[aria-label='createLiveCard']")).toBeNull()
    const card = root.querySelector<HTMLElement>("[data-radar-active]")!
    card.click()
    card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    dragCard(root, "miss")
    await settle()
    dragCard(root, "cancel")
    await settle()
    expect(createLiveCard).not.toHaveBeenCalled()
    expect(card.style.transform).toContain("scale(1)")
    dragCard(root)
    await settle()
    expect(createLiveCard).toHaveBeenCalledOnce()
  } finally {
    dispose()
    root.remove()
  }
})
