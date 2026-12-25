/** @jest-environment happy-dom */
import type { FeedDescriptor } from "@newsnext/sdk/models"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { LiveCardBack } from "@/components/live-card/card-back"
import { applyLiveCardPatch } from "@/lib/feed/live-cards"
import { I18nRuntimeContext } from "@/lib/i18n"
import { useFeedDefinition } from "./use-feed-definition"

const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/actions", () => ({ actions: { feed: { get } } }))
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.resetAllMocks()
})

it("loads a shared parameter schema only when details open and reuses it on reopening", async () => {
  const client = new QueryClient()
  const [open, setOpen] = createSignal(false)
  const deferred = Promise.withResolvers<FeedDescriptor>()
  get.mockReturnValue(deferred.promise)
  const descriptor: FeedDescriptor = { id: "test:feed", version: 1, source: { title: "Test", color: "blue" }, metadata: {}, network: [], params: { owner: { type: "text", title: "Owner", default: "alice" } } }
  function Details() {
    const definition = useFeedDefinition(() => descriptor.id, () => true)
    return <output>{definition.data?.params?.owner?.title ?? "Closed"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => (
    <QueryClientProvider client={client}>
      {open() && (
        <>
          <Details />
          <Details />
        </>
      )}
    </QueryClientProvider>
  ), root))
  disposers.push(() => client.clear())
  flush()
  expect(get).not.toHaveBeenCalled()
  expect(client.getQueryCache().getAll()).toHaveLength(0)
  setOpen(true)
  await vi.waitFor(() => expect(get).toHaveBeenCalledOnce())
  deferred.resolve(descriptor)
  await vi.waitFor(() => expect(root.textContent).toBe("OwnerOwner"))
  setOpen(false)
  flush()
  setOpen(true)
  flush()
  expect(get).toHaveBeenCalledOnce()
  expect(client.getQueryCache().getAll().map(query => query.queryKey)).toEqual([["feed-definition", "test:feed"]])
})

it("resolves saved RSS permissions for each subscription URL", async () => {
  const client = new QueryClient()
  const [url, setUrl] = createSignal("https://forum.test/feed")
  get.mockImplementation(({ params }) => ({ network: params.url.includes("forum.test") ? [{ transport: "extension.fetch" }] : [] }))
  function Details() {
    const definition = useFeedDefinition(() => "rss:feed", () => true, () => ({ url: url() }))
    return <output>{definition.data?.network[0]?.transport ?? "direct"}</output>
  }
  const root = document.createElement("div")
  disposers.push(render(() => <QueryClientProvider client={client}><Details /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  await vi.waitFor(() => expect(root.textContent).toBe("extension.fetch"))
  setUrl("https://news.test/feed")
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  expect(root.textContent).toBe("direct")
  setUrl("https://forum.test/feed")
  await vi.waitFor(() => expect(root.textContent).toBe("extension.fetch"))
  expect(get).toHaveBeenCalledTimes(2)
})

it("edits draft parameters locally without creating a definition query or requiring a QueryClient", async () => {
  const descriptor: FeedDescriptor = { id: "test:feed", version: 1, source: { title: "Test", color: "blue" }, metadata: {}, network: [], params: { owner: { type: "text", title: "Owner", default: "alice" } } }
  const feed = applyLiveCardPatch({ ...descriptor, id: "draft", feedId: descriptor.id, boardId: null }, { params: { owner: "bob" } })
  const save = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <I18nRuntimeContext value={{ locale: "en", preference: "en" }}><LiveCardBack feed={feed} target={{ kind: "draft", onPatchChange: save }} active definitionMissing={false} onFlip={() => {}} /></I18nRuntimeContext>, root))
  flush()
  expect(root.textContent).toContain("bob")
  root.querySelector<HTMLButtonElement>("button[title=\"Edit parameters\"]")!.click()
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>("input")?.value).toBe("bob"))
  const input = root.querySelector<HTMLInputElement>("input")!
  input.value = "carol"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  flush()
  Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "Save")!.click()
  await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith({ params: { owner: "carol" } }))
  expect(get).not.toHaveBeenCalled()
})
