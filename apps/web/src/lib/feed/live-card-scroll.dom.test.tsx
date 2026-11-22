/** @jest-environment happy-dom */
import type { AddressInfo } from "node:net"
import { Buffer } from "node:buffer"
import { Agent, createServer, request } from "node:http"
import { ProxiedImage } from "@newsnext/ui/components/proxied-image"
import { ImageProxyContext } from "@newsnext/ui/hooks/use-proxied-image"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush, For } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { FeedImageProvider } from "@/components/feed-image-provider"
import { useFeedQuery } from "@/hooks/use-feed-query"
import { loadProxyImage } from "@/lib/image"
import { createFeedPlaceholder, createLiveCard } from "./live-cards"

const disposers: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse())
    await dispose()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it.each(["refresh", "image"])("fills a newly visible card from cache while abandoned HTTP %s requests are still slow", async (slowRequest) => {
  const source = { title: "Example", color: "blue" as const }
  const feed = { ...createFeedPlaceholder("example:feed", source), version: 1 }
  const refreshing = new Set<string>()
  const aborted = new Set<string>()
  const server = createServer(async (incoming, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming)
      chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString())
    const isImage = incoming.url === "/api/image"
    const { name, input: { cardId } } = isImage ? { name: "image", input: { cardId: new URL(body.url).pathname.slice(1) } } : body.params
    if ((slowRequest === "refresh" && name === "liveCard.load") || isImage) {
      refreshing.add(cardId)
      response.on("close", () => aborted.add(cardId))
      return
    }
    response.setHeader("Content-Type", "application/json")
    response.end(JSON.stringify({ result: {
      cardId,
      inputKey: JSON.stringify([{ feedId: feed.id, params: {} }]),
      revision: 100,
      definitionStatus: "available",
      feed,
      metadata: { title: [`Saved ${cardId}`] },
      content: { fetchedAt: 100, feedVersion: 1, params: {}, items: [{ title: [`Cached ${cardId}`], url: `https://example.com/${cardId}` }] },
    } }))
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  disposers.push(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  // Exercise real HTTP saturation rather than mocking each action independently.
  const agent = new Agent({ keepAlive: true, maxSockets: 2 })
  disposers.push(() => agent.destroy())
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
    const outgoing = request(new URL(url, origin), {
      agent,
      method: init.method,
      headers: Object.fromEntries(new Headers(init.headers)),
      signal: init.signal ?? undefined,
    }, (incoming) => {
      const chunks: Buffer[] = []
      incoming.on("data", chunk => chunks.push(Buffer.from(chunk)))
      incoming.on("error", reject)
      incoming.on("end", () => resolve(new Response(Buffer.concat(chunks).toString(), { status: incoming.statusCode })))
    })
    outgoing.on("error", reject)
    outgoing.end(String(init.body ?? ""))
  }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  disposers.push(() => client.clear())
  const [visible, setVisible] = createSignal("top")
  function Card(props: { id: string }) {
    const card = createLiveCard(feed, { cardId: props.id, historyScopeId: "history", feedId: feed.id, source, patch: {}, createdAt: 1 })
    const query = useFeedQuery({ feed: card, cardId: props.id, get active() {
      return visible() === (props.id === "bottom" ? "bottom" : "top")
    } })
    return (
      <FeedImageProvider feedId={feed.id} active={visible() === (props.id === "bottom" ? "bottom" : "top")}>
        <output data-card={props.id}>
          {query.metadata?.title?.join("") ?? card.metadata.title?.join("")}
          {" "}
          {query.items[0]?.title.join("") ?? "Loading"}
        </output>
        {slowRequest === "image" && props.id !== "bottom" && <ProxiedImage src={`https://example.com/${props.id}`} />}
      </FeedImageProvider>
    )
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><ImageProxyContext value={loadProxyImage}><For each={["top-a", "top-b", "bottom"]}>{id => <Card id={id} />}</For></ImageProxyContext></QueryClientProvider>, root))
  if (slowRequest === "image") {
    await vi.waitFor(() => expect(root.querySelector("[data-card=top-a]")?.textContent).toBe("Saved top-a Cached top-a"))
    for (const image of root.querySelectorAll("img"))
      image.dispatchEvent(new Event("error"))
    flush()
  }
  await vi.waitFor(() => expect(refreshing.size).toBe(2))
  setVisible("bottom")
  flush()
  await vi.waitFor(() => expect(root.querySelector("[data-card=bottom]")?.textContent).toBe("Saved bottom Cached bottom"))
  expect(aborted).toEqual(new Set(["top-a", "top-b"]))
})
