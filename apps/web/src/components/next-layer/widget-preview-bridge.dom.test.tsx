/** @jest-environment happy-dom */
import type { NewsItem } from "@/types/feed"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { CardIdentityContext } from "@/components/card-shell/card-identity"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { WidgetPreviewBridge, widgetPreviewRect } from "./widget-preview-bridge"

const mocks = vi.hoisted(() => ({ mark: vi.fn(), request: vi.fn() }))
vi.mock("@/lib/widget/sdk-client", () => ({ widgets: { data: mocks.request, readSnapshot: mocks.request } }))
vi.mock("@/store/read-items", () => ({ useMarkItemRead: () => mocks.mark }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/components/preview/item-preview", () => ({
  ItemPreview: (props: { item: NewsItem, onOpen: () => void }) => <button data-preview onClick={props.onOpen}>{props.item.content?.text ?? props.item.title.join(" ")}</button>,
  ItemPreviewDialog: (props: { open: boolean, item: NewsItem }) => <div data-expanded-preview hidden={!props.open}>{props.item.content?.text}</div>,
}))
const target = { type: "newsnext.widget.preview", version: 1, action: "enter", query: "feed", index: 0, revision: 1000, url: "https://example.com/a", rect: { x: 10, y: 15, width: 90, height: 20 } }
const item = { url: target.url, title: ["Original title"], content: { text: "Retained article body" } }
const saved = { feed: { items: [{ value: item, feedId: "rss:feed", metadata: { title: ["Feed"] } }] } }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
function frame(width = 600, height = 300) {
  const iframe = document.createElement("iframe")
  Object.defineProperty(iframe, "contentWindow", { value: { postMessage: vi.fn() } })
  Object.defineProperties(iframe, { clientWidth: { value: width }, clientHeight: { value: height } })
  vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 80, 600, 300))
  return iframe
}
function send(iframe: HTMLIFrameElement, data: object = target, source: MessageEventSource | null = iframe.contentWindow) {
  window.dispatchEvent(new MessageEvent("message", { source, data }))
  flush()
}
function mount() {
  const iframe = frame()
  const [active, setActive] = createSignal(true)
  const [queries, setQueries] = createSignal<Record<string, unknown>>(saved)
  const [revision, setRevision] = createSignal(1000)
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => (
    <ItemPreviewProvider>
      <CardIdentityContext value={{ title: ["Widget"], color: "purple" }}>
        <WidgetPreviewBridge iframe={iframe} active={active()} queries={queries()} revision={revision()} />
      </CardIdentityContext>
    </ItemPreviewProvider>
  ), root))
  flush()
  return { iframe, setActive, setQueries, setRevision }
}
const visiblePreview = () => document.querySelector("[data-slot=hover-card-content][data-open] [data-preview]")
const waitForPreview = () => vi.waitFor(() => expect(visiblePreview()?.textContent).toBe(item.content.text))

it("translates clipped iframe coordinates to the host viewport", () => {
  const iframe = frame()
  expect(widgetPreviewRect(iframe, { x: -10, y: 20, width: 40, height: 20 })).toEqual({ x: 100, y: 100, width: 30, height: 20 })
  expect(widgetPreviewRect(iframe, { x: 800, y: 20, width: 40, height: 20 })).toBeUndefined()
  vi.mocked(iframe.getBoundingClientRect).mockReturnValue(new DOMRect(100, 80, 300, 150))
  expect(widgetPreviewRect(iframe, { x: -10, y: 20, width: 40, height: 20 })).toEqual({ x: 100, y: 90, width: 15, height: 10 })
})
it.each([[0, 300], [600, 0]])("rejects a frame without a measurable %s x %s viewport", (width, height) => {
  expect(widgetPreviewRect(frame(width, height), target.rect)).toBeUndefined()
})
it("reuses complete snapshot data on first and repeated hovers without requesting Widget data", async () => {
  const { iframe } = mount()
  send(iframe, target, window)
  await new Promise(resolve => setTimeout(resolve, 330))
  expect(visiblePreview()).toBeNull()
  send(iframe)
  expect(document.querySelector("[data-preview]")).toBeNull()
  await waitForPreview()
  send(iframe, { type: target.type, version: 1, action: "dismiss" })
  expect(visiblePreview()).toBeNull()
  send(iframe)
  await waitForPreview()
  expect(mocks.request).not.toHaveBeenCalled()
  expect(mocks.mark).not.toHaveBeenCalled()
})
it("allows pointer travel into the preview and marks read only on expansion", async () => {
  const { iframe, setActive } = mount()
  send(iframe)
  await waitForPreview()
  const content = document.querySelector("[data-slot=hover-card-content]")!
  send(iframe, { type: target.type, version: 1, action: "leave" })
  content.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))
  content.querySelector("[data-slot=popup-viewport]")!.dispatchEvent(new Event("scroll"))
  await new Promise(resolve => setTimeout(resolve, 150))
  flush()
  expect(content.hasAttribute("data-open")).toBe(true)
  ;(visiblePreview() as HTMLButtonElement).click()
  flush()
  expect(document.querySelector("[data-expanded-preview]")?.textContent).toBe(item.content.text)
  expect(mocks.mark).toHaveBeenCalledWith({ feedId: "rss:feed", itemId: target.url })
  setActive(false)
  flush()
  await vi.waitFor(() => expect(document.querySelector("[data-expanded-preview]:not([hidden])")).toBeNull())
})
it("switches links within one iframe immediately while retaining the open surface", async () => {
  const { iframe, setQueries } = mount()
  const nextItem = { ...item, url: "https://example.com/b", content: { text: "Next article body" } }
  setQueries({ feed: { items: [{ value: item }, { value: nextItem }] } })
  flush()
  send(iframe)
  await waitForPreview()
  const content = document.querySelector("[data-slot=hover-card-content]")
  send(iframe, { type: target.type, version: 1, action: "leave" })
  send(iframe, { ...target, index: 1, url: nextItem.url, rect: { ...target.rect, y: 45 } })
  expect(visiblePreview()?.textContent).toBe(nextItem.content.text)
  expect(document.querySelector("[data-slot=hover-card-content]")).toBe(content)
  expect(mocks.mark).not.toHaveBeenCalled()
})
it.each(["leave", "blur", "refresh"])("cancels pending hover intent on %s", async (action) => {
  const { iframe, setQueries } = mount()
  send(iframe)
  if (action === "blur") window.dispatchEvent(new Event("blur"))
  else if (action === "refresh") setQueries({})
  else send(iframe, { type: target.type, version: 1, action: "leave" })
  flush()
  await new Promise(resolve => setTimeout(resolve, 350))
  expect(visiblePreview()).toBeNull()
})
it("keeps a focused preview clickable after a late iframe focusout message", async () => {
  const { iframe } = mount()
  send(iframe)
  await waitForPreview()
  const button = visiblePreview() as HTMLButtonElement
  button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
  button.focus()
  send(iframe, { type: target.type, version: 1, action: "leave" })
  await new Promise(resolve => setTimeout(resolve, 150))
  flush()
  expect(visiblePreview()).toBe(button)
  button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }))
  button.click()
  flush()
  expect(document.querySelector("[data-expanded-preview]:not([hidden])")?.textContent).toBe(item.content.text)
  expect(mocks.mark).toHaveBeenCalledWith({ feedId: "rss:feed", itemId: target.url })
})
it.each(["blur", "scroll", "dismiss"])("still dismisses a focused hover on %s", async (action) => {
  const { iframe } = mount()
  send(iframe)
  await waitForPreview()
  ;(visiblePreview() as HTMLButtonElement).focus()
  send(iframe, { type: target.type, version: 1, action: "leave" })
  if (action === "dismiss") send(iframe, { type: target.type, version: 1, action })
  else window.dispatchEvent(new Event(action))
  flush()
  expect(visiblePreview()).toBeNull()
  expect(mocks.mark).not.toHaveBeenCalled()
})
it("rejects stale URLs and missing references without falling back to a title", async () => {
  const { iframe } = mount()
  for (const change of [{ url: "https://example.com/other" }, { index: 1 }, { query: "missing" }, { revision: 999 }]) send(iframe, { ...target, ...change })
  await new Promise(resolve => setTimeout(resolve, 350))
  expect(document.querySelector("[data-preview]")).toBeNull()
  expect(mocks.request).not.toHaveBeenCalled()
})
it("dismisses a replaced snapshot and rejects old intent even for the same URL", async () => {
  const { iframe, setQueries, setRevision } = mount()
  send(iframe)
  await waitForPreview()
  setQueries({ feed: { items: [{ value: { ...item, content: { text: "Updated body" } } }] } })
  setRevision(2000)
  flush()
  expect(visiblePreview()).toBeNull()
  send(iframe)
  await new Promise(resolve => setTimeout(resolve, 350))
  expect(visiblePreview()).toBeNull()
  send(iframe, { ...target, revision: 2000 })
  await vi.waitFor(() => expect(visiblePreview()?.textContent).toBe("Updated body"))
})
