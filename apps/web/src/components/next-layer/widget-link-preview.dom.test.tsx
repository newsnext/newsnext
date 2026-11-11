import type { NewsItem } from "@/types/feed"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { loadWidgetLinkPreview, WidgetLinkPreview, widgetPreviewRect } from "./widget-link-preview"

const mocks = vi.hoisted(() => ({ latest: vi.fn(), mark: vi.fn() }))
vi.mock("@/lib/widget/sdk-client", () => ({ createDaemonClient: () => ({ history: { latest: mocks.latest } }) }))
vi.mock("@/store/read-items", () => ({ useMarkItemRead: () => mocks.mark }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/components/live-card/news-item-preview", () => ({
  NewsItemPreview: (props: { item: NewsItem, onOpen: () => void }) => <button data-preview onClick={props.onOpen}>{props.item.content?.text ?? props.item.title.join(" ")}</button>,
  NewsItemPreviewDialog: (props: { open: boolean }) => <div data-expanded-preview hidden={!props.open} />,
}))
const target = { type: "newsnext.widget.preview", version: 1, action: "enter", url: "https://example.com/a", title: "Original title", rect: { x: 10, y: 15, width: 90, height: 20 } }
const item = { url: target.url, title: [target.title], content: { text: "Retained article body" } }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})
function frame() {
  const iframe = document.createElement("iframe")
  Object.defineProperty(iframe, "contentWindow", { value: { postMessage: vi.fn() } })
  Object.defineProperties(iframe, { clientWidth: { value: 600 }, clientHeight: { value: 300 } })
  vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 80, 600, 300))
  return iframe
}
function send(iframe: HTMLIFrameElement, data = target, source: MessageEventSource | null = iframe.contentWindow) {
  window.dispatchEvent(new MessageEvent("message", { source, data }))
  flush()
}
it("translates clipped iframe coordinates to the host viewport", () => {
  const iframe = frame()
  expect(widgetPreviewRect(iframe, { x: -10, y: 20, width: 40, height: 20 })).toEqual({ x: 100, y: 100, width: 30, height: 20 })
  expect(widgetPreviewRect(iframe, { x: 800, y: 20, width: 40, height: 20 })).toBeUndefined()
})
it("resolves exact original URLs within the placement scope and continues through pages", async () => {
  mocks.latest.mockResolvedValueOnce({ items: [{ value: { ...item, url: "https://example.com/other" } }], hasMore: true, nextCursor: "next" })
  mocks.latest.mockResolvedValueOnce({ items: [{ value: item, feedId: "rss:feed", metadata: { title: ["Feed"] } }], hasMore: false })
  const result = await loadWidgetLinkPreview(target, ["selected"], new AbortController().signal)
  expect(result?.item.content?.text).toBe("Retained article body")
  expect(mocks.latest.mock.calls[1]?.[0]).toMatchObject({ cardIds: ["selected"], cursor: "next" })
  expect(await loadWidgetLinkPreview(target, [], new AbortController().signal)).toBeNull()
  expect(mocks.latest).toHaveBeenCalledTimes(2)
})
it("ignores foreign frames, waits for hover intent, reuses the LiveCard preview and marks read only on expansion", async () => {
  const iframe = frame()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [active, setActive] = createSignal(true)
  mocks.latest.mockResolvedValue({ items: [{ value: item, feedId: "rss:feed", metadata: { title: ["Feed"] } }], hasMore: false })
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><WidgetLinkPreview iframe={iframe} active={active()} cardIds={["selected"]} title="Widget" color="purple" /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  send(iframe, target, window)
  await new Promise(resolve => setTimeout(resolve, 330))
  expect(mocks.latest).not.toHaveBeenCalled()
  send(iframe)
  expect(mocks.latest).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(document.querySelector("[data-preview]")?.textContent).toBe("Retained article body"))
  expect(mocks.mark).not.toHaveBeenCalled()
  const content = document.querySelector("[data-slot=hover-card-content]")!
  window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data: { type: target.type, version: 1, action: "leave" } }))
  content.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))
  content.dispatchEvent(new Event("scroll"))
  await new Promise(resolve => setTimeout(resolve, 150))
  flush()
  expect(content.hasAttribute("data-expanded")).toBe(true)
  ;(document.querySelector("[data-preview]") as HTMLButtonElement).click()
  flush()
  expect(document.querySelector("[data-expanded-preview]")).not.toBeNull()
  expect(mocks.mark).toHaveBeenCalledWith(target.url)
  setActive(false)
  flush()
  await vi.waitFor(() => expect(document.querySelector("[data-expanded-preview]")).toBeNull())
})
it("cancels hover intent before a link is left", async () => {
  const iframe = frame()
  const client = new QueryClient()
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><WidgetLinkPreview iframe={iframe} active cardIds={["selected"]} title="Widget" color="purple" /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  send(iframe)
  window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data: { type: target.type, version: 1, action: "leave" } }))
  flush()
  await new Promise(resolve => setTimeout(resolve, 350))
  expect(mocks.latest).not.toHaveBeenCalled()
})
