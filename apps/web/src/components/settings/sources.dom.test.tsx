import type { FeedDescriptor } from "@/typings/feed"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, resolve } from "solid-js"
import { expect, it, vi } from "vitest"
import { I18nRuntimeContext } from "@/lib/i18n"
import { FeedsSettings } from "./sources"

vi.mock("@/lib/actions", () => ({ actions: { feed: { list: vi.fn() } } }))
vi.mock("@/hooks/use-feed-icon", () => ({ useFeedIcon: () => () => undefined }))
vi.mock("@/components/card-shell/feed-icon", () => ({ FeedIcon: () => null }))
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
it("retains matching feed rows while narrowing and clearing the catalog search", async () => {
  const feeds: FeedDescriptor[] = ["alpha:one", "alpha:two", "beta:three"].map(id => ({
    id,
    version: 1,
    source: { title: id.split(":")[0]!, color: "blue" },
    metadata: { title: [id] },
    capabilities: { network: [], cookies: [] },
  }))
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(["feed-catalog"], feeds)
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => (
    <QueryClientProvider client={client}>
      <I18nRuntimeContext value={{ locale: "en", preference: "en", setPreference() {} }}>
        <FeedsSettings />
      </I18nRuntimeContext>
    </QueryClientProvider>
  ), root)
  try {
    await settle()
    const row = root.querySelector("li")
    expect(root.querySelectorAll("li")).toHaveLength(3)
    const search = root.querySelector<HTMLInputElement>("input[type=search]")!
    search.focus()
    search.value = "alpha"
    search.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(root.querySelectorAll("li")).toHaveLength(2)
    expect(root.querySelector("li")).toBe(row)
    expect(document.activeElement).toBe(search)
    client.setQueryData(["feed-catalog"], feeds.map(feed => ({ ...feed, metadata: { title: [`${feed.id} updated`] } })))
    await settle()
    expect(root.querySelector("li")).toBe(row)
    expect(row?.textContent).toContain("alpha:one updated")
    search.value = ""
    search.dispatchEvent(new Event("input", { bubbles: true }))
    await settle()
    expect(root.querySelectorAll("li")).toHaveLength(3)
    expect(root.querySelector("li")).toBe(row)
  } finally {
    dispose()
    client.clear()
    root.remove()
  }
})
