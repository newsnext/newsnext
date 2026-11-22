/** @jest-environment happy-dom */
import type { FeedDescriptor } from "@newsnext/sdk/models"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { LiveCardBack } from "@/components/live-card/card-back"
import { createLiveCard } from "@/lib/feed/live-cards"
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
  const descriptor: FeedDescriptor = { id: "test:feed", version: 1, source: { title: "Test", color: "blue" }, metadata: {}, capabilities: { cookies: [], network: [] }, params: { owner: { type: "text", title: "Owner", default: "alice" } } }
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

it("edits draft parameters locally without creating a definition query or requiring a QueryClient", async () => {
  const descriptor: FeedDescriptor = { id: "test:feed", version: 1, source: { title: "Test", color: "blue" }, metadata: {}, capabilities: { cookies: [], network: [] }, params: { owner: { type: "text", title: "Owner", default: "alice" } } }
  const feed = createLiveCard(descriptor, { cardId: "draft", feedId: descriptor.id, historyScopeId: "history", source: descriptor.source, patch: { params: { owner: "bob" } }, createdAt: 1 })
  const save = vi.fn()
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <I18nRuntimeContext value={{ locale: "en", preference: "en" }}><LiveCardBack feed={feed} target={{ kind: "draft" }} active definitionMissing={false} onSaveFeedParams={save} onResetFeedParams={() => {}} onSaveFeedMeta={() => {}} onFlip={() => {}} /></I18nRuntimeContext>, root))
  flush()
  expect(root.textContent).toContain("bob")
  root.querySelector<HTMLButtonElement>("button[title=\"Edit parameters\"]")!.click()
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>("input")?.value).toBe("bob"))
  const input = root.querySelector<HTMLInputElement>("input")!
  input.value = "carol"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  flush()
  Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "Save")!.click()
  await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith({ owner: "carol" }))
  expect(get).not.toHaveBeenCalled()
})
