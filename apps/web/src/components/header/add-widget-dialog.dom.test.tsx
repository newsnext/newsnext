/** @jest-environment happy-dom */
import type { WidgetCatalogEntry } from "@newsnext/sdk/models"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, expect, it, onTestFinished, vi } from "bun:test"

const clock = {
  id: "world-time",
  title: "Clock",
  color: "slate",
  width: 3,
  height: 1,
  minWidth: 2,
  minHeight: 1,
  hasData: false,
  dataRevision: "1",
  viewRevision: "1",
  params: {},
  url: "/widgets/world-time/index.html",
} satisfies WidgetCatalogEntry
const list = {
  ...clock,
  id: "brief",
  title: "Headlines",
  url: undefined,
  hasData: true,
  view: { preset: "live-card", type: "list" },
  width: 2,
  height: 2,
  usesBoard: true,
  params: {
    limit: { type: "number", title: "Limit", default: 7 },
    cards: { type: "liveCards", title: "Cards", default: { type: "board" } },
  },
  on: {},
} satisfies WidgetCatalogEntry
const pipeline = { ...list, id: "hidden", view: undefined }
const getWidgets = vi.fn(async (): Promise<WidgetCatalogEntry[]> => [pipeline, list, clock])
const create = vi.fn(async () => ({ liveWidgetId: "added" }))
const readSnapshot = vi.fn(async () => ({ refreshedAt: 10, errors: [], data: { items: [{ position: 1, value: { title: ["Today in the news"], url: "https://example.com/article" } }] } }))
const data = vi.fn()
vi.mock("@/lib/widget/sdk-client", () => ({ widgets: { readSnapshot, data } }))
let layer = "now"
const navigate = vi.fn(async (options: { search: { layer: string } }) => {
  layer = options.search.layer
})
vi.mock("./add-card-dialog", () => ({ AddCardDialog: () => <div data-card-creator={layer} /> }))
vi.mock("@/lib/actions", () => ({ actions: {
  daemon: { getWidgets },
  liveWidget: { create },
} }))
vi.mock("@tanstack/solid-router", () => ({
  getRouteApi: () => ({
    useParams: () => () => ({ boardId: "main" }),
    useSearch: () => () => ({ layer }),
  }),
  useNavigate: () => navigate,
}))
vi.mock("@/hooks/use-hotkeys", () => ({ useHotkeys: () => {} }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string, options?: { board?: string, widget?: string }) => [key, options?.board ?? options?.widget].filter(Boolean).join(" ") }) }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: "Space" }) }))
vi.mock("@/store/board", () => ({
  applicationData: () => ({ boards: { main: { layer: "now" } }, liveCards: { remote: { feedId: "example:news" } } }),
  boards: () => [{ id: "main", name: "Main", layer: "now", nowLayer: { liveCards: [{ cardId: "local", source: { title: "Test" } }] } }],
}))
const { BoardNav } = await import("./board-nav")
const { ItemPreviewProvider } = await import("@/components/preview/item-preview-provider")

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  sessionStorage.clear()
  layer = "now"
})

const dialog = () => document.querySelector<HTMLElement>("[role=dialog]")
const tile = (id: string) => dialog()?.querySelector<HTMLButtonElement>(`button[value="${id}"]`)
function search(query: string) {
  const input = dialog()!.querySelector<HTMLInputElement>("[type=search]")!
  input.value = query
  input.dispatchEvent(new Event("input", { bubbles: true }))
}
async function openPicker(width = 824, item = "createLiveWidget") {
  // Give the real virtual list a visible viewport.
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width)
  const visibility = new Map<Element, (visible: boolean) => void>()
  vi.stubGlobal("IntersectionObserver", class {
    notify: (entries: Array<{ isIntersecting: boolean }>) => void

    constructor(notify: (entries: Array<{ isIntersecting: boolean }>) => void) {
      this.notify = notify
    }

    observe(element: Element) {
      visibility.set(element, visible => this.notify([{ isIntersecting: visible }]))
    }

    disconnect() {}
  })

  // Exercise the real sandbox element without navigating happy-dom to an external document.
  const setAttribute = Element.prototype.setAttribute
  vi.spyOn(HTMLIFrameElement.prototype, "setAttribute").mockImplementation(function (this: HTMLIFrameElement, name, value) {
    if (name === "src") setAttribute.call(this, "srcdoc", "<!doctype html>")
    setAttribute.call(this, name, value)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <ScrollProgressContext value={{ rootScrollContainer: root, rootScrollContainerRef: { current: root } }}>
        <ItemPreviewProvider><BoardNav onNotify={vi.fn()} /></ItemPreviewProvider>
      </ScrollProgressContext>
    </QueryClientProvider>
  ), root)
  onTestFinished(() => {
    dispose()
    client.clear()
    root.remove()
  })
  flush()
  expect(getWidgets).not.toHaveBeenCalled()
  root.querySelector<HTMLElement>("[aria-label=createMenu]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=menu]")?.textContent).toContain("createLiveWidget"))
  const items = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")]
  expect(items.some(item => item.textContent === "createLiveCard")).toBe(true)
  items.find(entry => entry.textContent === item)!.click()
  if (item === "createLiveWidget")
    await vi.waitFor(() => expect(dialog()?.querySelector("[aria-label=searchWidgets]")).toBeTruthy())
  const show = (id: string) => visibility.get(tile(id)!.previousElementSibling!)!(true)
  return { root, client, show }
}

it("switches to Now before opening the LiveCard creator from Next", async () => {
  layer = "next"
  const { root } = await openPicker(824, "createLiveCard")
  await vi.waitFor(() => expect(root.querySelector("[data-card-creator]")?.getAttribute("data-card-creator")).toBe("now"))
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "main" }, search: { layer: "now" }, replace: true })
  expect(getWidgets).not.toHaveBeenCalled()
})

it("previews independent Board and fixed card fields with the same inputs as a placement", async () => {
  getWidgets.mockResolvedValueOnce([{
    ...list,
    params: {
      cards: { type: "liveCards", title: "Cards", default: { type: "cards", cardIds: ["remote", "gone"] } },
      other: { type: "liveCards", title: "Other", default: { type: "board" } },
    },
  }])
  const { show, client } = await openPicker()
  await vi.waitFor(() => expect(tile("brief")).not.toBeNull())
  show("brief")
  const params = { cards: ["remote"], other: ["local"] }
  await vi.waitFor(() => expect(readSnapshot).toHaveBeenCalledExactlyOnceWith({ widgetId: "brief", cardIds: ["local", "remote"], params }, expect.anything()))
  expect(client.getQueryState(["live-widget", "brief", undefined, ["remote"], "1", params])).toBeDefined()
})

it("opens Next before browsing and adds the clicked preview once without confirmation", async () => {
  const { root, show } = await openPicker()
  expect(layer).toBe("next")
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "main" }, search: { layer: "next" }, replace: true })
  await vi.waitFor(() => expect(dialog()!.querySelectorAll("button[value]")).toHaveLength(2))
  const previews = () => dialog()!.querySelector("[aria-label=widgetPreview]")!
  expect(previews().querySelectorAll("article")).toHaveLength(2)
  const scale = 824 / (6 * 212 - 24)
  expect(Number.parseFloat(tile("brief")!.parentElement!.style.width)).toBeCloseTo(400 * scale)
  expect(Number.parseFloat(tile("world-time")!.parentElement!.style.width)).toBeCloseTo(612 * scale)
  expect(previews().querySelector("iframe")).toBeNull()
  expect(readSnapshot).not.toHaveBeenCalled()
  expect(tile("world-time")!.getAttribute("aria-label")).toBe("addWidget Clock")
  expect(dialog()!.textContent).toContain("addWidgetToBoard Main")
  expect(tile("hidden")).toBeNull()
  show("brief")
  await vi.waitFor(() => expect(previews().textContent).toContain("Today in the news"))
  expect(readSnapshot).toHaveBeenCalledExactlyOnceWith({ widgetId: "brief", cardIds: ["local"], params: { limit: 7, cards: ["local"] } }, expect.anything())
  expect(previews().querySelector("button[aria-label=widgetDetails]")).toBeNull()
  expect(previews().querySelector("button[aria-label=removeLiveWidget]")).toBeNull()
  expect(previews().querySelector("iframe")).toBeNull()
  show("world-time")
  await vi.waitFor(() => expect(previews().querySelector("iframe")).not.toBeNull())
  const frame = previews().querySelector("iframe")!
  expect(frame.getAttribute("src")).toBe(new URL(clock.url, location.origin).href)
  expect(frame.hasAttribute("sandbox")).toBe(true)
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  frame.dispatchEvent(new Event("load"))
  expect(post).not.toHaveBeenCalled()
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.ready", version: 1 } }))
  expect(post).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: "newsnext.widget.theme" }), "*")
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ widgetId: "world-time", status: "ready", layout: { width: 3, height: 1 }, active: true, liveWidgetId: undefined }), "*")
  expect(data).not.toHaveBeenCalled()
  expect(readSnapshot).toHaveBeenCalledTimes(1)
  search("clock")
  await vi.waitFor(() => expect(tile("brief")).toBeNull())
  expect(previews().querySelector("iframe")).toBe(frame)
  search("missing")
  await vi.waitFor(() => expect(tile("world-time")).toBeNull())
  expect(previews().querySelector("article")).toBeNull()
  expect(dialog()!.textContent).toContain("noWidgetsFound")
  search("world-time")
  await vi.waitFor(() => expect(tile("world-time")).toBeTruthy())
  expect(create).not.toHaveBeenCalled()
  const saved = Promise.withResolvers<{ liveWidgetId: string }>()
  create.mockReturnValueOnce(saved.promise)
  const key = "newsnext:board-scroll:[\"main\",\"next\"]"
  sessionStorage.setItem(key, "[400,560]")
  root.scrollTop = 120
  tile("world-time")!.click()
  tile("world-time")!.click()
  await vi.waitFor(() => expect(tile("world-time")!.disabled).toBe(true))
  expect(tile("world-time")!.getAttribute("aria-busy")).toBe("true")
  expect(create).toHaveBeenCalledExactlyOnceWith({ boardId: "main", widgetId: "world-time", size: { width: 3, height: 1 } })
  expect(navigate).toHaveBeenCalledOnce()
  saved.resolve({ liveWidgetId: "added" })
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "main" }, search: { layer: "next" }, replace: true })
  expect(sessionStorage.getItem(key)).toBeNull()
  expect(root.scrollTop).toBe(0)
})

it("fits wide previews into a single mobile column and dismisses without creating", async () => {
  const { show } = await openPicker(320)
  await vi.waitFor(() => expect(tile("world-time")).toBeTruthy())
  expect(dialog()?.querySelector<HTMLInputElement>("[type=search]")?.placeholder).toBe("searchWidgets")
  show("world-time")
  await vi.waitFor(() => expect(dialog()?.querySelector("iframe")).toBeTruthy())
  const slot = tile("world-time")!.parentElement!
  expect(slot.style.width).toBe("320px")
  expect(Number.parseFloat(slot.style.height)).toBeCloseTo(238 * 320 / 612)
  tile("world-time")!.focus()
  tile("world-time")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(create).not.toHaveBeenCalled()
  expect(layer).toBe("next")
  expect(navigate).toHaveBeenCalledOnce()
})

it("moves just the clicked preview into the matching placement after resetting scroll", async () => {
  const { root } = await openPicker()
  const board = root.appendChild(document.createElement("div"))
  board.dataset.boardId = "main"
  const active = board.appendChild(document.createElement("div"))
  active.dataset.activeLayer = ""
  const existing = active.appendChild(document.createElement("div"))
  existing.dataset.boardKind = "card"
  existing.dataset.boardItemId = "added"
  const added = active.appendChild(document.createElement("div"))
  added.dataset.boardKind = "widget"
  added.dataset.boardItemId = "added"
  const other = board.cloneNode(true) as HTMLElement
  other.dataset.boardId = "other"
  board.before(other)
  root.scrollTop = 480
  const finished = Promise.withResolvers<void>()
  const start = vi.fn((_options: { update: () => void }) => ({ finished: finished.promise }))
  Object.defineProperty(document, "startViewTransition", { configurable: true, value: start })
  onTestFinished(() => {
    Reflect.deleteProperty(document, "startViewTransition")
  })
  await vi.waitFor(() => expect(tile("world-time")).toBeTruthy())
  const button = tile("world-time")!
  button.click()
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
  expect(document.querySelector("[data-board-placement=\"from\"]")).toBe(button.previousElementSibling)
  expect(other.querySelector("[data-board-placement]")).toBeNull()
  expect(added.dataset.boardPlacement).toBe("pending")
  expect(root.scrollTop).toBe(480)
  start.mock.calls[0]![0].update()
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(root.scrollTop).toBe(0)
  expect(existing.dataset.boardPlacement).toBeUndefined()
  expect(added.dataset.boardPlacement).toBe("to")
  finished.resolve()
  await vi.waitFor(() => expect(document.querySelector("[data-board-placement]")).toBeNull())
})

it("leaves the gallery open on a failed save and reveals the new first slot on retry", async () => {
  layer = "next"
  create.mockRejectedValueOnce(new Error("Save failed"))
  const { root } = await openPicker()
  const active = root.appendChild(document.createElement("div"))
  active.dataset.activeLayer = ""
  const row = active.appendChild(document.createElement("div"))
  row.className = "board-scroll-row"
  row.scrollLeft = 410
  root.scrollTop = 580
  await vi.waitFor(() => expect(tile("brief")).toBeTruthy())
  tile("brief")!.click()
  await vi.waitFor(() => expect(dialog()?.querySelector("[role=alert]")?.textContent).toBe("Save failed"))
  expect([row.scrollLeft, root.scrollTop]).toEqual([410, 580])
  expect(tile("brief")?.disabled).toBe(false)
  tile("brief")!.click()
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(create).toHaveBeenCalledTimes(2)
  expect([row.scrollLeft, root.scrollTop]).toEqual([0, 0])
  expect(navigate).not.toHaveBeenCalled()
})

it("retries catalog failures and disables creation when no definition has a view", async () => {
  getWidgets.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce([pipeline])
  const { client } = await openPicker()
  await vi.waitFor(() => expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("loadWidgetsFailed"))
  expect(tile("brief")).toBeNull()
  dialog()!.querySelector<HTMLButtonElement>("[role=alert] button")!.click()
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("noWidgetsAvailable"))
  expect(tile("hidden")).toBeNull()
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(tile("brief")).toBeTruthy())
  getWidgets.mockResolvedValueOnce([pipeline])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(tile("brief")).toBeNull())
  expect(create).not.toHaveBeenCalled()
})
