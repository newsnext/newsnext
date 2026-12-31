/** @jest-environment happy-dom */
import type { BoardPlacement } from "./board-placement"
import type { LiveCardProps } from "@/components/live-card"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { expect, it, onTestFinished, vi } from "bun:test"

const allFeed = { id: "demo:all", name: "All items", source: { title: "Demo" }, metadata: { title: ["All"] } }
const localFeed = { id: "demo:local", source: { title: "Demo" }, metadata: { title: ["Local"], description: "Neighborhood" } }
const fetchCatalog = vi.fn(async () => [allFeed, localFeed])
const createLiveCard = vi.fn(async () => ({ id: "new-card" }))
vi.mock("@/hooks/use-feed-icon", () => ({ useFeedIcon: () => () => undefined }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", () => ({ daemonCall: fetchCatalog }))
vi.mock("@/lib/actions", () => ({ actions: { liveCard: { create: createLiveCard } } }))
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

async function mountDialog(narrow = false) {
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
  await vi.waitFor(() => expect(document.querySelector(narrow ? "[role=dialog] button[aria-expanded=false]" : "[data-preview]")).toBeTruthy())
  const dialog = document.querySelector<HTMLElement>("[role=dialog]")!
  const input = dialog.querySelector("input")!
  const add = [...dialog.querySelectorAll("button")].find(button => button.textContent?.includes("addCardToBoard"))!
  const options = dialog.querySelectorAll<HTMLElement>("[role=option]")
  const preview = () => dialog.querySelector<HTMLButtonElement>("[data-preview]")
  function search(query: string) {
    input.value = query
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  return { client, close, onCreated, dialog, input, add, options, preview, search }
}

it("keeps mobile feed selection out of the search field", async () => {
  const media = window.matchMedia("(pointer: coarse)")
  Object.defineProperty(media, "matches", { value: true })
  const matchMedia = vi.spyOn(window, "matchMedia").mockReturnValue(media)
  onTestFinished(() => matchMedia.mockRestore())
  const { dialog, input, options, preview, search } = await mountDialog(true)
  expect(input.autofocus).toBe(false)
  input.focus()
  expect(document.activeElement).toBe(input)
  options[1]!.click()
  await vi.waitFor(() => expect(document.activeElement).toBe(dialog))
  expect(preview()).toBeNull()
  const toggle = () => dialog.querySelector<HTMLButtonElement>("button[aria-expanded]")!
  toggle().click()
  await vi.waitFor(() => expect(preview()?.dataset.preview).toBe("demo:local"))
  const pane = dialog.querySelector("aside")!
  expect(pane.hidden).toBe(false)
  const editor = preview()
  input.focus()
  await vi.waitFor(() => expect(pane.hidden).toBe(true))
  toggle().click()
  await vi.waitFor(() => expect(pane.hidden).toBe(false))
  expect(preview()).toBe(editor)
  toggle().click()
  search("nothing")
  await vi.waitFor(() => expect(toggle()).toBeNull())
  expect(pane.hidden).toBe(true)
  search("Neighborhood")
  await vi.waitFor(() => expect(toggle()).not.toBeNull())
  expect(preview()).toBeNull()
})

it("previews a feed and keeps edits per feed until explicit creation", async () => {
  const { onCreated, dialog, options, preview, add, search } = await mountDialog()
  expect(options).toHaveLength(2)
  expect(fetchCatalog).toHaveBeenCalledWith("app.feedCatalog", {}, expect.anything())
  expect(preview()?.dataset.preview).toBe("demo:all")
  options[1]!.click()
  await vi.waitFor(() => expect(preview()?.dataset.preview).toBe("demo:local"))
  preview()!.click()
  await vi.waitFor(() => expect(preview()?.textContent).toBe("Edited"))
  options[0]!.click()
  await vi.waitFor(() => expect(preview()?.textContent).toBe("All"))
  search("neighborhood")
  await vi.waitFor(() => expect(preview()?.textContent).toBe("Edited"))
  const selected = dialog.querySelector<HTMLElement>("[role=option][data-highlighted]")!
  expect(selected.textContent).toBe("Local")
  expect(selected.title).toContain("demo:local")
  expect(createLiveCard).not.toHaveBeenCalled()
  search("no-match")
  await vi.waitFor(() => expect(add.disabled).toBe(true))
  expect(dialog.querySelector("aside")?.hidden).toBe(true)
  expect(add.closest("[hidden]")).not.toBeNull()
  expect(preview()).toBeNull()
  search("demo:local")
  await vi.waitFor(() => expect(add.disabled).toBe(false))
  add.click()
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
  expect(onCreated.mock.calls[0]![0]).toEqual({ boardId: "main", kind: "card", id: "new-card", preview: preview() })
  expect(createLiveCard).toHaveBeenCalledExactlyOnceWith({ boardId: "main", feedId: "demo:local", metadata: { title: ["Edited"], desc: "Custom" }, params: { limit: 5 } })
})

it("keeps the edited preview on failure and starts one placement on retry", async () => {
  const { close, onCreated, dialog, preview, add } = await mountDialog()
  const draft = preview()!
  draft.click()
  await vi.waitFor(() => expect(draft.textContent).toBe("Edited"))
  createLiveCard.mockRejectedValueOnce(new Error("Save failed"))
  add.click()
  await vi.waitFor(() => expect(dialog.querySelector("[role=alert]")?.textContent).toBe("Save failed"))
  expect(onCreated).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()
  expect(draft.textContent).toBe("Edited")
  add.click()
  add.click()
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
  expect(onCreated.mock.calls[0]![0].preview).toBe(draft)
  expect(createLiveCard).toHaveBeenCalledTimes(2)
})

it("groups feeds by source ID in catalog order and navigates across groups", async () => {
  fetchCatalog.mockResolvedValueOnce([
    allFeed,
    { id: "other:top", name: "Top", source: { title: "Demo" }, metadata: { title: ["Top"] } },
    localFeed,
  ])
  const { dialog, input, preview } = await mountDialog()
  const groups = dialog.querySelectorAll("[role=listbox] [role=group]")
  const rows = Array.from(groups, group => Array.from(group.querySelectorAll("[role=option]"), item => item.textContent))
  expect(rows).toEqual([["All items", "Local"], ["Top"]])
  expect(preview()?.dataset.preview).toBe("demo:all")
  for (const id of ["demo:local", "other:top"]) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await vi.waitFor(() => expect(preview()?.dataset.preview).toBe(id))
  }
})

it("updates the highlighted preview in place and clears it when its group disappears", async () => {
  const { client, preview, add } = await mountDialog()
  const initial = preview()
  client.setQueryData(["feed-catalog"], [{ ...allFeed, metadata: { title: ["Latest"] } }])
  await vi.waitFor(() => expect(preview()?.textContent).toBe("Latest"))
  expect(preview()).toBe(initial)
  client.setQueryData(["feed-catalog"], [])
  await vi.waitFor(() => expect(preview()).toBeNull())
  expect(add.disabled).toBe(true)
})

it("finds a feed by source and definition name in either order and hides empty groups", async () => {
  fetchCatalog.mockResolvedValueOnce([
    { id: "jike:search", name: "动态搜索", source: { title: "即刻" }, metadata: { title: ["OpenAI"] } },
    { id: "xiaohongshu:search", name: "笔记搜索", source: { title: "小红书" }, metadata: { title: ["咖啡"] } },
  ])
  const { dialog, options, preview, search } = await mountDialog()
  expect(Array.from(options, option => option.textContent)).toEqual(["动态搜索", "笔记搜索"])
  const headings = () => Array.from(
    dialog.querySelectorAll("[role=listbox] [role=group]:not([hidden])"),
    group => document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent,
  )
  expect(headings()).toEqual(["即刻", "小红书"])
  expect(preview()?.textContent).toBe("OpenAI")
  for (const [query, id, title] of [["小红书 搜索", "xiaohongshu:search", "小红书"], ["搜索 即刻", "jike:search", "即刻"]] as const) {
    search(query)
    await vi.waitFor(() => expect(preview()?.dataset.preview).toBe(id))
    expect(headings()).toEqual([title])
  }
})
