/** @jest-environment happy-dom */
import type { ApplicationData, BoardLayer } from "@newsnext/sdk/models"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, createStore, flush } from "solid-js"
import { afterEach, expect, it, onTestFinished, vi } from "bun:test"
import { useCardDragFeature } from "@/components/header/title-island/card-drag"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { daemonEvents } from "@/lib/daemon"
import { getLiveCardInputKey } from "@/lib/feed/live-card-presentation"
import { createApplicationDataFixture } from "@/test/application-data"
import { BoardView } from "./index"

const probe = vi.hoisted(() => ({
  state: vi.fn(),
  catalog: vi.fn(),
  readCard: vi.fn(),
  readWidget: vi.fn(),
  loadCard: vi.fn(),
  loadWidget: vi.fn(),
  configureWidget: vi.fn(),
  resize: vi.fn(),
  remove: vi.fn(),
  move: vi.fn(),
  definition: vi.fn(),
  configureCard: vi.fn(),
  resetParams: vi.fn(),
  resetMetadata: vi.fn(),
}))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/store/daemon-state", () => ({ applicationState: probe.state }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key, locale: "en" }) }))
vi.mock("@/hooks/use-in-view", () => ({ useInView: () => ({ visible: true, retained: true, initiallyVisible: true }) }))
vi.mock("@/store/read-items", () => ({ useItemRead: () => ({ read: () => false, mark: vi.fn() }), useMarkItemRead: () => vi.fn() }))
vi.mock("@/components/card-shell/feed-icon", () => ({
  FeedIcon: (props: { title: string, icon?: string, badge?: string, appOwnedIcon?: boolean }) => (
    <span data-icon-title={props.title} data-icon={props.icon} data-badge={props.badge} data-owned={String(props.appOwnedIcon)} />
  ),
}))
vi.mock("@/lib/actions", () => ({ actions: {
  daemon: { getStatus: async () => ({ state: "connected", widgetServerOrigin: "http://127.0.0.1:2333" }), getWidgets: probe.catalog },
  feed: { get: probe.definition },
  liveCard: {
    readSummaries: async () => [],
    readSnapshot: probe.readCard,
    load: probe.loadCard,
    configure: probe.configureCard,
    resetParams: probe.resetParams,
    resetMetadata: probe.resetMetadata,
  },
  liveWidget: { readSnapshot: probe.readWidget, load: probe.loadWidget, configure: probe.configureWidget, resize: probe.resize, delete: probe.remove, move: probe.move },
} }))

// The Solid test loader stubs CSS imports. Exercise the Board rules without loading external styles.
const styles = (await Bun.file(new URL("../../styles/index.css", import.meta.url)).text()).replace(/^@import .+$/gm, "")
const manifest = {
  id: "notes", title: "Notes", color: "blue", width: 2, height: 2, minWidth: 2, minHeight: 1,
  hasData: true, hasView: true, usesBoard: true, dataFiles: ["data.js"], dataRevision: "1", viewRevision: "1",
  on: {}, view: { preset: "live-card" },
  params: {
    owner: { type: "text", title: "Owner", default: "alice" },
    tags: { type: "multiselect", title: "Tags", default: [], values: [{ label: "Travel", value: "travel" }] },
    watched: { type: "liveCards", title: "Watched", default: { type: "board" } },
  },
}
const positionKey = (layer: BoardLayer) => `newsnext:board-scroll:${JSON.stringify(["board", layer])}`
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  sessionStorage.clear()
  localStorage.clear()
})
const storedCard = {
  feedId: "test:feed", source: { title: "Feed", color: "blue" as const },
  historyScopeId: "history", patch: { params: { owner: "bob" } }, createdAt: 1,
}
const feed = { id: storedCard.feedId, version: 1, source: storedCard.source, metadata: {}, network: [], params: { owner: manifest.params.owner } }
function DragIsland() {
  const feature = useCardDragFeature(vi.fn())
  return <>{feature()?.content}</>
}
function mountBoard(initial: BoardLayer, empty = false) {
  const fixture = createApplicationDataFixture()
  fixture.boards.board!.nowLayer.liveCards = ["shared"]
  fixture.liveCards.shared = structuredClone(storedCard)
  function addWidget(data: ApplicationData) {
    data.boards.board!.nextLayer.liveWidgets = ["shared"]
    data.liveWidgets.shared = { widgetId: "notes", layout: { width: 4, height: 2 }, createdAt: 1, patch: { params: { owner: "bob", tags: ["travel"] } } }
  }
  if (!empty) addWidget(fixture)
  const [data, setData] = createStore(fixture)
  const settings = createDefaultPersistedSettings()
  settings.appearance.rememberBoardScrollPosition = true
  settings.shortcuts.toggleNextLayer = "Mod+J"
  probe.state.mockReturnValue({ data, settings })
  probe.readCard.mockReturnValue(Promise.withResolvers<never>().promise)
  probe.loadCard.mockReturnValue(Promise.withResolvers<never>().promise)
  probe.readWidget.mockReturnValue(Promise.withResolvers<never>().promise)
  probe.catalog.mockResolvedValue([manifest])
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = document.createElement("div")
  root.style.overflowY = "auto"
  const style = document.createElement("style")
  // The Island's board strip uses Tailwind's overflow utility, absent without the CSS build.
  style.textContent = `${styles}\n.overflow-auto { overflow-x: auto; overflow-y: auto; }`
  document.body.append(style, root)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 500))
  const [layer, setLayer] = createSignal<BoardLayer>(initial)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <ScrollProgressContext value={{ rootScrollContainer: root, rootScrollContainerRef: { current: root } }}>
        <ItemPreviewProvider>
          <DragIsland />
          <BoardView boardId="board" layer={layer()} />
        </ItemPreviewProvider>
      </ScrollProgressContext>
    </QueryClientProvider>
  ), root)
  onTestFinished(() => {
    dispose()
    client.clear()
    root.remove()
    style.remove()
  })
  const active = () => root.querySelector<HTMLElement>("[data-active-layer]")!
  const row = () => active().querySelector<HTMLElement>(".board-scroll-row")!
  const slot = () => active().querySelector<HTMLElement>("[data-board-item-id=shared]")!
  return { root, active, row, slot, setLayer, setData, addWidget: () => setData(addWidget) }
}

it("starts a cold Widget entrance on its slot after restoration, then switches to Now while both snapshots are pending", async () => {
  const catalog = Promise.withResolvers<typeof manifest[]>()
  probe.catalog.mockReturnValueOnce(catalog.promise)
  sessionStorage.setItem(positionKey("next"), "[50,80]")
  sessionStorage.setItem(positionKey("now"), "[10,30]")
  const { root, active, row, slot, setLayer } = mountBoard("next")
  await vi.waitFor(() => expect(probe.catalog).toHaveBeenCalledOnce())
  expect(active().dataset.cardTransitionState).toBe("pending")
  expect(probe.readWidget).not.toHaveBeenCalled()
  catalog.resolve([manifest])
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entering"))
  expect(getComputedStyle(row()).overflowX).toBe("auto")
  expect([row().scrollLeft, root.scrollTop]).toEqual([50, 80])
  expect(slot().closest("[data-board-id]")?.getAttribute("data-board-id")).toBe("board")
  expect(slot().dataset.boardKind).toBe("widget")
  const widget = slot()
  const motion = widget.querySelector("[data-board-transition]")!.getAnimations()[0]!
  expect(motion).toBeDefined()
  expect(active().getAnimations()).toHaveLength(0)
  expect(widget.querySelector(".widget-resize-handle")).toBeNull()
  expect(probe.readWidget).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "shared" }, { signal: expect.any(AbortSignal) })
  motion.finish()
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entered"))
  expect(widget.querySelector(".widget-resize-handle")).not.toBeNull()
  setLayer("now")
  await vi.waitFor(() => expect(slot()?.dataset.boardKind).toBe("card"))
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entering"))
  expect([row().scrollLeft, root.scrollTop]).toEqual([10, 30])
  expect(widget.closest("[data-card-transition-state=exiting]")).not.toBeNull()
  expect(getComputedStyle(widget.closest(".board-scroll-row")!).overflowX).toBe("auto")
  expect(widget.querySelector(".widget-resize-handle")).toBeNull()
  expect(probe.readCard).toHaveBeenCalledOnce()
  const leaving = widget.querySelector("[data-board-transition]")!.getAnimations()[0]!
  const arriving = slot().querySelector("[data-board-transition]")!.getAnimations()[0]!
  expect(arriving.startTime).toBe(leaving.startTime)
  arriving.finish()
  leaving.finish()
  await vi.waitFor(() => expect(root.querySelectorAll("[data-card-transition-state]")).toHaveLength(1))
  expect(active().dataset.cardTransitionState).toBe("entered")
  expect(root.querySelector("[data-card-scroll-locked]")).toBeNull()
})

it("remembers the horizontal position after adding the first Widget to an empty layer", async () => {
  const { active, row, addWidget, slot, setData } = mountBoard("next", true)
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entering"))
  active().getAnimations()[0]!.finish()
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entered"))
  const viewport = row()
  expect(viewport).not.toBeNull()
  addWidget()
  flush()
  expect(row()).toBe(viewport)
  expect(slot().style.width).toBe("824px")
  const first = slot()
  setData((draft) => {
    draft.boards.board!.nextLayer.liveWidgets = []
    delete draft.liveWidgets.shared
  })
  flush()
  expect(row()).toBe(viewport)
  expect(row().textContent).toContain("noLocalWidgets")
  addWidget()
  flush()
  expect(slot()).not.toBe(first)
  expect(row()).toBe(viewport)
  row().scrollLeft = 410
  row().dispatchEvent(new Event("scroll"))
  window.dispatchEvent(new Event("pagehide"))
  expect(sessionStorage.getItem(positionKey("next"))).toBe("[410,0]")
})

async function enterBoard(layer: BoardLayer) {
  const board = mountBoard(layer)
  const { active, slot } = board
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entering"))
  slot().querySelector("[data-board-transition]")!.getAnimations()[0]!.finish()
  await vi.waitFor(() => expect(active().dataset.cardTransitionState).toBe("entered"))
  return board
}

it("cancels an in-progress resize on disconnect and restores both drag and resize after reconnect", async () => {
  const { slot, active } = await enterBoard("next")
  const widget = slot()
  const draggable = () => widget.querySelector("[data-card-header]")!.getAttribute("role") === "group"
  const handles = () => widget.querySelectorAll(".widget-resize-handle")
  const heightHandle = () => widget.querySelector<HTMLButtonElement>(".widget-resize-height")!
  const handle = heightHandle()
  const pointer = (type: string, clientY: number) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 3, button: 0, clientY }))
  const grow = (button: HTMLButtonElement) => button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  expect(draggable()).toBe(true)
  expect(handles()).toHaveLength(3)
  pointer("pointerdown", 0)
  pointer("pointermove", 200)
  flush()
  expect(widget.style.height).toBe("700px")
  daemonEvents.dispatchEvent(new Event("disconnected"))
  await vi.waitFor(() => expect(widget.textContent).toContain("serviceNotRunning"))
  expect(draggable()).toBe(false)
  expect(handles()).toHaveLength(0)
  expect(widget.style.height).toBe("500px")
  pointer("pointerup", 200)
  grow(handle)
  flush()
  expect(probe.resize).not.toHaveBeenCalled()
  daemonEvents.dispatchEvent(new Event("daemon.statusChanged"))
  await vi.waitFor(() => expect(handles()).toHaveLength(3))
  expect(draggable()).toBe(true)
  expect(active().dataset.cardTransitionState).toBe("entered")
  expect(slot()).toBe(widget)
  grow(heightHandle())
  flush()
  expect(probe.resize).toHaveBeenCalledExactlyOnceWith({ boardId: "board", liveWidgetId: "shared", width: undefined, height: 3 })
})

it.each([
  ["trash", "connected"],
  ["trash", "disconnected"],
  ["trash", "reconnected"],
  ["board", "connected"],
  ["board", "reconnected"],
  ["board", "departed"],
])("only accepts an uninterrupted Widget drag to %s (%s)", async (destination, status) => {
  const { slot, setData, setLayer } = await enterBoard("next")
  if (destination === "board") {
    setData((draft) => {
      draft.boards.other = createApplicationDataFixture({ boardId: "other" }).boards.other!
      draft.boardOrder.push("other")
    })
    flush()
  }
  const header = slot().querySelector<HTMLElement>("[data-card-header]")!
  const source = header.closest<HTMLElement>("[draggable=true]")!
  expect(source).not.toBeNull()
  vi.spyOn(document, "elementFromPoint").mockReturnValue(header)
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [header] })
  onTestFinished(() => {
    Reflect.deleteProperty(document, "elementsFromPoint")
  })
  const dataTransfer = { types: [], setData: vi.fn(), setDragImage: vi.fn() }
  const drag = (el: HTMLElement, type: string) => {
    el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 55, clientY: 65 }), { dataTransfer }))
    flush()
  }
  drag(source, "dragstart")
  const selector = destination === "board" ? "[data-board-folder=other]" : "[data-card-trash]"
  await vi.waitFor(() => expect(document.querySelector(selector)).not.toBeNull())
  const target = document.querySelector<HTMLElement>(selector)!
  const preview = document.querySelector<HTMLElement>("[data-card-drag-preview]")!
  expect(preview).not.toBeNull()
  drag(target, "dragover")
  await vi.waitFor(() => expect(target.hasAttribute("data-over")).toBe(true))
  if (status !== "connected") {
    if (status === "departed") {
      setLayer("now")
    } else {
      daemonEvents.dispatchEvent(new Event("disconnected"))
      await vi.waitFor(() => expect(slot().textContent).toContain("serviceNotRunning"))
    }
    await vi.waitFor(() => expect(source.getAttribute("draggable")).not.toBe("true"))
    expect(target.isConnected).toBe(false)
    expect(preview.isConnected).toBe(false)
    if (status === "reconnected") {
      daemonEvents.dispatchEvent(new Event("daemon.statusChanged"))
      await vi.waitFor(() => expect(source.getAttribute("draggable")).toBe("true"))
    }
  }
  // A native drop can still arrive for the last hovered target after it unmounts.
  drag(target.isConnected ? target : document.body, "drop")
  drag(source, "dragend")
  preview.getAnimations().forEach(animation => animation.finish())
  await vi.waitFor(() => expect(target.isConnected).toBe(false))
  expect(preview.isConnected).toBe(false)
  if (status === "connected" && destination === "trash")
    expect(probe.remove).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "shared" })
  else expect(probe.remove).not.toHaveBeenCalled()
  if (status === "connected" && destination === "board")
    expect(probe.move).toHaveBeenCalledExactlyOnceWith({ boardId: "other", liveWidgetId: "shared" })
  else expect(probe.move).not.toHaveBeenCalled()
})

it("uses the same Widget display overrides in the header and a news item's detail preview", async () => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(460)
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(460)
  probe.readWidget.mockResolvedValueOnce({
    data: { items: [{ position: 1, value: { title: ["Story"], url: "https://example.com/1" } }] }, errors: [], refreshedAt: 1000,
  })
  const { slot, setData } = await enterBoard("next")
  await vi.waitFor(() => expect(slot().querySelector("[data-news-item]")).not.toBeNull())
  const row = slot().querySelector<HTMLElement>("[data-news-item]")!
  const metadata = { title: "Custom", icon: "https://example.org/icon.png", badge: "https://example.org/badge.png" }
  setData((draft) => {
    draft.liveWidgets.shared!.patch!.metadata = metadata
  })
  flush()
  expect(slot().querySelector("[data-news-item]")).toBe(row)
  const expected = { iconTitle: metadata.title, icon: metadata.icon, badge: metadata.badge, owned: "false" }
  expect(slot().querySelector<HTMLElement>("[data-card-header] [data-icon-title]")!.dataset).toMatchObject(expected)
  row.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
  flush()
  const detail = () => document.querySelector<HTMLElement>("[role=dialog] [data-icon-title]")
  await vi.waitFor(() => expect(detail()?.dataset).toMatchObject(expected))
  const preview = detail()
  setData((draft) => {
    delete draft.liveWidgets.shared!.patch!.metadata
  })
  flush()
  expect(detail()).toBe(preview)
  expect(detail()?.dataset.iconTitle).toBe("Notes")
  expect(detail()?.dataset.icon).toBeUndefined()
  expect(detail()?.dataset.badge).toBeUndefined()
  expect(probe.readWidget).toHaveBeenCalledOnce()
})

async function openBack(layer: BoardLayer) {
  const { slot, setData } = await enterBoard(layer)
  const button = (name: string) => slot().querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
  expect(button("moveCardToBoard")).toBeNull()
  expect(slot().querySelector("[data-card-header] button[aria-label=refresh]")).toBeNull()
  button(layer === "next" ? "widgetDetails" : "showLiveCardDetails")!.click()
  flush()
  const action = (name: string) => Array.from(slot().querySelectorAll("button")).find(el => el.textContent === name)!
  return { slot, setData, button, action }
}

it.each(["now", "next"] as const)("refreshes the saved %s item from its back without dropping cached content", async (layer) => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(460)
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(460)
  const cachedAt = 1700000000000
  const updatedAt = cachedAt + 60_000
  function result(title: string, revision: number, fetchedAt = cachedAt) {
    const items = [{ position: 1, value: { title: [title], url: "https://example.com/1" } }]
    if (layer === "next") return { data: { items }, errors: [], refreshedAt: fetchedAt }
    return {
      cardId: "shared", inputKey: getLiveCardInputKey(storedCard), revision,
      definitionStatus: "available", feed, metadata: { title: ["Saved"] },
      content: { params: storedCard.patch.params, feedVersion: 1, kind: "list", items, fetchedAt },
    }
  }
  const read = layer === "now" ? probe.readCard : probe.readWidget
  const load = layer === "now" ? probe.loadCard : probe.loadWidget
  probe.definition.mockResolvedValue(feed)
  read.mockResolvedValueOnce(result("Cached story", 1))
  if (layer === "now") load.mockResolvedValueOnce(result("Cached story", 2))
  const { slot, button } = await openBack(layer)
  const refresh = button("refresh")!
  expect(slot().querySelector("[data-card-header] button[aria-label=refresh]")).toBeNull()
  expect(refresh.closest("[data-reverse] footer")).not.toBeNull()
  expect(refresh.nextElementSibling?.querySelector("code")?.textContent).toBe(layer === "now" ? "test:feed::shared" : "notes::shared")
  await vi.waitFor(() => expect(refresh.disabled).toBe(false))
  expect(load).toHaveBeenCalledTimes(layer === "now" ? 1 : 0)
  const time = () => refresh.querySelector("time")
  const error = () => slot().querySelector("[data-reverse] footer [role=alert]")
  expect(refresh.textContent).toBe(new Date(cachedAt).toLocaleString("en", { dateStyle: "short", timeStyle: "medium" }))
  expect(refresh.getAttribute("aria-describedby")).toBe(time()!.id)
  expect(slot().textContent).not.toContain("data.js")
  load.mockRejectedValueOnce(new Error("Offline"))
  time()!.click()
  await vi.waitFor(() => expect(error()?.textContent).toBe(layer === "now" ? "refreshFeedFailedWithError" : "Offline"))
  expect(time()?.getAttribute("datetime")).toBe(new Date(cachedAt).toISOString())
  read.mockResolvedValueOnce(result("Cached story", 2))
  const pending = Promise.withResolvers<ReturnType<typeof result>>()
  load.mockClear().mockReturnValueOnce(pending.promise)
  refresh.click()
  await vi.waitFor(() => expect(refresh.disabled).toBe(true))
  expect(refresh.getAttribute("aria-busy")).toBe("true")
  expect(refresh.querySelector("svg")?.classList.contains("motion-safe:animate-spin")).toBe(true)
  expect(slot().textContent).toContain("Cached story")
  expect(time()?.getAttribute("datetime")).toBe(new Date(cachedAt).toISOString())
  refresh.click()
  expect(load).toHaveBeenCalledExactlyOnceWith(
    layer === "now" ? { cardId: "shared" } : { liveWidgetId: "shared", trigger: "manual" },
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  )
  pending.resolve(result("New story", 3, updatedAt))
  await vi.waitFor(() => expect(refresh.disabled).toBe(false))
  expect(refresh.closest("[data-reverse]")?.getAttribute("aria-hidden")).toBe("false")
  expect(refresh.querySelector("svg")?.classList.contains("motion-safe:animate-spin")).toBe(false)
  expect(slot().textContent).toContain("New story")
  expect(time()?.getAttribute("datetime")).toBe(new Date(updatedAt).toISOString())
  expect(error()).toBeNull()
})

it("allows a first manual refresh before the Widget has a saved result", async () => {
  probe.readWidget.mockResolvedValueOnce(null)
  probe.loadWidget.mockResolvedValueOnce({ data: { items: [] }, errors: [], refreshedAt: 1700000000000 })
  const { button } = await openBack("next")
  const refresh = button("refresh")!
  expect(refresh.textContent).toBe("refresh")
  expect(refresh.querySelector("time")).toBeNull()
  refresh.click()
  await vi.waitFor(() => expect(refresh.querySelector("time")).not.toBeNull())
})

it("omits refresh and data details for a view-only Widget", async () => {
  vi.spyOn(HTMLIFrameElement.prototype, "setAttribute").mockImplementation(function (this: HTMLIFrameElement, name, value) {
    if (name === "src") this.srcdoc = "<!doctype html>"
    else Element.prototype.setAttribute.call(this, name, value)
  })
  probe.catalog.mockResolvedValueOnce([{ ...manifest, hasData: false, view: undefined, url: "http://127.0.0.1:2333/widgets/notes/index.html" }])
  const { slot, button } = await openBack("next")
  expect(button("widgetFront")).not.toBeNull()
  expect(button("refresh")).toBeNull()
  expect(slot().querySelector("[data-reverse] time, [data-reverse] details")).toBeNull()
  expect(slot().querySelector("[data-reverse]")?.textContent).toContain("Notes")
  expect(button("copyWidgetId notes::shared")).not.toBeNull()
  expect(probe.readWidget).not.toHaveBeenCalled()
})

it.each([null, 1700000000000])("keeps the saved time (%s) without offering refresh for a missing Feed", async (fetchedAt) => {
  probe.readCard.mockResolvedValueOnce({
    cardId: "shared", inputKey: getLiveCardInputKey(storedCard), revision: 1,
    definitionStatus: "missing", feed: null,
    content: fetchedAt === null ? null : { fetchedAt, feedVersion: 1, params: storedCard.patch.params, kind: "list", items: [] },
  })
  const { slot, button } = await openBack("now")
  expect(button("showLiveCardFront")).not.toBeNull()
  expect(slot().querySelector("[data-reverse] button[aria-label=refresh]")).toBeNull()
  const time = slot().querySelector("[data-reverse] footer time")
  expect(time?.getAttribute("datetime")).toBe(fetchedAt === null ? undefined : new Date(fetchedAt).toISOString())
  expect(probe.loadCard).not.toHaveBeenCalled()
})

it("rolls back a rejected Widget card selection and saves only that field on retry", async () => {
  const { slot, setData } = await openBack("next")
  const [all, feed] = slot().querySelectorAll<HTMLInputElement>("input[type=checkbox]")
  const pending = Promise.withResolvers<void>()
  probe.configureWidget.mockReturnValueOnce(pending.promise)
  expect(all!.checked).toBe(true)
  feed!.click()
  flush()
  expect(feed!.closest("fieldset")!.disabled).toBe(true)
  expect(all!.checked).toBe(false)
  expect(feed!.checked).toBe(false)
  pending.reject(new Error("Could not save selection"))
  await vi.waitFor(() => expect(slot().querySelector("[role=alert]")?.textContent).toBe("Could not save selection"))
  expect(all!.checked).toBe(true)
  expect(feed!.checked).toBe(true)
  expect(feed!.closest("fieldset")!.disabled).toBe(false)
  probe.configureWidget.mockImplementationOnce(async () => setData((draft) => {
    draft.liveWidgets.shared!.patch!.params!.watched = { type: "cards", cardIds: [] }
  }))
  all!.click()
  await vi.waitFor(() => expect(slot().querySelector("[role=alert]")).toBeNull())
  expect(probe.configureWidget).toHaveBeenLastCalledWith({ liveWidgetId: "shared", patch: { params: { watched: { type: "cards", cardIds: [] } } } })
  expect(all!.checked).toBe(false)
  expect(feed!.checked).toBe(false)
})

it("retains a Widget parameter edit across flips, selection changes and failed saves, then resets only ordinary values", async () => {
  const { slot, setData, button, action } = await openBack("next")
  const owner = () => slot().querySelector<HTMLInputElement>("input[aria-label=Owner]")!
  expect(button("moveCardToBoard")?.textContent).toBe("My Board")
  expect(button("removeLiveWidget")).not.toBeNull()
  expect(button("copyWidgetId notes::shared")).not.toBeNull()
  button("editParameters")!.click()
  flush()
  const input = owner()
  expect(input.value).toBe("bob")
  input.value = "carol"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  flush()
  expect(probe.configureWidget).not.toHaveBeenCalled()
  expect(probe.readWidget).toHaveBeenCalledOnce()
  button("widgetFront")!.click()
  flush()
  setData((draft) => {
    draft.liveWidgets.shared!.patch!.params!.watched = { type: "cards", cardIds: [] }
  })
  flush()
  button("widgetDetails")!.click()
  flush()
  expect(owner()).toBe(input)
  expect(input.value).toBe("carol")
  probe.configureWidget.mockRejectedValueOnce(new Error("Failed to save"))
  action("save").click()
  await vi.waitFor(() => expect(slot().querySelector("[role=alert]")?.textContent).toBe("Failed to save"))
  expect(probe.configureWidget).toHaveBeenCalledWith({ liveWidgetId: "shared", patch: { params: { owner: "carol", tags: ["travel"] } } })
  expect(input.value).toBe("carol")
  action("cancel").click()
  flush()
  button("editParameters")!.click()
  flush()
  expect(owner().value).toBe("bob")
  expect(slot().querySelector("[role=alert]")).toBeNull()
  action("reset").click()
  await vi.waitFor(() => expect(button("editParameters")).not.toBeNull())
  expect(probe.configureWidget).toHaveBeenLastCalledWith({ liveWidgetId: "shared", patch: { params: { owner: null, tags: null } } })
})

it("keeps a saved LiveCard's parameter and metadata actions separate from the same-ID Widget", async () => {
  probe.definition.mockResolvedValue(feed)
  probe.readCard.mockResolvedValueOnce({
    cardId: "shared", inputKey: getLiveCardInputKey(storedCard), revision: 1,
    definitionStatus: "available", feed, metadata: { title: ["Saved"] }, content: null,
  })
  const { slot, button, action } = await openBack("now")
  await vi.waitFor(() => expect(button("editParameters")).not.toBeNull())
  expect(button("moveCardToBoard")?.textContent).toBe("My Board")
  expect(button("deleteLiveCard")).not.toBeNull()
  expect(button("copyCardId test:feed::shared")).not.toBeNull()
  const edit = async (section: string, label: string, value: string) => {
    button(section)!.click()
    flush()
    const input = slot().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    flush()
    action("save").click()
    await vi.waitFor(() => expect(button(section)).not.toBeNull())
    button(section)!.click()
    flush()
    action("reset").click()
    await vi.waitFor(() => expect(button(section)).not.toBeNull())
  }
  await edit("editParameters", "Owner", "carol")
  expect(probe.configureCard).toHaveBeenLastCalledWith({ cardId: "shared", patch: { params: { owner: "carol" } } })
  expect(probe.resetParams).toHaveBeenCalledExactlyOnceWith({ cardId: "shared" })
  await edit("editMetadata", "title", "Daily")
  expect(probe.configureCard).toHaveBeenLastCalledWith({ cardId: "shared", patch: { metadata: { title: ["Daily"] } } })
  expect(probe.resetMetadata).toHaveBeenCalledExactlyOnceWith({ cardId: "shared" })
  expect(probe.configureWidget).not.toHaveBeenCalled()
})
