import { join } from "node:path"
import { createClientWithTransport } from "@newsnext/sdk/runtime"
import { describe, expect, it } from "vitest"
import { rpcCall } from "../src/ipc.ts"
import { parseOpml } from "../src/opml.ts"
import { sdkStream } from "../src/sdk.ts"
import { fixture, write } from "./helpers.ts"

describe("parseOpml", () => {
  it("reads the document title and nested feeds", () => {
    expect(parseOpml(`<?xml version="1.0"?>
      <opml version="2.0">
        <head><title>Design feeds</title></head>
        <body>
          <outline text="News">
            <outline text="Example" xmlUrl="https://example.com/feed.xml" />
            <outline title="Updates" xmlUrl="https://updates.example.com/rss" />
          </outline>
        </body>
      </opml>`)).toEqual({
      title: "Design feeds",
      feeds: [
        { title: "Example", url: "https://example.com/feed.xml" },
        { title: "Updates", url: "https://updates.example.com/rss" },
      ],
    })
  })

  it("deduplicates feed URLs while preserving their first title", () => {
    const imported = parseOpml(`<opml><head><title>Reading</title></head><body>
      <outline text="First" xmlUrl="https://example.com/feed" />
      <outline text="Second" xmlUrl="https://example.com/feed" />
    </body></opml>`)

    expect(imported.feeds).toEqual([
      { title: "First", url: "https://example.com/feed" },
    ])
  })

  it("rejects documents without a title or feeds", () => {
    expect(() => parseOpml("<opml><head/><body/></opml>"))
      .toThrow("does not have a title")
    expect(() => parseOpml("<opml><head><title>Empty</title></head><body/></opml>"))
      .toThrow("does not contain any RSS feeds")
  })

  it("rejects malformed XML and unsafe feed URLs", () => {
    expect(() => parseOpml("<opml>"))
      .toThrow("not valid XML")
    expect(() => parseOpml(`<opml><head><title>Feeds</title></head><body>
      <outline xmlUrl="file:///tmp/feed.xml" />
    </body></opml>`)).toThrow("invalid feed URL")
  })
})

const xml = "<opml><head><title>Reading</title></head><body><outline text=\"First\" xmlUrl=\"https://example.com/rss\"/><outline text=\"Duplicate\" xmlUrl=\"https://example.com/rss\"/><outline title=\"Second\" xmlUrl=\"https://example.org/rss\"/></body></opml>"
const rssSource = (root: string) => write(join(root, "sources/rss.json"), {
  title: "RSS",
  color: "orange",
  feeds: { feed: { params: { url: { type: "url", title: "URL", default: "https://example.com/rss" } }, capabilities: { network: ["*"] }, loader: { type: "rss", url: "{{ scope.params.url }}" } } },
})

it("discovers and invokes OPML import through the agent SDK over IPC", async () => {
  await fixture(async ({ endpoint, daemon }) => {
    const client = createClientWithTransport((request, options) => sdkStream({ ...request, version: 1, timeoutMs: options.timeoutMs }, {
      call: (method, input, options) => rpcCall(endpoint, method, input, options.timeoutMs, options.signal),
      signal: options.signal,
    }), { timeoutMs: 5000 })
    expect(await client.actions.list()).toContainEqual(expect.objectContaining({ name: "board.importOpml", kind: "mutation" }))
    const imported = await client.actions.board.importOpml({ xml })
    expect(imported.board).toMatchObject({ id: imported.boardId, name: "Reading", color: "orange", layer: "now" })
    expect(imported.board.nowLayer.liveCards).toMatchObject([
      { feedId: "rss:feed", initialMetadata: { title: ["First"] }, patch: { params: { url: "https://example.com/rss" } } },
      { feedId: "rss:feed", initialMetadata: { title: ["Second"] }, patch: { params: { url: "https://example.org/rss" } } },
    ])
    expect(await daemon.application.app.action("board.get", { boardId: imported.boardId })).toEqual(imported.board)
    const before = daemon.application.app.snapshot()
    await expect(client.actions.board.importOpml({ xml: "<opml>" })).rejects.toMatchObject({ code: "INVALID_OPML" })
    expect(daemon.application.app.snapshot()).toEqual(before)
  }, { setup: rssSource })
})

it("uses the same OPML Action through HTTP and the native application client", async () => {
  await fixture(async ({ daemon }) => {
    const request = { method: "app.action", params: { name: "board.importOpml", input: { xml } } }
    const response = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify(request) })
    expect(response.status).toBe(200)
    const http = await response.json() as { result: { boardId: string } }
    const native = await daemon.client.request({ type: "call", ...request }, { origin: daemon.web.url, signal: new AbortController().signal }) as { boardId: string }
    expect(native.boardId).not.toBe(http.result.boardId)
    for (const boardId of [http.result.boardId, native.boardId]) {
      expect(await daemon.application.app.action("board.get", { boardId })).toMatchObject({ name: "Reading", nowLayer: { liveCards: [{ feedId: "rss:feed" }, { feedId: "rss:feed" }] } })
    }
    const invalid = await fetch(`${daemon.web.url}/api/rpc`, { method: "POST", headers: { "Content-Type": "application/json", "X-NewsNext-Client": "web" }, body: JSON.stringify({ ...request, params: { name: "board.importOpml", input: { xml: "<opml>" } } }) })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: { code: "INVALID_OPML", message: "The OPML document is not valid XML." } })
    await expect(daemon.client.request({ type: "insight", input: { method: "actions.execute", name: "board.importOpml", input: { xml } } }, { origin: daemon.web.url, signal: new AbortController().signal })).rejects.toThrow("only permits query Actions")
  }, { setup: rssSource })
})

it("does not create a partial Board when the RSS Feed is missing", async () => {
  await fixture(async ({ daemon }) => {
    const before = structuredClone(daemon.application.app.snapshot())
    await expect(daemon.application.app.action("board.importOpml", { xml })).rejects.toThrow("Unknown Feed 'rss:feed'")
    expect(daemon.application.app.snapshot()).toEqual(before)
  })
})

it("preserves a read-only workspace when OPML import is requested", async () => {
  await fixture(async ({ daemon }) => {
    const before = structuredClone(daemon.application.app.snapshot())
    await expect(daemon.application.app.action("board.importOpml", { xml })).rejects.toThrow("read-only")
    expect(daemon.application.app.snapshot()).toEqual(before)
  }, { readonly: true, setup: rssSource })
})
