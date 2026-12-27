/** @jest-environment happy-dom */
import type { Window as HappyDOMWindow } from "happy-dom"
import type { NewsItem } from "@/types/feed"
import { ImageRequestContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { CardIdentityContext } from "@/components/card-shell/card-identity"
import { getCardRows } from "@/lib/feed/item-layout"
import { NewsItemLink } from "./news-item-row"

const markItemRead = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock("@/store/read-items", () => ({ useItemRead: () => ({ read: () => false, mark: markItemRead }), useMarkItemRead: () => markItemRead }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: "Mod+J" }) }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/feed/ranking-history", () => ({ fetchRankingHistory: vi.fn() }))
vi.mock("@/components/preview/item-preview", () => ({
  ItemPreview: (props: { onOpen: () => void }) => <button data-expand onClick={props.onOpen}>Expand</button>,
  ItemPreviewDialog: (props: { open: boolean, item: NewsItem, onNextItem?: () => void }) => <div data-dialog hidden={!props.open} data-url={props.item.url}><button data-next onClick={() => props.onNextItem?.()}>Next</button></div>,
}))

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  vi.clearAllMocks()
})
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
async function mountItem() {
  const items: NewsItem[] = [{ id: "article-one", url: "https://example.com/one", title: [{ name: "One" }] }, { id: "article-two", url: "https://example.com/two", title: [{ name: "Two" }] }]
  const rows = getCardRows(items.map((value, index) => ({ value, position: index + 1 })), { feedId: "test:feed" })
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <ItemPreviewProvider><ImageRequestContext value={{ feedId: "test:feed" }}><CardIdentityContext value={{ title: ["Feed"], color: "blue" }}><NewsItemLink row={rows[0]!} previewItems={rows} previewIndex={0}>One</NewsItemLink></CardIdentityContext></ImageRequestContext></ItemPreviewProvider>, root)
  await settle()
  return { root, link: root.querySelector("a")!, items }
}

it("marks original-link activations including modified and middle clicks", async () => {
  const navigation = (window as unknown as HappyDOMWindow).happyDOM.settings.navigation
  navigation.disableChildPageNavigation = true
  const { link, items } = await mountItem()
  for (const init of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
    link.dispatchEvent(new MouseEvent(init.button === 1 ? "auxclick" : "click", { bubbles: true, cancelable: true, ...init }))
  }
  link.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 }))
  const canceled = new MouseEvent("click", { bubbles: true, cancelable: true })
  canceled.preventDefault()
  link.dispatchEvent(canceled)
  expect(markItemRead).toHaveBeenCalledTimes(5)
  expect(markItemRead).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: items[0]!.id || items[0]!.url })
})

it("leaves hover unread and marks expanded previews and each navigated item", async () => {
  const { root, link, items } = await mountItem()
  root.querySelector("[data-preview-trigger]")!.dispatchEvent(new PointerEvent("pointerenter"))
  await vi.waitFor(() => expect(document.querySelector("[data-expand]")).not.toBeNull())
  expect(markItemRead).not.toHaveBeenCalled()
  document.querySelector<HTMLButtonElement>("[data-expand]")!.click()
  await settle()
  expect(markItemRead).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: items[0]!.id || items[0]!.url })
  document.querySelector<HTMLButtonElement>("[data-next]")!.click()
  await settle()
  expect(document.querySelector("[data-dialog]")!.getAttribute("data-url")).toBe(items[1]!.url)
  expect(markItemRead).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: items[1]!.id || items[1]!.url })
  link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
  await settle()
  expect(markItemRead).toHaveBeenLastCalledWith({ feedId: "test:feed", itemId: items[0]!.id || items[0]!.url })
})
