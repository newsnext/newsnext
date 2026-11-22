/** @jest-environment happy-dom */
import type { JSX } from "@solidjs/web"
import type { ParentProps } from "solid-js"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { For } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { daemonEvents } from "@/lib/daemon"
import { LiveWidgetGrid } from "./live-widget-grid"

const mocks = vi.hoisted(() => ({ status: vi.fn(), catalog: vi.fn(), data: vi.fn(), snapshot: vi.fn(), bind: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: { daemon: { getStatus: mocks.status, getWidgets: mocks.catalog } } }))
vi.mock("@/lib/widget/sdk-client", () => ({ createDaemonClient: () => ({ widgets: { data: mocks.data, readSnapshot: mocks.snapshot } }) }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/hooks/use-sortable", () => ({ useSortable: () => ({ setNodeRef: () => {}, setHandleRef: () => {} }) }))
vi.mock("@/store/board", () => ({ boards: () => [{ id: "board", nowLayer: { liveCards: [] }, nextLayer: { liveWidgets: [{ liveWidgetId: "placed", widgetId: "clock", layout: { width: 2, height: 2 } }] } }] }))
vi.mock("@newsnext/ui/components/flip-animate", () => ({ FlipAnimate: (props: { front: JSX.Element }) => props.front }))
vi.mock("@/components/card-shell", () => ({ CardShell: (props: ParentProps) => <section>{props.children}</section> }))
vi.mock("@/components/card-shell/card-header", () => ({ CardHeader: () => null, CardHeaderActionButton: () => null }))
vi.mock("./grid/sortable-widget-grid", () => ({ SortableWidgetGrid: (props: { nodes: Array<{ id: string }>, renderItem: (node: () => { id: string }) => JSX.Element }) => <div><For each={props.nodes} keyed={node => node.id}>{node => props.renderItem(node)}</For></div> }))
vi.mock("./widget-item-list-content", () => ({ WidgetItemListContent: (props: { queries: unknown }) => <output>{JSON.stringify(props.queries)}</output> }))
vi.mock("./widget-sdk", () => ({ bindWidgetSdk: mocks.bind }))

const manifest = { id: "clock", title: "Clock", width: 2, height: 2, minWidth: 2, minHeight: 1, hasData: true, hasView: true, dataFiles: [], dataRevision: "1", viewRevision: "1", view: { preset: "live-card", query: "items" } }
const saved = { queries: { items: { items: [{ value: { title: ["Saved content"], url: "https://example.com/item" } }] } }, errors: [], refreshedAt: 1000 }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

function mountGrid(entry: Record<string, unknown> = manifest, visible = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.status.mockResolvedValue({ state: "connected", ready: true, widgetServerOrigin: "http://127.0.0.1:2333" })
  mocks.catalog.mockResolvedValue([entry])
  mocks.snapshot.mockResolvedValue(saved)
  mocks.data.mockResolvedValue(saved)
  let intersect: ((visible: boolean) => void) | undefined
  vi.stubGlobal("IntersectionObserver", class {
    callback: (entries: Array<{ target: Element, isIntersecting: boolean }>) => void
    constructor(callback: (entries: Array<{ target: Element, isIntersecting: boolean }>) => void) {
      this.callback = callback
    }

    observe(element: Element) {
      intersect = visible => this.callback([{ target: element, isIntersecting: visible }])
      intersect(visible)
    }

    disconnect() {}
  })
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><ItemPreviewProvider><LiveWidgetGrid boardId="board" viewReady /></ItemPreviewProvider></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  disposers.push(() => vi.unstubAllGlobals())
  return { client, root, setVisible: (visible: boolean) => intersect?.(visible) }
}

it("retains mounted Widget views after a catalog refresh fails", async () => {
  const { client, root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const content = root.querySelector("output")
  mocks.catalog.mockRejectedValue(new Error("Offline"))
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  expect(root.querySelector("output")).toBe(content)
  expect(root.textContent).toContain("Saved content")
  expect(root.textContent).toContain("loadWidgetsFailed")
})

it("retains mounted Widget views after the daemon disconnects", async () => {
  const { root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  const content = root.querySelector("output")
  daemonEvents.dispatchEvent(new Event("disconnected"))
  await vi.waitFor(() => expect(root.textContent).toContain("connectCliForWidgets"))
  expect(root.querySelector("output")).toBe(content)
  expect(root.textContent).toContain("Saved content")
})

it("removes a view when a successful catalog refresh confirms its definition was deleted", async () => {
  const { client, root } = mountGrid()
  await vi.waitFor(() => expect(root.textContent).toContain("Saved content"))
  mocks.catalog.mockResolvedValue([])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(root.textContent).toContain("widgetDefinitionMissing"))
  expect(root.querySelector("output")).toBeNull()
})

it("defers custom frames until visible and skips the data pipeline for data-free Widgets", async () => {
  const unbind = vi.fn()
  mocks.bind.mockReturnValue(unbind)
  const setAttribute = Element.prototype.setAttribute
  // Isolate the view document from the host lifecycle and data request checks.
  vi.spyOn(HTMLIFrameElement.prototype, "setAttribute").mockImplementation(function (this: HTMLIFrameElement, name, value) {
    if (name === "src")
      setAttribute.call(this, "srcdoc", "<!doctype html>")
    setAttribute.call(this, name, value)
  })
  const customManifest = { ...manifest, color: "purple", view: undefined, hasData: false, url: "http://127.0.0.1:2333/widgets/clock/index.html" }
  const { client, root, setVisible } = mountGrid(customManifest, false)
  await vi.waitFor(() => expect(root.querySelector("article")).not.toBeNull())
  expect(root.querySelector("iframe")).toBeNull()
  setVisible(true)
  await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull())
  const frame = root.querySelector("iframe")
  await vi.waitFor(() => expect(mocks.bind).toHaveBeenCalledExactlyOnceWith(frame))
  const post = vi.spyOn(frame!.contentWindow!, "postMessage")
  frame!.dispatchEvent(new Event("load"))
  expect(post).toHaveBeenCalledWith({ type: "newsnext.widget.theme", version: 1, theme: "purple" }, "*")
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ready", stale: false, queries: {} }), "*")
  post.mockClear()
  window.dispatchEvent(new MessageEvent("message", { source: frame!.contentWindow, data: { type: "newsnext.widget.theme.ready", version: 1 } }))
  expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.theme", version: 1, theme: "purple" }, "*")
  post.mockClear()
  mocks.catalog.mockResolvedValue([{ ...customManifest, color: "teal" }])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith({ type: "newsnext.widget.theme", version: 1, theme: "teal" }, "*"))
  expect(root.querySelector("iframe")).toBe(frame)
  expect(mocks.snapshot).not.toHaveBeenCalled()
  expect(mocks.data).not.toHaveBeenCalled()
  setVisible(false)
  await Promise.resolve()
  expect(root.querySelector("iframe")).toBe(frame)
  expect(unbind).not.toHaveBeenCalled()
  mocks.catalog.mockResolvedValue([manifest])
  await client.invalidateQueries({ queryKey: ["widget-catalog"] })
  await vi.waitFor(() => expect(root.querySelector("iframe")).toBeNull())
  expect(unbind).toHaveBeenCalledOnce()
})
