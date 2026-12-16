/** @jest-environment happy-dom */
import type { LiveCardProps } from "@/components/live-card"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { expect, it, vi } from "bun:test"

const fetchCatalog = vi.fn(async () => [
  { id: "demo:all", source: { title: "Demo" }, metadata: { title: ["All"] } },
  { id: "demo:local", source: { title: "Demo" }, metadata: { title: ["Local"], description: "Neighborhood" } },
])
const createLiveCard = vi.fn(async () => {})
vi.mock("@/hooks/use-feed-icon", () => ({ useFeedIcon: () => () => undefined }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/daemon", () => ({ daemonCall: fetchCatalog }))
vi.mock("@/store/board", () => ({ createLiveCard }))
vi.mock("@/components/live-card", () => ({
  LiveCard: (props: LiveCardProps) => (
    <button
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

it("previews a feed and keeps edits per feed until explicit creation", async () => {
  const client = new QueryClient()
  const close = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <AddCardDialog board={{ id: "main", name: "Main" }} onClose={close} />
    </QueryClientProvider>
  ), root)
  try {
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
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    expect(createLiveCard).toHaveBeenCalledExactlyOnceWith({ boardId: "main", feedId: "demo:local", patch: { metadata: { title: ["Edited"], desc: "Custom" }, params: { limit: 5 } } })
  } finally {
    dispose()
    client.clear()
    root.remove()
  }
})
