/** @jest-environment happy-dom */
import type { BoardPlacement } from "./board-placement"
import type { LiveCardProps } from "@/components/live-card"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { expect, it, onTestFinished, vi } from "bun:test"

const fetchCatalog = vi.fn(async () => [
  { id: "demo:all", name: "All items", source: { title: "Demo" }, metadata: { title: ["All"] } },
  { id: "demo:local", source: { title: "Demo" }, metadata: { title: ["Local"], description: "Neighborhood" } },
])
const createLiveCard = vi.fn(async () => ({ cardId: "new-card" }))
vi.mock("@/hooks/use-feed-icon", () => ({ useFeedIcon: () => () => undefined }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", () => ({ daemonCall: fetchCatalog }))
vi.mock("@/store/board", () => ({ createLiveCard }))
vi.mock("@/components/live-card", () => ({
  LiveCard: (props: LiveCardProps) => (
    <button
      ref={props.nodeRef}
      data-preview={props.feed.feedId}
      onClick={() => {
        if (props.target.kind !== "draft") throw new Error("Expected a draft")
        props.target.onPatchChange({ metadata: { title: ["Edited"] } })
        props.target.onPatchChange({ metadata: { title: undefined, desc: "Custom" } })
        props.target.onPatchChange({ params: { scope: "latest" } })
        props.target.onPatchChange({ params: {} })
        props.target.onPatchChange({ params: { limit: 5 } })
      }}
    >
      {props.feed.metadata.title?.[0] as string}
    </button>
  ),
}))
const { AddCardDialog } = await import("./add-card-dialog")

function mountDialog() {
  const client = new QueryClient()
  createLiveCard.mockClear()
  const close = vi.fn()
  const onCreated = vi.fn(async (_placement: BoardPlacement) => {})
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <AddCardDialog board={{ id: "main", name: "Main" }} onClose={close} onCreated={onCreated} />
    </QueryClientProvider>
  ), root)
  onTestFinished(() => {
    dispose()
    client.clear()
    root.remove()
  })
  return { close, onCreated }
}

it("keeps mobile feed selection out of the search field", async () => {
  const media = window.matchMedia("(pointer: coarse)")
  Object.defineProperty(media, "matches", { value: true })
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media)
  onTestFinished(() => matchMedia.mockRestore())
  mountDialog()
  await vi.waitFor(() => expect(document.querySelectorAll("[role=option]")).toHaveLength(2))
  const dialog = document.querySelector<HTMLElement>("[role=dialog]")!
  const input = dialog.querySelector("input")!
  expect(input.autofocus).toBe(false)
  input.focus()
  expect(document.activeElement).toBe(input)
  dialog.querySelectorAll<HTMLElement>("[role=option]")[1]!.click()
  await vi.waitFor(() => expect(dialog.querySelector("[data-preview='demo:local']")).not.toBeNull())
  expect(document.activeElement).toBe(dialog)
})

it("previews a feed and keeps edits per feed until explicit creation", async () => {
  const { onCreated } = mountDialog()
  const options = () => document.querySelectorAll<HTMLElement>("[role=option]")
  await vi.waitFor(() => expect(options()).toHaveLength(2))
  expect(fetchCatalog).toHaveBeenCalledWith("app.feedCatalog", {}, expect.anything())
  const input = document.querySelector("input")!
  function search(query: string) {
    input.value = query
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const preview = () => document.querySelector<HTMLButtonElement>("[data-preview]")!
  await vi.waitFor(() => expect(preview()?.dataset.preview).toBe("demo:all"))
  options()[1]!.click()
  await vi.waitFor(() => expect(preview()?.dataset.preview).toBe("demo:local"))
  preview().click()
  await vi.waitFor(() => expect(preview()?.textContent).toBe("Edited"))
  options()[0]!.click()
  await vi.waitFor(() => expect(preview()?.textContent).toBe("All"))
  search("neighborhood")
  await vi.waitFor(() => expect(document.querySelector("[role=option][data-highlighted]")?.textContent).toContain("Local"))
  const selected = document.querySelector<HTMLElement>("[role=option][data-highlighted]")!
  expect(selected.title).toContain("demo:local")
  expect(selected.textContent).not.toContain("demo:local")
  expect(createLiveCard).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(preview()?.textContent).toBe("Edited"))
  const add = [...document.querySelectorAll("button")].find(button => button.textContent?.includes("addCardToBoard"))!
  search("no-match")
  await vi.waitFor(() => expect(add.disabled).toBe(true))
  expect(preview()).toBeNull()
  search("demo:local")
  await vi.waitFor(() => expect(add.disabled).toBe(false))
  add.click()
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  expect(onCreated.mock.calls[0]![0]).toEqual({ boardId: "main", layer: "now", id: "new-card", preview: preview() })
  expect(createLiveCard).toHaveBeenCalledExactlyOnceWith({ boardId: "main", feedId: "demo:local", patch: { metadata: { title: ["Edited"], desc: "Custom" }, params: { limit: 5 } } })
})

it("keeps the edited preview on failure and starts one placement on retry", async () => {
  const { close, onCreated } = mountDialog()
  await vi.waitFor(() => expect(document.querySelector("[data-preview]")).toBeTruthy())
  const preview = document.querySelector<HTMLButtonElement>("[data-preview]")!
  preview.click()
  await vi.waitFor(() => expect(preview.textContent).toBe("Edited"))
  const add = [...document.querySelectorAll("button")].find(button => button.textContent?.includes("addCardToBoard"))!
  createLiveCard.mockRejectedValueOnce(new Error("Save failed"))
  add.click()
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toBe("Save failed"))
  expect(onCreated).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(preview.textContent).toBe("Edited")
  add.click()
  add.click()
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
  expect(onCreated.mock.calls[0]![0].preview).toBe(preview)
  expect(createLiveCard).toHaveBeenCalledTimes(2)
})

it("finds a feed by source and definition name in either order", async () => {
  fetchCatalog.mockResolvedValueOnce([
    { id: "jike:search", name: "动态搜索", source: { title: "即刻" }, metadata: { title: ["OpenAI"] } },
    { id: "xiaohongshu:search", name: "笔记搜索", source: { title: "小红书" }, metadata: { title: ["咖啡"] } },
  ])
  mountDialog()
  await vi.waitFor(() => expect(document.querySelectorAll("[role=option]")).toHaveLength(2))
  const input = document.querySelector("input")!
  const options = Array.from(document.querySelectorAll("[role=option]"), option => option.textContent)
  expect(options).toEqual(["动态搜索即刻", "笔记搜索小红书"])
  expect(document.querySelector("[data-preview]")?.textContent).toBe("OpenAI")
  for (const [query, id] of [["小红书 搜索", "xiaohongshu:search"], ["搜索 即刻", "jike:search"]] as const) {
    input.value = query
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector<HTMLElement>("[data-preview]")?.dataset.preview).toBe(id))
  }
})
