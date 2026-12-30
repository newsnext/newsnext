/** @jest-environment happy-dom */
import type { NewsItem } from "@/types/feed"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { createMemo, createSignal, flush, Show, useContext } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { CardIdentityContext, useCardIdentity } from "@/components/card-shell/card-identity"
import { NewsItemLink } from "@/components/live-card/news-item-row"
import { WidgetPreviewBridge } from "@/components/next-layer/widget-preview-bridge"
import { getCardRows } from "@/lib/feed/item-layout"
import { ItemPreviewProvider } from "./item-preview-provider"

const mocks = vi.hoisted(() => ({ mark: vi.fn(), ranking: vi.fn() }))
vi.mock("@/store/read-items", () => ({ useMarkItemRead: () => mocks.mark, useItemRead: () => ({ read: () => false, mark: mocks.mark }) }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: "Mod+J" }) }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/feed/ranking-history", () => ({ fetchRankingHistory: mocks.ranking }))
vi.mock("@/components/preview/item-preview", () => ({
  ItemPreview: (props: { item: NewsItem, position?: number, pictureIndex: number, onPictureIndexChange: (index: number) => void, onOpen: () => void, rankingHistory?: unknown }) => {
    const identity = useCardIdentity()
    const images = useContext(ImageRequestContext)
    return (
      <section data-preview data-position={props.position} data-url={props.item.url} data-color={identity.color} data-title={identity.title[0]} data-icon={identity.icon} data-badge={identity.badge} data-owned={String(identity.appOwnedIcon)} data-feed={images.feedId} data-image-active={images.active} data-picture={props.pictureIndex} data-history={JSON.stringify(props.rankingHistory)}>
        <span>{props.item.content?.text}</span>
        <button data-cycle onClick={() => props.onPictureIndexChange(props.pictureIndex + 1)}>Next picture</button>
        <button data-expand onClick={props.onOpen}>Expand</button>
      </section>
    )
  },
  ItemPreviewDialog: (props: { item: NewsItem, open: boolean, index: number, onNextItem?: () => void, onClose: () => void }) => (
    <section data-modal hidden={!props.open} data-url={props.item.url} data-picture={props.index}>
      <span>{props.item.content?.text}</span>
      <button data-next onClick={() => props.onNextItem?.()}>Next item</button>
      <button data-close onClick={props.onClose}>Close</button>
    </section>
  ),
}))
const first: NewsItem = { id: "article-one", url: "https://example.com/one", title: ["First"], content: { text: "LiveCard body" } }
const second: NewsItem = { id: "article-two", url: "https://example.com/two", title: ["Second"], content: { text: "Next item body" } }
const widgetItem: NewsItem = { url: "https://example.com/widget", title: ["Widget article"], content: { text: "Widget body" } }
const target = { type: "newsnext.widget.preview", version: 1, action: "enter", path: ["story"], revision: 1000, url: widgetItem.url, rect: { x: 5, y: 10, width: 100, height: 20 } }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
function mount(rowMetadata?: unknown, widgetMetadata: unknown = { title: ["Original feed"] }) {
  const iframe = document.createElement("iframe")
  Object.defineProperty(iframe, "contentWindow", { value: { postMessage: vi.fn() } })
  Object.defineProperties(iframe, { clientWidth: { value: 600 }, clientHeight: { value: 300 } })
  vi.spyOn(iframe, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 80, 600, 300))
  const otherFrame = document.createElement("iframe")
  Object.defineProperty(otherFrame, "contentWindow", { value: { postMessage: vi.fn() } })
  const [showRow, setShowRow] = createSignal(true)
  const [rowItem, setRowItem] = createSignal(first)
  const rows = createMemo(() => getCardRows([{ value: rowItem(), position: 7, metadata: rowMetadata }, { value: second, position: 9 }], { feedId: "test:feed" }))
  const [widgetActive, setWidgetActive] = createSignal(true)
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => (
    <ItemPreviewProvider>
      <input data-draft />
      <ImageRequestContext value={{ feedId: "test:feed" }}>
        <CardIdentityContext value={{ title: ["Feed"], color: "blue" }}>
          <Show when={showRow()}><NewsItemLink row={rows()[0]!} previewItems={rows()} previewIndex={0} rankingHistory={{ cardId: "card", feedVersion: 1, params: {} }}>First</NewsItemLink></Show>
          <NewsItemLink row={rows()[1]!}>Second</NewsItemLink>
        </CardIdentityContext>
      </ImageRequestContext>
      <CardIdentityContext value={{ title: ["Widget"], color: "purple", icon: "/widget.svg", appOwnedIcon: true, badge: "/badge.png" }}>
        <WidgetPreviewBridge iframe={iframe} active={widgetActive()} revision={1000} data={{ story: { value: widgetItem, feedId: "widget:feed", metadata: widgetMetadata } }} />
      </CardIdentityContext>
      <CardIdentityContext value={{ title: ["Other Widget"], color: "green" }}>
        <WidgetPreviewBridge iframe={otherFrame} active revision={2000} />
      </CardIdentityContext>
    </ItemPreviewProvider>
  ), root))
  flush()
  return { root, iframe, setShowRow, setWidgetActive, setRowItem }
}
function send(iframe: HTMLIFrameElement, data: object = target) {
  window.dispatchEvent(new MessageEvent("message", { source: iframe.contentWindow, data }))
  flush()
}
const visibleHover = () => document.querySelector<HTMLElement>("[data-slot=hover-card-content][data-open] [data-preview]")
const visibleModal = () => document.querySelector<HTMLElement>("[data-modal]:not([hidden])")
const waitForHover = (url: string) => vi.waitFor(() => expect(visibleHover()?.dataset.url).toBe(url))
function hoverFirst(root: HTMLElement) {
  root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
  flush()
}

it("keeps native and framed articles visible when the Feed title has no text", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root, iframe } = mount({ title: [] }, { title: [" "], icon: "/custom.svg" })
  hoverFirst(root)
  await waitForHover(first.url)
  expect(visibleHover()?.dataset.title).toBe("Feed")
  send(iframe)
  expect(visibleHover()?.dataset.url).toBe(widgetItem.url)
  expect(visibleHover()?.dataset.title).toBe("Widget")
  expect(visibleHover()?.dataset.icon).toBe("/custom.svg")
})

it("keeps valid source fields when History and custom Widgets include other metadata", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root, iframe } = mount(
    { title: ["Selected source"], badge: "/card.svg", desc: "A card", home: "https://example.com" },
    { title: "From Widget", icon: "/source.svg", info: { author: { name: {} } } },
  )
  hoverFirst(root)
  await waitForHover(first.url)
  expect(visibleHover()?.dataset.title).toBe("Selected source")
  send(iframe)
  expect(visibleHover()?.dataset).toMatchObject({ title: "From Widget", icon: "/source.svg", owned: "false", badge: "/badge.png" })
})

it("uses one host when switching between LiveCard and Widget and retains unrelated DOM", async () => {
  mocks.ranking.mockResolvedValue([])
  const listen = vi.spyOn(window, "addEventListener")
  const { root, iframe } = mount()
  const draft = root.querySelector<HTMLInputElement>("[data-draft]")!
  draft.value = "Retained draft"
  hoverFirst(root)
  await waitForHover(first.url)
  expect(visibleHover()?.dataset.color).toBe("blue")
  const surface = document.querySelector("[data-slot=hover-card-content]")
  send(iframe)
  expect(visibleHover()?.dataset.url).toBe(widgetItem.url)
  expect(document.querySelector("[data-slot=hover-card-content]")).toBe(surface)
  expect(visibleHover()?.dataset).toMatchObject({ color: "purple", title: "Original feed", icon: "/widget.svg", owned: "true", badge: "/badge.png" })
  expect(visibleHover()?.dataset.feed).toBe("widget:feed")
  expect(document.querySelectorAll("[data-slot=hover-card-content]")).toHaveLength(1)
  expect(listen.mock.calls.filter(([type]) => type === "message")).toHaveLength(1)
  expect(root.querySelector("[data-draft]")).toBe(draft)
  expect(draft.value).toBe("Retained draft")
  expect(mocks.mark).not.toHaveBeenCalled()
})

it("switches open previews immediately without replaying presence or retaining the old picture", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root, iframe } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  const surface = document.querySelector<HTMLElement>("[data-slot=hover-card-content]")!
  expect(visibleHover()?.dataset.position).toBe("7")
  const viewport = surface.querySelector<HTMLElement>("[data-slot=popup-viewport]")!
  viewport.scrollTop = 80
  document.querySelector<HTMLButtonElement>("[data-cycle]")!.click()
  flush()
  expect(visibleHover()?.dataset.picture).toBe("1")
  const triggers = root.querySelectorAll("[data-preview-trigger]")
  triggers[0]!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  triggers[1]!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
  flush()
  expect(visibleHover()?.dataset.url).toBe(second.url)
  expect(visibleHover()?.dataset.position).toBeUndefined()
  expect(visibleHover()?.dataset.picture).toBe("0")
  expect(viewport.scrollTop).toBe(0)
  expect(surface.querySelector("[data-slot=popup-viewport]")).toBe(viewport)
  expect(document.querySelector("[data-slot=hover-card-content]")).toBe(surface)
  send(iframe)
  expect(visibleHover()?.dataset.url).toBe(widgetItem.url)
  hoverFirst(root)
  expect(visibleHover()?.dataset.url).toBe(first.url)
  await new Promise(resolve => setTimeout(resolve, 150))
  flush()
  expect(surface.hasAttribute("data-open")).toBe(true)
  expect(mocks.mark).not.toHaveBeenCalled()
})

it.each(["left", "right"] as const)("keeps the shared preview open across the gap on the %s", async (side) => {
  const { root } = mount()
  const trigger = root.querySelector<HTMLElement>("[data-preview-trigger]")!
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 300, 100, 40))
  hoverFirst(root)
  await waitForHover(first.url)
  const surface = document.querySelector<HTMLElement>("[data-slot=hover-card-content]")!
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(side === "left" ? 0 : 404, 300, 296, 300))
  const move = (x: number, y: number) => document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX: x, clientY: y }))
  trigger.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  move(side === "left" ? 298 : 402, 320)
  await new Promise(resolve => setTimeout(resolve, 120))
  expect(visibleHover()?.dataset.url).toBe(first.url)
  move(800, 800)
  await vi.waitFor(() => expect(visibleHover()).toBeNull())
})
it("restarts the initial hover delay for a new pending item and cancels it on leave", async () => {
  const { root } = mount()
  const triggers = root.querySelectorAll("[data-preview-trigger]")
  hoverFirst(root)
  await new Promise(resolve => setTimeout(resolve, 200))
  triggers[0]!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  triggers[1]!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
  flush()
  await new Promise(resolve => setTimeout(resolve, 150))
  flush()
  expect(visibleHover()).toBeNull()
  triggers[1]!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  flush()
  await new Promise(resolve => setTimeout(resolve, 200))
  flush()
  expect(visibleHover()).toBeNull()
})

it("uses the initial delay again after an open preview has been dismissed", async () => {
  const { root } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  window.dispatchEvent(new Event("blur"))
  flush()
  expect(visibleHover()).toBeNull()
  root.querySelectorAll("[data-preview-trigger]")[1]!.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }))
  flush()
  expect(visibleHover()).toBeNull()
  await waitForHover(second.url)
})

async function closeByLeaving(root: HTMLElement) {
  root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }))
  flush()
  await vi.waitFor(() => expect(visibleHover()).toBeNull())
}

it("reopens across sources immediately within 300ms of a normal hover close", async () => {
  const { root, iframe } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  const clock = vi.spyOn(performance, "now").mockReturnValue(1000)
  await closeByLeaving(root)
  clock.mockReturnValue(1299)
  send(iframe)
  expect(visibleHover()?.dataset.url).toBe(widgetItem.url)
  expect(mocks.mark).not.toHaveBeenCalled()
})

it("restores the initial delay when the 300ms quick-reopen window expires", async () => {
  const { root, iframe } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  const clock = vi.spyOn(performance, "now").mockReturnValue(1000)
  await closeByLeaving(root)
  clock.mockReturnValue(1300)
  send(iframe)
  expect(visibleHover()).toBeNull()
  await waitForHover(widgetItem.url)
})

it.each(["Escape", "scroll", "blur", "source disposal"])("clears quick reopen on %s even after the hover has closed", async (action) => {
  const { root, iframe, setShowRow } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  vi.spyOn(performance, "now").mockReturnValue(1000)
  await closeByLeaving(root)
  if (action === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }))
  else if (action === "source disposal") setShowRow(false)
  else window.dispatchEvent(new Event(action))
  flush()
  send(iframe)
  expect(visibleHover()).toBeNull()
  await waitForHover(widgetItem.url)
})

it("clears a closed iframe preview's grace window on explicit sandbox dismissal", async () => {
  const { iframe } = mount()
  send(iframe)
  await waitForHover(widgetItem.url)
  vi.spyOn(performance, "now").mockReturnValue(1000)
  send(iframe, { type: target.type, version: 1, action: "leave" })
  await vi.waitFor(() => expect(visibleHover()).toBeNull())
  send(iframe, { type: target.type, version: 1, action: "dismiss" })
  send(iframe)
  expect(visibleHover()).toBeNull()
  await waitForHover(widgetItem.url)
})

it("does not keep quick reopen after dismissing an open preview with Escape", async () => {
  const { root, iframe } = mount()
  hoverFirst(root)
  await waitForHover(first.url)
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }))
  document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", code: "Escape", bubbles: true }))
  flush()
  expect(visibleHover()).toBeNull()
  send(iframe)
  expect(visibleHover()).toBeNull()
  await waitForHover(widgetItem.url)
})

it("opens directly with Space, navigates and resets the picture for each destination", async () => {
  mocks.ranking.mockResolvedValue([])
  const { root } = mount()
  const link = root.querySelector("a")!
  link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
  flush()
  expect(visibleModal()?.dataset.url).toBe(first.url)
  expect(mocks.mark).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: first.id || first.url })
  document.querySelector<HTMLButtonElement>("[data-next]")!.click()
  flush()
  expect(visibleModal()?.dataset.url).toBe(second.url)
  expect(visibleModal()?.dataset.picture).toBe("0")
  expect(mocks.mark).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: second.id || second.url })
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
  expect(mocks.mark).toHaveBeenLastCalledWith({ feedId: "widget:feed", itemId: widgetItem.url })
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
