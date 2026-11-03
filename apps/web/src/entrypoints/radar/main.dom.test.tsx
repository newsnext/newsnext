import { createInitialApplicationData } from "@newsnext/application/application/index"
import { createDefaultPersistedSettings } from "@newsnext/application/settings/persisted-settings"
import { flush } from "solid-js"
import { expect, it, vi } from "vitest"
import { renderPersistentSolidRoot } from "@/lib/solid-root"
import { mountRadarWindow } from "./main"

it("renders Radar with its scoped session and closes its owned window through the host", async () => {
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const settings = createDefaultPersistedSettings()
  settings.appearance.localePreference = "en"
  const requests: Array<{ url: string, authorization: string | null, method?: string }> = []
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
      return Response.json({ result: [] })
    throw new Error(`Unexpected Radar request: ${method}`)
  }))
  const close = vi.fn(async () => {})
  try {
    await mountRadarWindow({ backend: "http://127.0.0.1:7332", token: "radar-session", openApp: async () => {}, close })
    await vi.waitFor(() => {
      flush()
      expect(requests.some(request => request.method === "app.radar")).toBe(true)
      expect(root.textContent).toContain("No subscriptions found")
    })
    expect(root.querySelector("iframe")).toBeNull()
    expect(requests.every(request => request.url.startsWith("http://127.0.0.1:7332/api/") && request.authorization === "Bearer radar-session")).toBe(true)
    root.querySelector<HTMLButtonElement>("button[aria-label='Close']")!.click()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    window.dispatchEvent(new Event("pagehide"))
    renderPersistentSolidRoot(root, () => null)()
    root.remove()
    vi.unstubAllGlobals()
  }
})
