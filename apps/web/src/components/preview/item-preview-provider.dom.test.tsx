import type { NewsItem } from "@/types/feed"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { createSignal, flush, Show, useContext } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { LiveCardIdentityContext, useLiveCardIdentity } from "@/components/live-card/live-card-identity-context"
import { NewsItemLink } from "@/components/live-card/news-item-row"
import { WidgetPreviewBridge } from "@/components/next-layer/widget-preview-bridge"
import { ItemPreviewProvider } from "./item-preview-provider"

const mocks = vi.hoisted(() => ({ mark: vi.fn(), ranking: vi.fn() }))
vi.mock("@/store/read-items", () => ({ useMarkItemRead: () => mocks.mark, useItemRead: () => ({ read: () => false, mark: mocks.mark }) }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: "Mod+J" }) }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/feed/ranking-history", () => ({ fetchRankingHistory: mocks.ranking }))
vi.mock("@/components/preview/item-preview", () => ({
  ItemPreview: (props: { item: NewsItem, pictureIndex: number, onPictureIndexChange: (index: number) => void, onOpen: () => void, rankingHistory?: unknown }) => {
    const identity = useLiveCardIdentity()
    const images = useContext(ImageRequestContext)
    return (
      <section data-preview data-url={props.item.url} data-color={identity.color} data-feed={images.feedId} data-image-active={images.active} data-picture={props.pictureIndex} data-history={JSON.stringify(props.rankingHistory)}>
        <span>{props.item.content?.text}</span>
        <button data-cycle onClick={() => props.onPictureIndexChange(props.pictureIndex + 1)}>Next picture</button>
        <button data-expand onClick={props.onOpen}>Expand</button>
      </section>
    )
  },
  ItemPreviewDialog: (props: { item: NewsItem, open: boolean, index: number, onNextItem?: () => void, onClose: (origin?: DOMRect) => void }) => (
    <section data-modal hidden={!props.open} data-url={props.item.url} data-picture={props.index}>
      <span>{props.item.content?.text}</span>
      <button data-next onClick={() => props.onNextItem?.()}>Next item</button>
      <button data-close onClick={() => props.onClose(new DOMRect())}>Close</button>
    </section>
  ),
}))
const first: NewsItem = { url: "https://example.com/one", title: ["First"], content: { text: "LiveCard body" } }
const second: NewsItem = { url: "https://example.com/two", title: ["Second"], content: { text: "Next item body" } }
const widgetItem: NewsItem = { url: "https://example.com/widget", title: ["Widget article"], content: { text: "Widget body" } }
const target = { type: "newsnext.widget.preview", version: 1, action: "enter", query: "originals", index: 0, revision: 1000, url: widgetItem.url, rect: { x: 5, y: 10, width: 100, height: 20 } }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
function mount() {
  const iframe = document.createElement("iframe")
  Object.defineProperty(iframe, "contentWindow", { value: { postMessage: vi.fn() } })
  Object.defineProperties(iframe, { clientWidth: { value: 600 }, clientHeight: { value: 300 } })
  vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 80, 600, 300))
  const otherFrame = document.createElement("iframe")
  Object.defineProperty(otherFrame, "contentWindow", { value: { postMessage: vi.fn() } })
  const [showRow, setShowRow] = createSignal(true)
  const [rowItem, setRowItem] = createSignal(first)
  const [widgetActive, setWidgetActive] = createSignal(true)
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => (
    <ItemPreviewProvider>
      <input data-draft />
      <LiveCardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
        <Show when={showRow()}><NewsItemLink item={rowItem()} previewItems={[rowItem(), second]} previewIndex={0} rankingHistory={{ cardId: "card", feedVersion: 1, params: {} }}>First</NewsItemLink></Show>
        <NewsItemLink item={second}>Second</NewsItemLink>
      </LiveCardIdentityContext>
      <WidgetPreviewBridge iframe={iframe} active={widgetActive()} revision={1000} queries={{ originals: { items: [{ value: widgetItem, feedId: "widget:feed", metadata: { title: ["Original feed"] } }] } }} title="Widget" color="purple" />
      <WidgetPreviewBridge iframe={otherFrame} active revision={2000} queries={{}} title="Other Widget" color="green" />
    </ItemPreviewProvider>
  ), root))
  flush()
  return { root, iframe, setShowRow, setWidgetActive, setRowItem }
}
function send(iframe: HTMLIFrameElement, data: object = target) {
  window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data }))
  flush()
}
const visibleHover = () => document.querySelector<HTMLElement>("[data-slot=hover-card-content][data-expanded] [data-preview]")
const visibleModal = () => document.querySelector<HTMLElement>("[data-modal]:not([hidden])")
const waitForHover = (url: string) => vi.waitFor(() => expect(visibleHover()?.dataset.url).toBe(url))
function hoverFirst(root: HTMLElement) {
  root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
  flush()
}

it("uses one host when switching between LiveCard and Widget and retains unrelated DOM", async () => {
  mocks.ranking.mockResolvedValue([])
  const listen = vi.spyOn(window, "addEventListener")
  const { root, iframe } = mount()
  const draft = root.querySelector<HTMLInputElement>("[data-draft]")!
  draft.value = "Retained draft"
  hoverFirst(root)
  await waitForHover(first.url)
  expect(visibleHover()?.dataset.color).toBe("blue")
  send(iframe)
  expect(visibleHover()).toBeNull()
  await waitForHover(widgetItem.url)
  expect(visibleHover()?.dataset.color).toBe("purple")
  expect(visibleHover()?.dataset.feed).toBe("widget:feed")
  expect(document.querySelectorAll("[data-slot=hover-card-content]")).toHaveLength(1)
  expect(listen.mock.calls.filter(([type]) => type === "message")).toHaveLength(1)
  expect(root.querySelector("[data-draft]")).toBe(draft)
  expect(draft.value).toBe("Retained draft")
  expect(mocks.mark).not.toHaveBeenCalled()
})

it("opens directly with Space, navigates and resets the picture for each destination", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root } = mount()
  const link = root.querySelector("a")!
  link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
  flush()
  expect(visibleModal()?.dataset.url).toBe(first.url)
  expect(mocks.mark).toHaveBeenLastCalledWith(first.url)
  document.querySelector<HTMLButtonElement>("[data-next]")!.click()
  flush()
  expect(visibleModal()?.dataset.url).toBe(second.url)
  expect(visibleModal()?.dataset.picture).toBe("0")
  expect(mocks.mark).toHaveBeenLastCalledWith(second.url)
})

it("reuses the modal across sources and ignores iframe dismissal after expansion", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root, iframe, setWidgetActive } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  document.querySelector<HTMLButtonElement>("[data-cycle]")!.click()
  flush()
  expect(visibleHover()?.dataset.picture).toBe("1")
  document.querySelector<HTMLButtonElement>("[data-expand]")!.click()
  flush()
  const modal = visibleModal()
  expect(modal?.dataset.picture).toBe("0")
  document.querySelector<HTMLButtonElement>("[data-close]")!.click()
  flush()
  send(iframe)
  await waitForHover(widgetItem.url)
  document.querySelector<HTMLButtonElement>("[data-expand]")!.click()
  flush()
  expect(visibleModal()).toBe(modal)
  expect(visibleModal()?.dataset.url).toBe(widgetItem.url)
  send(iframe, { type: target.type, version: 1, action: "dismiss" })
  expect(visibleModal()?.dataset.url).toBe(widgetItem.url)
  expect(mocks.mark).toHaveBeenLastCalledWith(widgetItem.url)
  setWidgetActive(false)
  flush()
  expect(visibleModal()).toBeNull()
})

it("ignores an old source's leave and late ranking result after switching sources", async () => {
  const ranking = Promise.withResolvers<Array<{ observedAt: number, position: number }>>()
  mocks.ranking.mockReturnValue(ranking.promise)
  const { root, iframe } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  send(iframe)
  root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  flush()
  await waitForHover(widgetItem.url)
  expect(mocks.ranking.mock.calls[0]?.[1]?.aborted).toBe(true)
  ranking.resolve([{ observedAt: Date.now(), position: 1 }])
  await Promise.resolve()
  flush()
  expect(visibleHover()?.dataset.url).toBe(widgetItem.url)
  expect(visibleHover()?.dataset.history).toBeUndefined()
})

it("dismisses the global surface when its source unmounts", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root, setShowRow } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  setShowRow(false)
  flush()
  expect(visibleHover()).toBeNull()
  expect(visibleModal()).toBeNull()
})

it("keeps an expanded snapshot readable across a background item update", () => {
  mocks.ranking.mockResolvedValue([])
  const { root, setRowItem } = mount()
  const link = root.querySelector("a")!
  const open = () => {
    link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
    flush()
  }
  open()
  expect(visibleModal()?.textContent).toContain("LiveCard body")
  setRowItem({ ...first, content: { text: "Refreshed body" } })
  flush()
  expect(visibleModal()?.textContent).toContain("LiveCard body")
  document.querySelector<HTMLButtonElement>("[data-close]")!.click()
  flush()
  open()
  expect(visibleModal()?.textContent).toContain("Refreshed body")
})
