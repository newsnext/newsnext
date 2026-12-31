/** @jest-environment happy-dom */
import type { WidgetCatalogEntry } from "@newsnext/sdk/models"
import type { JSX } from "@solidjs/web"
import { ScrollProgressContext } from "@newsnext/ui/components/scroll-progress-context"
import { render } from "@solidjs/web"
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, onTestFinished, vi } from "bun:test"
import { useCardIdentity } from "@/components/card-shell/card-identity"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { daemonEvents, setDaemonBackend } from "@/lib/daemon"
import { widgetInputKey } from "./data/use-live-widget-data"
import { NextLayer } from "./index"

const mocks = vi.hoisted(() => ({ cards: vi.fn(), metadata: vi.fn(), params: vi.fn(), catalog: vi.fn(), data: vi.fn(), snapshot: vi.fn(), bind: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: {
  widget: { list: mocks.catalog },
  liveWidget: { load: mocks.data, readSnapshot: mocks.snapshot },
} }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-sortable", () => ({ useSortable: () => ({ setNodeRef: () => {}, dragHandleRef: () => {} }) }))
vi.mock("@/store/board", () => ({
  applicationData: () => ({
    boards: { board: { nowLayer: { get liveCards() {
      mocks.cards()
      return []
    } }, nextLayer: { liveWidgets: ["placed"] } } },
    liveWidgets: { placed: { widgetId: "clock", patch: { metadata: mocks.metadata(), params: mocks.params() }, layout: { width: 2, height: 2 } } },
  }),
}))
vi.mock("@/components/card-shell/card-header", () => ({ CardHeader: (props: { icon?: string }) => <header data-icon={props.icon} />, CardHeaderActionButton: () => null }))
vi.mock("@/hooks/use-dnd-context", () => ({ DndContext: (props: { children: JSX.Element }) => props.children }))
vi.mock("@/components/live-card/card-items", () => ({
  CardNewsList: (props: { items: unknown, kind?: string }) => {
    const identity = useCardIdentity()
    return <output data-title={identity.title[0]} data-color={identity.color} data-icon={identity.icon} data-owned={String(identity.appOwnedIcon)} data-mode={props.kind}>{JSON.stringify(props.items)}</output>
  },
}))
vi.mock("./widget-sdk", () => ({ bindWidgetSdk: mocks.bind }))

const manifest = {
  id: "clock",
  title: "Clock",
  color: "slate",
  width: 2,
  height: 2,
  minWidth: 2,
  minHeight: 1,
  hasData: true,
  dataRevision: "1",
  viewRevision: "1",
  params: {},
  view: { preset: "live-card", query: "items" },
} satisfies WidgetCatalogEntry
const saved = { data: { items: { items: [{ position: 1, value: { title: ["Saved content"], url: "https://example.com/item" } }] } }, refreshed: false, refreshedAt: 1000 }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  setDaemonBackend("")
  localStorage.clear()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

function mountGrid(entry: Record<string, unknown> = manifest, visible = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  setDaemonBackend("http://127.0.0.1:2333")
  mocks.catalog.mockResolvedValue([entry])
  mocks.snapshot.mockResolvedValue(saved)
  mocks.data.mockResolvedValue(saved)
  let observed: Element | undefined
  let intersect: ((visible: boolean) => void) | undefined
  vi.stubGlobal("IntersectionObserver", class {
    callback: (entries: Array<{ target: Element, isIntersecting: boolean }>) => void
    constructor(callback: (entries: Array<{ target: Element, isIntersecting: boolean }>) => void) {
      this.callback = callback
    }

    observe(element: Element) {
      observed = element
      intersect = visible => this.callback([{ target: element, isIntersecting: visible }])
      intersect(visible)
    }

    disconnect() {}
  })
  const root = document.createElement("div")
  document.body.append(root)
  const ready = vi.fn()
  const [active, setActive] = createSignal(true)
  const [entered, setEntered] = createSignal(true)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800)
  disposers.push(render(() => (
    <QueryClientProvider client={client}>
      <ScrollProgressContext value={{ rootScrollContainer: root, rootScrollContainerRef: { current: root } }}>
        <ItemPreviewProvider><NextLayer boardId="board" active={active()} entered={entered()} onLayoutReady={() => ready(root.querySelector("[data-board-transition]"))} /></ItemPreviewProvider>
      </ScrollProgressContext>
    </QueryClientProvider>
  ), root))
  disposers.push(() => client.clear())
  disposers.push(() => vi.unstubAllGlobals())
  return { client, root, ready, setActive, setEntered, observed: () => observed, setVisible: (visible: boolean) => intersect?.(visible) }
}

it("waits for the measured Widget slot before starting a cold Board entrance", async () => {
  const catalog = Promise.withResolvers<typeof manifest[]>()
  mocks.catalog.mockReturnValueOnce(catalog.promise)
  mocks.snapshot.mockReturnValueOnce(Promise.withResolvers<never>().promise)
  const { root, ready } = mountGrid()
  await vi.waitFor(() => expect(mocks.catalog).toHaveBeenCalledOnce())
  expect(ready).not.toHaveBeenCalled()
  catalog.resolve([manifest])
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce())
  const target = root.querySelector("[data-board-transition]")
  expect(target).not.toBeNull()
  expect(ready).toHaveBeenCalledWith(target)
})

it("reveals the offline state when the initial catalog query is paused", async () => {
  const online = onlineManager.isOnline()
  onlineManager.setOnline(false)
  onTestFinished(() => onlineManager.setOnline(online))
  const { root, ready } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("serviceNotRunning"))
  expect(ready).toHaveBeenCalledExactlyOnceWith(null)
  expect(mocks.catalog).not.toHaveBeenCalled()
})

it("reveals the error state if the daemon disconnects before the first catalog arrives", async () => {
  mocks.catalog.mockReturnValueOnce(Promise.withResolvers<never>().promise)
  const { root, ready } = mountGrid()
  await vi.waitFor(() => expect(mocks.catalog).toHaveBeenCalledOnce())
  expect(ready).not.toHaveBeenCalled()
  daemonEvents.dispatchEvent(new Event("disconnected"))
  await vi.waitFor(() => expect(root.textContent).toContain("serviceNotRunning"))
  expect(ready).toHaveBeenCalledExactlyOnceWith(null)
})

for (const type of [undefined, "list", "ranking", "timeline"]) {
  it(`renders the live-card preset with ${type ?? "the default list"} order`, async () => {
    const items = [
      ...saved.data.items.items,
      { position: 2, value: { title: ["Old"], url: "https://example.com/old", publishedAt: 1 } },
      { position: 3, value: { title: ["New"], url: "https://example.com/new", publishedAt: 2 } },
      { position: 4, value: { title: ["Tie"], url: "https://example.com/tie", publishedAt: 2 } },
    ]
    const snapshot = { ...saved, liveCardQuery: "items", data: { items: { items } } }
    mocks.snapshot.mockResolvedValueOnce(snapshot)
    mocks.data.mockResolvedValueOnce(snapshot)
    const { root } = mountGrid({ ...manifest, view: { ...manifest.view, type } })
    await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
    const output = root.querySelector("output")!
    expect(output.dataset.mode).toBe(type ?? "list")
    const positions = JSON.parse(output.textContent!).map((row: { position: number }) => row.position)
    expect(positions).toEqual(type === "timeline" ? [3, 4, 2, 1] : [1, 2, 3, 4])
    expect(items.map(row => row.position)).toEqual([1, 2, 3, 4])
  })
}

it("reports invalid rows only for the changed view and reuses the prepared page on return", async () => {
  const other = { items: [{ position: 1, value: { title: "Missing URL" } }] }
  const snapshot = { ...saved, liveCardQuery: "items", data: { ...saved.data, other } }
  mocks.snapshot.mockResolvedValueOnce(snapshot)
  mocks.data.mockResolvedValueOnce(snapshot)
  const { client, root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const list = root.querySelector("output")!
  mocks.catalog.mockResolvedValueOnce([{ ...manifest, view: { ...manifest.view, query: "other" }, viewRevision: "2" }])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toContain("items[0].url"))
  expect(list.textContent).toBe("[]")
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(list.textContent).toContain("Saved content"))
  expect(root.querySelector("[role=alert]")).toBeNull()
  expect(mocks.snapshot).toHaveBeenCalledOnce()
})

it("updates placement metadata without changing the view type or reloading data", async () => {
  const [metadata, setMetadata] = createSignal<{ title?: string, color?: string, icon?: string }>({})
  mocks.metadata.mockImplementation(metadata)
  const { root } = mountGrid({ ...manifest, icon: "/widgets/clock/icon.svg", view: { ...manifest.view, type: "ranking" } })
  const icon = () => root.querySelector("header")?.dataset.icon
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const output = root.querySelector("output")!
  expect(output.dataset.mode).toBe("ranking")
  setMetadata({ title: "Updated", color: "teal", icon: "https://example.org/other.png" })
  flush()
  expect(output.dataset.mode).toBe("ranking")
  expect(root.querySelector("output")).toBe(output)
  expect(output.dataset.title).toBe("Updated")
  expect(output.dataset.color).toBe("teal")
  expect(icon()).toBe("https://example.org/other.png")
  expect(output.dataset.icon).toBe(icon())
  expect(output.dataset.owned).toBe("false")
  setMetadata({})
  flush()
  expect(icon()).toBe("http://127.0.0.1:2333/widgets/clock/icon.svg")
  expect(output.dataset.icon).toBe(icon())
  expect(output.dataset.owned).toBe("true")
  expect(output.dataset.mode).toBe("ranking")
  expect(mocks.cards).not.toHaveBeenCalled()
  expect(mocks.data).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "placed", trigger: "visible" }, { signal: expect.any(AbortSignal) })
  expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "placed" }, { signal: expect.any(AbortSignal) })
})

it("retains mounted Widget views after a catalog refresh fails", async () => {
  const { client, root, ready } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const content = root.querySelector("output")
  mocks.catalog.mockRejectedValue(new Error("Offline"))
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  expect(root.querySelector("output")).toBe(content)
  expect(root.textContent).toContain("Saved content")
  expect(root.textContent).toContain("loadWidgetsFailed")
  expect(ready).toHaveBeenCalledOnce()
})

it("retains mounted Widget views while reconnecting and revalidating the catalog", async () => {
  const { root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const content = root.querySelector("output")
  daemonEvents.dispatchEvent(new Event("disconnected"))
  await vi.waitFor(() => expect(root.textContent).toContain("serviceNotRunning"))
  expect(root.querySelector("output")).toBe(content)
  expect(root.textContent).toContain("Saved content")
  mocks.catalog.mockResolvedValueOnce([{ ...manifest, icon: "/widgets/other/icon.svg" }])
  daemonEvents.dispatchEvent(new Event("daemon.statusChanged"))
  await vi.waitFor(() => expect(root.textContent).toContain("loadWidgetsFailed"))
  expect(root.querySelector("output")).toBe(content)
  daemonEvents.dispatchEvent(new Event("daemon.statusChanged"))
  await vi.waitFor(() => expect(root.textContent).not.toContain("loadWidgetsFailed"))
  expect(root.textContent).not.toContain("serviceNotRunning")
  expect(root.querySelector("output")).toBe(content)
})

it("removes a view when a successful catalog refresh confirms its definition was deleted", async () => {
  const { client, root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  mocks.catalog.mockResolvedValue([])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(root.textContent).toContain("widgetDefinitionMissing"))
  expect(root.querySelector("output")).toBeNull()
})

function isolateFrame() {
  const setAttribute = Element.prototype.setAttribute
  // Isolate the view document from the host lifecycle and data request checks.
  vi.spyOn(HTMLIFrameElement.prototype, "setAttribute").mockImplementation(function (this: HTMLIFrameElement, name, value) {
    if (name === "src")
      setAttribute.call(this, "srcdoc", "<!doctype html>")
    setAttribute.call(this, name, value)
  })
}
function signalWidgetReady(frame: HTMLIFrameElement) {
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.ready", version: 1 } }))
}

const frameUrl = "/widgets/clock/index.html"

it("preserves the reported content height when the iframe finishes loading", async () => {
  isolateFrame()
  mocks.bind.mockReturnValue(vi.fn())
  const { root } = mountGrid({ ...manifest, view: undefined, url: frameUrl })
  await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull())
  const frame = root.querySelector("iframe")!
  window.dispatchEvent(new MessageEvent("message", {
    source: frame.contentWindow,
    data: { type: "newsnext.widget.size", version: 1, height: 186 },
  }))
  flush()
  expect(frame.style.height).toBe("186px")
  frame.dispatchEvent(new Event("load"))
  flush()
  expect(frame.style.height).toBe("186px")
})

it("sends cloneable snapshots and updates to a custom view in the stationary slot", async () => {
  isolateFrame()
  mocks.bind.mockReturnValue(vi.fn())
  const on = {}
  const { root, observed } = mountGrid({ ...manifest, view: undefined, url: frameUrl, on })
  await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledOnce())
  const frame = root.querySelector("iframe")!
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  signalWidgetReady(frame)
  const lastPayload = () => structuredClone(post.mock.calls.at(-1)![0])
  await vi.waitFor(() => expect(lastPayload()).toMatchObject({ ...saved, on, status: "ready" }))
  expect(observed()).toBe(root.querySelector(".widget-slot")!)
  post.mockClear()
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.ready", version: 2 } }))
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { type: "newsnext.widget.ready", version: 1 } }))
  expect(post).not.toHaveBeenCalled()
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.ready", version: 1 } }))
  expect(lastPayload()).toMatchObject({ ...saved, on })
  mocks.snapshot.mockResolvedValue({ ...saved, refreshError: "WIDGET_REFRESH_FAILED" })
  daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: manifest.id, inputKey: widgetInputKey({ cardIds: [], params: {} }) } }))
  await vi.waitFor(() => expect(lastPayload()).toMatchObject({ data: saved.data, status: "error", stale: true }))
  const updated = { ...saved, refreshedAt: 2000, data: { items: { items: [] } } }
  mocks.snapshot.mockResolvedValue(updated)
  daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: manifest.id, inputKey: widgetInputKey({ cardIds: [], params: {} }) } }))
  await vi.waitFor(() => expect(lastPayload()).toMatchObject({ ...updated, on }))
})

it("uses the same converted overrides for the iframe and refresh notifications", async () => {
  isolateFrame()
  mocks.bind.mockReturnValue(vi.fn())
  const overrides = { page: " 2 ", latest: "0", topics: "a, b", keyword: " news ", removed: true }
  mocks.params.mockReturnValue(overrides)
  const params = {
    page: { type: "number", default: 1, title: "Page" },
    latest: { type: "switch", default: true, title: "Latest" },
    topics: { type: "multiselect", default: [], title: "Topics", values: [{ label: "A", value: "a" }, { label: "B", value: "b" }] },
    keyword: { type: "text", default: "", title: "Keyword" },
    limit: { type: "number", default: 10, title: "Limit" },
  }
  const { root } = mountGrid({ ...manifest, view: undefined, url: frameUrl, params })
  await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledOnce())
  const frame = root.querySelector("iframe")!
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  signalWidgetReady(frame)
  const resolved = { page: 2, latest: false, topics: ["a", "b"], keyword: "news", limit: 10 }
  await vi.waitFor(() => expect(post.mock.calls.at(-1)?.[0].status).toBe("ready"))
  expect(post.mock.calls.at(-1)?.[0].params).toEqual(resolved)
  const notify = (params: Record<string, unknown>) => daemonEvents.dispatchEvent(new CustomEvent("widget.changed", {
    detail: { widgetId: manifest.id, inputKey: widgetInputKey({ cardIds: [], params }) },
  }))
  notify(overrides)
  await Promise.resolve()
  flush()
  expect(mocks.snapshot).toHaveBeenCalledOnce()
  notify(resolved)
  await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledTimes(2))
})

it("defers custom frames until visible and skips the data pipeline for data-free Widgets", async () => {
  const unbind = vi.fn()
  mocks.bind.mockReturnValue(unbind)
  isolateFrame()
  const customManifest = { ...manifest, color: "purple", view: undefined, hasData: false, url: frameUrl }
  const { client, root, setVisible } = mountGrid(customManifest, false)
  await vi.waitFor(() => expect(root.querySelector("article")).not.toBeNull())
  expect(root.querySelector("iframe")).toBeNull()
  setVisible(true)
  await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull())
  const frame = root.querySelector("iframe")
  await vi.waitFor(() => expect(mocks.bind).toHaveBeenCalledExactlyOnceWith(frame, { liveWidgetId: "placed", widgetId: "clock", refresh: expect.any(Function) }))
  const post = vi.spyOn(frame!.contentWindow!, "postMessage")
  signalWidgetReady(frame!)
  expect(post).toHaveBeenCalledWith({ type: "newsnext.widget.theme", version: 1, theme: "purple" }, "*")
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ready", stale: false }), "*")
  expect(post).toHaveBeenCalledTimes(2)
  frame!.dispatchEvent(new Event("load"))
  expect(post).toHaveBeenCalledTimes(2)
  post.mockClear()
  mocks.catalog.mockResolvedValue([{ ...customManifest, color: "teal" }])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.theme", version: 1, theme: "teal" }, "*"))
  expect(root.querySelector("iframe")).toBe(frame)
  expect(mocks.snapshot).not.toHaveBeenCalled()
  expect(mocks.data).not.toHaveBeenCalled()
  setVisible(false)
  await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ active: false }), "*"))
  setVisible(true)
  await vi.waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ active: true }), "*"))
  expect(root.querySelector("iframe")).toBe(frame)
  expect(unbind).not.toHaveBeenCalled()
  mocks.catalog.mockResolvedValue([manifest])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(root.querySelector("iframe")).toBeNull())
  expect(unbind).toHaveBeenCalledOnce()
})

it("retains the active document across entry, exit and resizing, then disposes it on a view revision", async () => {
  isolateFrame()
  const unbind = vi.fn()
  mocks.bind.mockReturnValue(unbind)
  const custom = { ...manifest, view: undefined, hasData: false, url: frameUrl }
  const { root, client, setActive, setEntered } = mountGrid(custom)
  setEntered(false)
  flush()
  await vi.waitFor(() => expect(mocks.bind).toHaveBeenCalledOnce())
  const slot = root.querySelector("[data-board-item-id=placed]")!
  const frame = slot.querySelector("iframe")!
  const post = vi.spyOn(frame.contentWindow!, "postMessage")
  signalWidgetReady(frame)
  expect(slot.querySelector(".widget-resize-handle")).toBeNull()
  setEntered(true)
  flush()
  expect(slot.querySelector(".widget-resize-handle")).not.toBeNull()
  setActive(false)
  setEntered(false)
  flush()
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ active: false }), "*")
  expect(slot.querySelector("iframe")).toBe(frame)
  expect(unbind).not.toHaveBeenCalled()
  setActive(true)
  setEntered(true)
  flush()
  mocks.catalog.mockResolvedValue([{ ...custom, minHeight: 3, height: 3 }])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(post).toHaveBeenCalledWith(expect.objectContaining({ active: true, layout: { width: 2, height: 3 } }), "*"))
  expect(slot.querySelector("iframe")).toBe(frame)
  expect(mocks.bind).toHaveBeenCalledOnce()
  mocks.catalog.mockResolvedValue([{ ...custom, viewRevision: "2" }])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(mocks.bind).toHaveBeenCalledTimes(2))
  expect(unbind).toHaveBeenCalledOnce()
  expect(slot.querySelector("iframe")).not.toBe(frame)
  expect(root.querySelector("[data-board-item-id=placed]")).toBe(slot)
})
