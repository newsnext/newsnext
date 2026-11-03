import type { ResolvedRadarSuggestion } from "@/lib/radar"
import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { mountRadarWindow } from "./main"

vi.mock("@/components/radar/radar-deck", () => ({
  RadarDeck: (props: { suggestions: ResolvedRadarSuggestion[] }) => <div data-radar-card>{props.suggestions.length}</div>,
}))

const suggestion: ResolvedRadarSuggestion = {
  id: "rss:https://example.com/feed",
  ruleId: "rss-subscription",
  kind: "rss",
  feedId: "rss:feed",
  patch: { params: { url: "https://example.com/feed" } },
  feed: { id: "rss:feed", version: 1, source: { title: "RSS", color: "orange" }, metadata: {}, capabilities: { network: ["*"], cookies: [] } },
}

it.each(["found", "empty", "failed"] as const)("handles a %s Radar scan before revealing the window", async (result) => {
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const settings = createDefaultPersistedSettings()
  settings.appearance.localePreference = "en"
  const requests: Array<{ url: string, authorization: string | null, method?: string }> = []
  const scan = Promise.withResolvers<Response>()
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
    const method = init.body ? JSON.parse(String(init.body)).method as string : undefined
    requests.push({ url: input, authorization: new Headers(init.headers).get("Authorization"), method })
    if (input.endsWith("/api/events")) {
      return new Response(new ReadableStream({
        start(controller) {
          init.signal?.addEventListener("abort", () => controller.close(), { once: true })
        },
      }))
    }
    if (method === "app.state")
      return Response.json({ result: { revision: 0, data: createInitialApplicationData(), settings } })
    if (method === "app.radar")
      return requests.filter(request => request.method === "app.radar").length === 1 ? scan.promise : Response.json({ result: [] })
    throw new Error(`Unexpected Radar request: ${method}`)
  }))
  const openApp = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  try {
    const mounted = mountRadarWindow({ backend: "http://127.0.0.1:7332", token: "radar-session", openApp, close })
    await vi.waitFor(() => expect(requests.some(request => request.method === "app.radar")).toBe(true))
    expect(root.childElementCount).toBe(0)
    expect(openApp).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    scan.resolve(result === "failed" ? Response.json({ error: { message: "Scan failed" } }, { status: 500 }) : Response.json({ result: result === "found" ? [suggestion] : [] }))
    expect(await mounted).toBe(result !== "empty")
    if (result === "empty") {
      expect(root.childElementCount).toBe(0)
      expect(openApp).toHaveBeenCalledExactlyOnceWith("/")
      expect(close).toHaveBeenCalledOnce()
      expect(openApp.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]!)
    } else {
      await vi.waitFor(() => {
        flush()
        expect(root.textContent).toContain(result === "found" ? "1" : "Scan failed")
      })
      expect(openApp).not.toHaveBeenCalled()
      expect(requests.filter(request => request.method === "app.radar")).toHaveLength(1)
      if (result === "failed") {
        root.querySelector<HTMLButtonElement>("[role='alert'] button")!.click()
        await vi.waitFor(() => {
          flush()
          expect(openApp).toHaveBeenCalledExactlyOnceWith("/")
          expect(close).toHaveBeenCalledOnce()
        })
      } else {
        root.querySelector<HTMLButtonElement>("button[aria-label='Close']")!.click()
        expect(close).toHaveBeenCalledOnce()
      }
    }
    expect(root.querySelector("iframe")).toBeNull()
    expect(requests.every(request => request.url.startsWith("http://127.0.0.1:7332/api/") && request.authorization === "Bearer radar-session")).toBe(true)
  } finally {
    window.dispatchEvent(new Event("pagehide"))
    renderPersistentSolidRoot(root, () => null)()
    root.remove()
    vi.unstubAllGlobals()
  }
})
