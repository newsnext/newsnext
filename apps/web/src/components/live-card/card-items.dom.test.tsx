/** @jest-environment happy-dom */
import type { FeedEntry, NewsItem } from "@newsnext/sdk/models"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { render } from "@solidjs/web"
import { createSignal, flush } from "solid-js"
import { expect, it, vi } from "bun:test"
import { CardIdentityContext } from "@/components/card-shell/card-identity"
import { ItemPreviewProvider } from "@/components/preview/item-preview-provider"
import { createLiveCard } from "@/lib/feed/live-cards"
import { daemonState } from "@/store/daemon-state"
import { CardNewsList } from "./card-items"

const mark = vi.hoisted(() => vi.fn())
const ranking = vi.hoisted(() => vi.fn(async () => []))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/store/read-items", () => ({ useMarkItemRead: () => mark, useItemRead: () => ({ read: () => false, mark }) }))
vi.mock("@/lib/feed/ranking-history", () => ({ fetchRankingHistory: ranking }))
vi.mock("@/components/preview/item-preview", () => ({
  ItemPreview: () => null,
  ItemPreviewDialog: (props: { item: NewsItem, position?: number, open: boolean, onNextItem?: () => void }) =>
    <button hidden={!props.open} data-next data-rank={props.position} onClick={() => props.onNextItem?.()}>{props.item.title}</button>,
}))

it("updates mounted rankings and preview navigation from daemon projections without renumbering or marking hidden items read", async () => {
  const items = ["First", "Hidden", "Third"].map((id, index) => ({ position: index + 1, value: { title: [id], id, url: `https://example.org/${id}` } }))
  const feed = createLiveCard({ cardId: "one", feedId: "news:hot", historyScopeId: "test", createdAt: 1, patch: {}, source: { title: "News", color: "red" } }, "board")
  const settings = createDefaultPersistedSettings()
  settings.shortcuts.toggleNextLayer = null
  daemonState.receive({ ...daemonState.snapshot, revision: 0, settings })
  const [visible, setVisible] = createSignal<FeedEntry[]>(items)
  const update = (rows: FeedEntry[] = items) => {
    setVisible(rows)
    flush()
  }
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360)
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <ItemPreviewProvider>
      <CardIdentityContext value={{ title: ["News"], color: "red" }}>
        <CardNewsList blockedCount={items.length - visible().length} feedKey={feed.id} fetching={false} presentationType="ranking" items={visible()} rankingHistory={{ cardId: feed.id, feedVersion: 1, params: {} }} />
      </CardIdentityContext>
    </ItemPreviewProvider>
  ), root)
  try {
    const rows = () => [...root.querySelectorAll("[data-news-item]")].map(link => link.textContent)
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "2Hidden", "3Third"]))
    update([items[0]!, items[2]!])
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "3Third"]))
    expect(mark).not.toHaveBeenCalled()
    root.querySelector("a")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
    flush()
    const next = () => root.querySelector<HTMLButtonElement>("[data-next]:not([hidden])")
    await vi.waitFor(() => expect(next()?.textContent).toBe("First"))
    update(items.slice(0, 1))
    await vi.waitFor(() => expect(rows()).toEqual(["1First"]))
    next()!.click()
    flush()
    expect(next()?.textContent).toBe("First")
    update([items[0]!, items[2]!])
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "3Third"]))
    next()!.click()
    flush()
    expect(next()?.textContent).toBe("Third")
    expect(next()?.dataset.rank).toBe("3")
    update([items[0]!, items[2]!])
    expect(next()?.textContent).toBe("Third")
    update()
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "2Hidden", "3Third"]))
    expect(next()?.textContent).toBe("Third")
    expect(next()?.dataset.rank).toBe("3")
    expect(mark).toHaveBeenCalledTimes(2)
    update(items.slice(0, 2))
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "2Hidden"]))
    expect(next()).toBeNull()
    update([])
    await vi.waitFor(() => expect(root.textContent).toBe("allItemsBlocked"))
    update()
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "2Hidden", "3Third"]))
    // Third moves down the source ranking while moving up the visible list.
    update([items[0]!, { ...items[2]!, position: 5 }])
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "5-2Third"]))
    expect(items.map(item => item.position)).toEqual([1, 2, 3])
  } finally {
    dispose()
    root.remove()
    height.mockRestore()
  }
})

it("keeps duplicate rows, navigates using each Feed and only requests the primary rank", async () => {
  const items = ["First", "Duplicate", "Other Feed"].map((title, index) => ({
    feedId: index < 2 ? "one:feed" : "two:feed",
    position: index * 2 + 1,
    value: { title: [title], id: "same", url: "https://example.org/same" },
  }))
  const settings = createDefaultPersistedSettings()
  settings.shortcuts.toggleNextLayer = null
  daemonState.receive({ ...daemonState.snapshot, revision: daemonState.snapshot.revision + 1, settings })
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360)
  const root = document.createElement("div")
  document.body.append(root)
  mark.mockClear()
  ranking.mockClear()
  const dispose = render(() => (
    <ItemPreviewProvider>
      <CardIdentityContext value={{ title: ["News"], color: "red" }}>
        <CardNewsList feedKey="news" fetching={false} presentationType="ranking" items={items} rankingHistory={{ cardId: "card", feedVersion: 1, params: {} }} />
      </CardIdentityContext>
    </ItemPreviewProvider>
  ), root)
  try {
    const rows = () => [...root.querySelectorAll("[data-news-item]")].map(link => link.textContent)
    await vi.waitFor(() => expect(rows()).toEqual(["1First", "3Duplicate", "5Other Feed"]))
    root.querySelector("a")!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
    flush()
    const next = () => root.querySelector<HTMLButtonElement>("[data-next]:not([hidden])")!
    expect(next().textContent).toBe("First")
    expect(next().dataset.rank).toBe("1")
    expect(mark).toHaveBeenLastCalledWith({ feedId: "one:feed", itemId: "same" })
    expect(ranking).toHaveBeenCalledTimes(1)
    next().click()
    flush()
    expect(next().textContent).toBe("Duplicate")
    expect(next().dataset.rank).toBeUndefined()
    expect(ranking).toHaveBeenCalledTimes(1)
    next().click()
    flush()
    expect(next().textContent).toBe("Other Feed")
    expect(next().dataset.rank).toBe("5")
    expect(mark).toHaveBeenLastCalledWith({ feedId: "two:feed", itemId: "same" })
  } finally {
    dispose()
    root.remove()
    height.mockRestore()
  }
})
