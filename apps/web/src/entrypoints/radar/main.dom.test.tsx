/** @jest-environment happy-dom */
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { expect, it, vi } from "bun:test"
import { createApplicationDataFixture } from "@/test/application-data"

vi.mock("@/lib/runtime", async original => ({ ...await original<typeof import("@/lib/runtime")>(), isRadarPanel: true }))
vi.mock("@/components/live-card", () => ({ LiveCard: (props: { feed: { paramsValue?: { url?: string } } }) => <div>{`Radar preview ${props.feed.paramsValue?.url}`}</div> }))

it("reads a fresh destination before each discovery and releases the preview on blur", async () => {
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const calls: string[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    calls.push(body.method ?? url)
    if (body.method === "app.state") {
      const data = createApplicationDataFixture()
      data.boards.board!.name = `Board ${calls.length}`
      return Response.json({ result: { revision: calls.length, data, settings: createDefaultPersistedSettings() } })
    }
    const feed = { id: "rss:feed", version: 1, source: { title: "RSS", color: "orange" }, metadata: {}, network: [] }
    if (body.method === "app.action") {
      expect(body.params).toEqual({ name: "feed.get", input: { feedId: "rss:feed" } })
      return Response.json({ result: feed })
    }
    const connection = { id: "work", browser: "chrome", name: "Work", extensionVersion: "1" }
    return Response.json({ result: { connection, suggestions: [{
      browserConnectionId: connection.id,
      id: "rss:example",
      ruleId: "rss-subscription",
      kind: "rss",
      feedId: "rss:feed",
      patch: { params: { url: "https://example.com/rss" } },
      feed,
    }] } })
  })
  vi.stubGlobal("fetch", fetch)
  try {
    await import("./main")
    expect(calls).toEqual([])
    const dismissPreview = async () => {
      window.dispatchEvent(new Event("blur"))
      await vi.waitFor(() => expect(document.querySelector("[role=dialog]")).toBeNull())
    }
    for (const index of [1, 3]) {
      const event = new CustomEvent("newsnext-radar", { cancelable: true, detail: String(index).repeat(43) })
      expect(window.dispatchEvent(event)).toBe(false)
      await vi.waitFor(() => expect(document.body.textContent).toContain(`Board ${index}`))
      expect(document.body.textContent).toContain("Radar preview")
      expect(document.body.textContent).toContain("Chrome · Work")
      expect(document.querySelector("header")).toBeNull()
      await dismissPreview()
    }
    const subscribe = (detail: string) => window.dispatchEvent(new CustomEvent("newsnext-rss", { cancelable: true, detail }))
    expect(subscribe("file:///etc/hosts")).toBe(true)
    const address = "https://example.com/rss?key=a%2Fb&limit=20"
    expect(subscribe(address)).toBe(false)
    await vi.waitFor(() => expect(document.body.textContent).toContain(address))
    expect(location.href).not.toContain("example.com")
    expect(document.body.textContent).not.toContain("Chrome · Work")
    await dismissPreview()
    expect(calls).toEqual(["app.state", "/api/radar", "app.state", "/api/radar", "app.state", "app.action"])
  } finally {
    vi.unstubAllGlobals()
    root.remove()
  }
})
