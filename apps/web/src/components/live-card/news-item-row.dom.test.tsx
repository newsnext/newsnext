import type { JSX } from "@solidjs/web"
import type { NewsItem } from "@/types/feed"
import { render } from "@solidjs/web"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { NewsItemLink } from "./news-item-row"

const markItemRead = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock("@/store/read-items", () => ({ useItemRead: () => ({ read: () => false, mark: markItemRead }) }))
vi.mock("@/store/settings", () => ({ shortcutSettings: () => ({ toggleNextLayer: "Mod+J" }) }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/feed/ranking-history", () => ({ fetchRankingHistory: vi.fn() }))
vi.mock("@newsnext/ui/components/hover-card", () => ({
  HoverCard: (props: { children: JSX.Element, onOpenChange: (open: boolean) => void }) => <div data-hover onPointerEnter={() => props.onOpenChange(true)}>{props.children}</div>,
  HoverCardContent: (props: { children: JSX.Element }) => <div>{props.children}</div>,
  HoverCardTrigger: () => <span />,
}))
vi.mock("./news-item-preview", () => ({
  NewsItemPreview: (props: { onOpen: () => void }) => <button data-expand onClick={props.onOpen}>Expand</button>,
  NewsItemPreviewDialog: (props: { open: boolean, item: NewsItem, onNextItem?: () => void }) => <div data-dialog hidden={!props.open} data-url={props.item.url}><button data-next onClick={() => props.onNextItem?.()}>Next</button></div>,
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
  const items: NewsItem[] = [{ url: "https://example.com/one", title: [{ name: "One" }] }, { url: "https://example.com/two", title: [{ name: "Two" }] }]
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <NewsItemLink item={items[0]!} previewItems={items} previewIndex={0}>One</NewsItemLink>, root)
  await settle()
  return { root, link: root.querySelector("a")!, items }
}

it("marks original-link activations including modified and middle clicks", async () => {
  const { link, items } = await mountItem()
  for (const init of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
    link.dispatchEvent(new MouseEvent(init.button === 1 ? "auxclick" : "click", { bubbles: true, cancelable: true, ...init }))
  }
  link.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 2 }))
  const canceled = new MouseEvent("click", { bubbles: true, cancelable: true })
  canceled.preventDefault()
  link.dispatchEvent(canceled)
  expect(markItemRead).toHaveBeenCalledTimes(5)
  expect(markItemRead).toHaveBeenLastCalledWith(items[0]!.url)
})

it("leaves hover unread and marks expanded previews and each navigated item", async () => {
  const { root, link, items } = await mountItem()
  root.querySelector("[data-hover]")!.dispatchEvent(new PointerEvent("pointerenter"))
  await settle()
  expect(markItemRead).not.toHaveBeenCalled()
  root.querySelector<HTMLButtonElement>("[data-expand]")!.click()
  await settle()
  expect(markItemRead).toHaveBeenLastCalledWith(items[0]!.url)
  root.querySelector<HTMLButtonElement>("[data-next]")!.click()
  await settle()
  expect(root.querySelector("[data-dialog]")!.getAttribute("data-url")).toBe(items[1]!.url)
  expect(markItemRead).toHaveBeenLastCalledWith(items[1]!.url)
  link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
  await settle()
  expect(markItemRead).toHaveBeenLastCalledWith(items[0]!.url)
})
