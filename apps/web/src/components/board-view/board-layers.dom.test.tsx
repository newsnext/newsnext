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
  readSummaries: vi.fn(),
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
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key} ${options.count}`, locale: "en" }) }))
vi.mock("@/hooks/use-in-view", () => ({ useInView: () => ({ visible: true, retained: true, initiallyVisible: true }) }))
vi.mock("@/store/read-items", () => ({ useItemRead: () => ({ read: () => false, mark: vi.fn() }), useMarkItemRead: () => vi.fn() }))
vi.mock("@/components/card-shell/feed-icon", () => ({
  FeedIcon: (props: { title: string, icon?: string, badge?: string, appOwnedIcon?: boolean }) => (
    <span data-icon-title={props.title} data-icon={props.icon} data-badge={props.badge} data-owned={String(props.appOwnedIcon)} />
  ),
}))
vi.mock("@/lib/actions", () => ({ actions: {
  daemon: { getWidgets: probe.catalog },
  feed: { get: probe.definition },
  liveCard: {
    readSummaries: probe.readSummaries,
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
  id: "notes",
  title: "Notes",
  color: "blue",
  width: 2,
  height: 2,
  minWidth: 2,
  minHeight: 1,
  hasData: true,
  hasView: true,
  usesBoard: true,
  dataFiles: ["data.js"],
  dataRevision: "1",
  viewRevision: "1",
  on: {},
  view: { preset: "live-card" },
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
  feedId: "test:feed",
  source: { title: "Feed", color: "blue" as const },
  historyScopeId: "history",
  patch: { params: { owner: "bob" } },
  createdAt: 1,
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
  probe.readSummaries.mockResolvedValue([])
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
    data: { items: [{ position: 1, value: { title: ["Story"], url: "https://example.com/1" } }] },
    errors: [],
    refreshedAt: 1000,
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
      cardId: "shared",
      inputKey: getLiveCardInputKey(storedCard),
      revision,
      definitionStatus: "available",
      feed,
      metadata: { title: ["Saved"] },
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
  probe.catalog.mockResolvedValueOnce([{ ...manifest, hasData: false, view: undefined, url: "/widgets/notes/index.html" }])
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
    cardId: "shared",
    inputKey: getLiveCardInputKey(storedCard),
    revision: 1,
    definitionStatus: "missing",
    feed: null,
    content: fetchedAt === null ? null : { fetchedAt, feedVersion: 1, params: storedCard.patch.params, kind: "list", items: [] },
  })
  const { slot, button } = await openBack("now")
  expect(button("showLiveCardFront")).not.toBeNull()
  expect(slot().querySelector("[data-reverse] button[aria-label=refresh]")).toBeNull()
  const time = slot().querySelector("[data-reverse] footer time")
  expect(time?.getAttribute("datetime")).toBe(fetchedAt === null ? undefined : new Date(fetchedAt).toISOString())
  expect(probe.loadCard).not.toHaveBeenCalled()
})

function rssCard(host: string, ...title: string[]) {
  return {
    ...storedCard,
    feedId: "rss:feed",
    source: { title: "RSS", color: "orange" as const },
    patch: { params: { url: `https://${host}/rss?token=secret` }, metadata: title.length ? { title } : undefined },
  }
}

async function widgetPickerBoard(selected: string[] = [], other?: ApplicationData["liveCards"][string]) {
  const { slot, setData } = await openBack("next")
  setData((draft) => {
    if (selected.length) draft.liveWidgets.shared!.patch!.params!.watched = { type: "cards", cardIds: selected }
    if (!other) return
    draft.boardOrder.push("other")
    draft.boards.other = { ...draft.boards.board!, name: "Reading", nowLayer: { liveCards: ["daily"] }, nextLayer: { liveWidgets: [] } }
    draft.liveCards.daily = other
  })
  probe.configureWidget.mockImplementation(({ patch }) => setData((draft) => {
    draft.liveWidgets.shared!.patch!.params!.watched = patch.params.watched
  }))
  flush()
  return { setData, open: (mobile = false) => openCardPicker(slot(), other ? 2 : 1, mobile) }
}

async function openCardPicker(slot: HTMLElement, count: number, mobile: boolean) {
  const trigger = Array.from(slot.querySelectorAll<HTMLButtonElement>("button[aria-haspopup=dialog]")).find(button => button.textContent?.includes("Watched"))!
  trigger.click()
  const options = () => Array.from(document.querySelectorAll<HTMLElement>("[role=listbox][aria-multiselectable=true] [role=option]"))
  await vi.waitFor(() => expect(options()).toHaveLength(count))
  const dialog = document.querySelector<HTMLElement>("[role=dialog]")!
  const input = dialog.querySelector<HTMLInputElement>("input[aria-label=searchLiveCards]")!
  const follow = dialog.querySelector<HTMLButtonElement>("button[aria-pressed]")!
  const preview = dialog.querySelector<HTMLElement>("[data-slot=command-preview]")!
  await vi.waitFor(() => expect(preview.childElementCount).toBe(mobile ? 0 : 1))
  await vi.waitFor(() => expect(document.activeElement === (mobile ? dialog : input)).toBe(true))
  const search = (text: string) => {
    input.value = text
    input.dispatchEvent(new Event("input", { bubbles: true }))
    flush()
  }
  const selectedCards = () => Array.from(dialog.querySelectorAll<HTMLButtonElement>("ul[aria-label] button[aria-label=deselectLiveCard]"))
  const button = (label: string) => Array.from(dialog.querySelectorAll("button")).find(button => button.textContent === label)!
  const countLabel = () => dialog.querySelector("output")?.textContent
  const closed = () => vi.waitFor(() => expect(dialog.isConnected).toBe(false))
  return { trigger, follow, dialog, preview, options: options(), input, search, selectedCards, countLabel, closed, cancel: button("cancel"), confirm: button("confirm") }
}

it("groups LiveCards across Boards and follows the selected IDs through moves and deletion", async () => {
  const daily = rssCard("daily.test")
  const { setData, open } = await widgetPickerBoard([], daily)
  setData((draft) => {
    draft.liveCards.shared = rssCard("first.test", "My reading")
  })
  flush()
  probe.readSummaries.mockResolvedValueOnce([{ cardId: "daily", inputKey: getLiveCardInputKey(daily), revision: 1, feed: null, metadata: { title: ["Daily", "News"] } }])
  expect(probe.readSummaries).not.toHaveBeenCalled()
  const { trigger, follow, dialog, search, preview, selectedCards, countLabel, confirm, closed, options: [first, second] } = await open()
  expect(trigger.closest("[data-board-item-id]")?.contains(dialog)).toBe(false)
  expect(preview.querySelector("[draggable=true], button[aria-label=showLiveCardDetails]")).toBeNull()
  expect(dialog.querySelector("output")?.classList.contains("sr-only")).toBe(true)
  await vi.waitFor(() => expect(second!.getAttribute("aria-label")).toBe("Daily · News · daily.test"))
  expect(first!.getAttribute("aria-label")).toBe("My reading · first.test")
  expect(first!.closest("[role=group]")!.textContent).toContain("My Board")
  expect(second!.closest("[role=group]")!.textContent).toContain("Reading")
  expect(second!.querySelector("[data-icon-title]")?.getAttribute("data-icon-title")).toBe("Daily · News")
  expect(document.querySelector("[role=listbox]")!.textContent).not.toContain("rss:feed")
  expect(document.querySelector("[role=listbox]")!.textContent).not.toContain("secret")
  expect(follow.getAttribute("aria-pressed")).toBe("true")
  expect(selectedCards()).toHaveLength(0)
  expect(preview.textContent).toContain("My reading")
  expect(probe.readCard).toHaveBeenCalledTimes(1)
  expect(probe.loadCard).not.toHaveBeenCalled()

  search("daily news")
  expect(first!.closest("[role=group]")?.hasAttribute("hidden")).toBe(true)
  expect(second!.closest("[hidden]")).toBeNull()
  await vi.waitFor(() => expect(preview.textContent).toContain("Daily"))
  second!.click()
  flush()
  expect(countLabel()).toBe("widgetSelectedCards 1")
  expect(selectedCards().map(button => button.title)).toEqual(["Reading · Daily · News · daily.test"])
  search("")
  expect(first!.getAttribute("aria-checked")).toBe("false")
  expect(second!.getAttribute("aria-checked")).toBe("true")
  first!.click()
  flush()
  expect(first!.getAttribute("aria-checked")).toBe("true")
  expect(follow.getAttribute("aria-pressed")).toBe("false")
  setData((draft) => {
    draft.boards.other!.nowLayer.liveCards = ["shared", "daily"]
    draft.boards.board!.nowLayer.liveCards = []
  })
  flush()
  const checked = () => document.querySelectorAll("[role=listbox] [role=option][aria-checked=\"true\"]")
  expect(checked()).toHaveLength(2)
  expect(selectedCards().map(button => button.title)).toEqual(["Reading · My reading · first.test", "Reading · Daily · News · daily.test"])
  expect(countLabel()).toBe("widgetSelectedCards 2")
  setData((draft) => {
    draft.boards.other!.nowLayer.liveCards = ["daily"]
    delete draft.liveCards.shared
  })
  flush()
  expect(checked()).toHaveLength(1)
  expect(selectedCards().map(button => button.textContent)).toEqual(["Daily · News"])
  expect(countLabel()).toBe("widgetSelectedCards 1")
  expect(trigger.textContent).toContain("widgetFollowBoard")
  expect(probe.configureWidget).not.toHaveBeenCalled()
  confirm.click()
  await closed()
  expect(probe.configureWidget).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "shared", patch: { params: { watched: { type: "cards", cardIds: ["daily"] } } } })
  expect(trigger.textContent).toContain("widgetSelectedCards 1")
})

it("searches Widget cards across Boards and keeps hidden selections when Enter toggles a match", async () => {
  const { open } = await widgetPickerBoard(["shared"], rssCard("daily.test", "今日", "看点"))
  const { trigger, input, search, preview, selectedCards, countLabel, cancel, closed, options: [first, daily] } = await open()
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(preview.textContent).toContain("今日"))
  expect(daily!.getAttribute("aria-checked")).toBe("false")
  for (const term of ["看点", "rss", "read", "DAILY.TEST"]) {
    search(term)
    expect(first!.closest("[role=group]")?.hasAttribute("hidden")).toBe(true)
    expect(daily!.closest("[hidden]")).toBeNull()
    expect(daily!.hasAttribute("data-highlighted")).toBe(true)
  }
  search("secret")
  expect(document.querySelector("[data-empty]")?.textContent).toContain("noLiveCardsFound")
  expect(selectedCards().map(button => button.textContent)).toEqual(["Feed"])

  search("今日")
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
  flush()
  expect(countLabel()).toBe("widgetSelectedCards 2")
  expect(trigger.textContent).toContain("widgetSelectedCards 1")
  expect(input.value).toBe("今日")
  expect(document.activeElement === input).toBe(true)
  search("")
  expect(first!.closest("[hidden]")).toBeNull()
  expect(first!.getAttribute("aria-checked")).toBe("true")
  expect(daily!.getAttribute("aria-checked")).toBe("true")
  search("rss")
  expect(selectedCards().map(button => button.textContent)).toEqual(["Feed", "今日 · 看点"])
  selectedCards()[0]!.click()
  flush()
  expect(countLabel()).toBe("widgetSelectedCards 1")
  expect(selectedCards().map(button => button.textContent)).toEqual(["今日 · 看点"])
  expect(input.value).toBe("rss")
  expect(first!.getAttribute("aria-checked")).toBe("false")
  expect(daily!.getAttribute("aria-checked")).toBe("true")
  cancel.click()
  await closed()
  const reopened = await open()
  expect(reopened.input.value).toBe("")
  expect(reopened.selectedCards().map(button => button.textContent)).toEqual(["Feed"])
  expect(reopened.options[1]!.getAttribute("aria-checked")).toBe("false")
  reopened.confirm.click()
  await reopened.closed()
  expect(probe.configureWidget).not.toHaveBeenCalled()
})

it.each([false, true])("reveals distinct Widget card selections and preserves focus on removal (touch %s)", async (touch) => {
  const { open, setData } = await widgetPickerBoard(["shared"], touch ? rssCard("daily.test", "News") : { ...storedCard })
  if (touch) {
    const media = window.matchMedia("(pointer: coarse)")
    Object.defineProperty(media, "matches", { value: true })
    vi.spyOn(window, "matchMedia").mockReturnValue(media)
    setData((draft) => {
      draft.liveCards.shared = rssCard("first.test", "News")
    })
    flush()
  }
  const { dialog, selectedCards, input, options, countLabel } = await open(touch)
  const list = selectedCards()[0]!.closest("ul")!
  Object.defineProperty(list, touch ? "scrollWidth" : "scrollHeight", { value: 600 })
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView")
  input.focus()
  options[1]!.click()
  flush()
  const [first, second] = selectedCards()
  expect(first!.textContent).toContain(touch ? "first.test" : "My Board")
  expect(second!.textContent).toContain(touch ? "daily.test" : "Reading")
  expect(list.textContent).not.toContain("secret")
  expect(scroll.mock.contexts.includes(second!.closest("li")!)).toBe(true)
  expect(document.activeElement === (touch ? dialog : input)).toBe(true)
  first!.focus()
  first!.click()
  flush()
  expect(document.activeElement === second).toBe(true)
  expect(second!.textContent).toBe(touch ? "News" : "Feed")
  second!.click()
  flush()
  expect(countLabel()).toBe("widgetSelectedCards 0")
  expect(list.isConnected).toBe(false)
  expect(document.activeElement === (touch ? dialog : input)).toBe(true)
})

it("discards a Widget card draft when the backdrop is pressed", async () => {
  const { open } = await widgetPickerBoard()
  const picker = await open()
  picker.options[0]!.click()
  flush()
  expect(picker.selectedCards()).toHaveLength(1)
  const backdrop = document.querySelector<HTMLElement>("[data-slot=dialog-backdrop]")!
  const pointer = { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: 480, clientY: 580 }
  backdrop.dispatchEvent(new PointerEvent("pointerdown", pointer))
  backdrop.dispatchEvent(new PointerEvent("pointerup", pointer))
  backdrop.click()
  await picker.closed()
  const reopened = await open()
  expect(reopened.follow.getAttribute("aria-pressed")).toBe("true")
  expect(reopened.selectedCards()).toHaveLength(0)
  expect(probe.configureWidget).not.toHaveBeenCalled()
})

it("discards the Widget Board rule on Escape and applies it only on confirmation", async () => {
  const { open } = await widgetPickerBoard(["shared"])
  const first = await open()
  first.follow.click()
  flush()
  expect(first.selectedCards()).toHaveLength(0)
  expect(first.follow.getAttribute("aria-pressed")).toBe("true")
  expect(first.trigger.textContent).toContain("widgetSelectedCards 1")
  for (const type of ["keydown", "keyup"]) first.input.dispatchEvent(new KeyboardEvent(type, { key: "Escape", bubbles: true, cancelable: true }))
  await first.closed()
  const next = await open()
  expect(next.selectedCards().map(button => button.textContent)).toEqual(["Feed"])
  expect(next.follow.getAttribute("aria-pressed")).toBe("false")
  next.follow.click()
  flush()
  next.confirm.click()
  await next.closed()
  expect(probe.configureWidget).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "shared", patch: { params: { watched: { type: "board" } } } })
  expect(next.trigger.textContent).toContain("widgetFollowBoard")
})

it("retains a rejected Widget card draft and saves only that field on retry", async () => {
  const { open } = await widgetPickerBoard(["shared"])
  const { trigger, dialog, preview, selectedCards, confirm, cancel, closed, options: [feed] } = await open()
  const pending = Promise.withResolvers<void>()
  probe.configureWidget.mockReturnValueOnce(pending.promise)
  const initial = preview.firstElementChild
  expect(feed!.getAttribute("aria-checked")).toBe("true")
  feed!.click()
  flush()
  confirm.click()
  flush()
  expect(confirm.disabled).toBe(true)
  expect(confirm.getAttribute("aria-busy")).toBe("true")
  expect(confirm.getAttribute("aria-label")).toBe("saving")
  expect(cancel.disabled).toBe(true)
  expect(feed!.hasAttribute("data-disabled")).toBe(true)
  expect(feed!.getAttribute("aria-checked")).toBe("false")
  pending.reject(new Error("Could not save selection"))
  await vi.waitFor(() => expect(dialog.querySelector("[role=alert]")?.textContent).toBe("Could not save selection"))
  expect(trigger.textContent).toContain("widgetSelectedCards 1")
  expect(feed!.getAttribute("aria-checked")).toBe("false")
  expect(preview.firstElementChild === initial).toBe(true)
  expect(selectedCards()).toHaveLength(0)
  expect(feed!.hasAttribute("data-disabled")).toBe(false)
  expect(confirm.getAttribute("aria-busy")).toBe("false")
  expect(confirm.getAttribute("aria-label")).toBe("confirm")
  confirm.click()
  await closed()
  expect(probe.configureWidget).toHaveBeenCalledTimes(2)
  expect(probe.configureWidget).toHaveBeenLastCalledWith({ liveWidgetId: "shared", patch: { params: { watched: { type: "cards", cardIds: [] } } } })
  expect(trigger.textContent).toContain("widgetSelectedCards 0")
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
  button("reset")!.click()
  flush()
  expect(probe.configureWidget).toHaveBeenCalledOnce()
  expect(owner()).toBeNull()
  button("undoReset")!.click()
  flush()
  expect(owner().value).toBe("bob")
  button("reset")!.click()
  flush()
  probe.configureWidget.mockRejectedValueOnce(new Error("Reset failed"))
  action("save").click()
  await vi.waitFor(() => expect(slot().querySelector("[role=alert]")?.textContent).toBe("Reset failed"))
  expect(button("undoReset")).not.toBeNull()
  expect(owner()).toBeNull()
  action("save").click()
  await vi.waitFor(() => expect(button("editParameters")).not.toBeNull())
  expect(probe.configureWidget).toHaveBeenLastCalledWith({ liveWidgetId: "shared", patch: { params: { owner: null, tags: null } } })
})

it("keeps a saved LiveCard's parameter and metadata actions separate from the same-ID Widget", async () => {
  probe.definition.mockResolvedValue(feed)
  probe.readCard.mockResolvedValueOnce({
    cardId: "shared",
    inputKey: getLiveCardInputKey(storedCard),
    revision: 1,
    definitionStatus: "available",
    feed,
    metadata: { title: ["Saved"] },
    content: null,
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
    button("reset")!.click()
    flush()
    expect(section === "editParameters" ? probe.resetParams : probe.resetMetadata).not.toHaveBeenCalled()
    action("save").click()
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
