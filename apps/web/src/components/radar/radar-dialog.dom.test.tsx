/** @jest-environment happy-dom */
import type { RadarRequest } from "@/lib/radar/launch"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, resolve } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { RadarDialog } from "./radar-dialog"

const mocks = vi.hoisted(() => ({ navigate: vi.fn(async () => {}), fetch: vi.fn(), animate: vi.fn() }))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/radar/creation-animation", () => ({ animateRadarCreation: mocks.animate }))
vi.mock("./radar-deck", () => ({ RadarDeck: (props: { suggestions: unknown[], onCreated: (card: string, board: string, preview: null) => Promise<void> }) => (
  <button onClick={() => props.onCreated("saved", "board", null)}>{`Create ${props.suggestions.length}`}</button>
) }))

let dispose: () => void
let client: QueryClient
const feedUrl = "https://example.test/feed"
const response = (result: unknown[]) => Response.json({ result })
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn")
  vi.stubGlobal("fetch", mocks.fetch)
  mocks.animate.mockImplementation(async (_card, _preview, prepare) => prepare())
  client = new QueryClient()
})
async function openRadar(request: RadarRequest) {
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <QueryClientProvider client={client}><RadarDialog request={request} /></QueryClientProvider>, root)
  await settle()
}
afterEach(() => {
  dispose()
  client.clear()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
  const warnings = vi.mocked(console.warn).mock.calls
  vi.restoreAllMocks()
  expect(warnings).toEqual([])
})

it("waits for scoped discovery before showing the dialog, then creates into the Now board", async () => {
  const discovered = Promise.withResolvers<Response>()
  mocks.fetch.mockReturnValueOnce(discovered.promise)
  await openRadar({ feedUrl })
  expect(document.querySelector("[role=dialog]")).toBeNull()
  expect(mocks.fetch).toHaveBeenCalledWith("/api/radar", expect.objectContaining({ body: JSON.stringify({ feedUrl }), credentials: "omit" }))
  discovered.resolve(response([{ id: "found" }]))
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).not.toBeNull()
  })
  document.querySelector<HTMLButtonElement>("[role=dialog] button")!.click()
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).toBeNull()
  })
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "board" }, search: { layer: "now" } })
})

it("waits for the extension ticket in the new browser tab", async () => {
  const marker = document.createElement("meta")
  document.head.append(marker)
  mocks.fetch.mockResolvedValueOnce(response([{ id: "new" }]))
  await openRadar({ marker })
  expect(mocks.fetch).not.toHaveBeenCalled()
  marker.content = "scoped-ticket"
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).not.toBeNull()
  })
  expect(mocks.fetch).toHaveBeenCalledWith("/api/radar", expect.objectContaining({ body: JSON.stringify({ ticket: "scoped-ticket" }) }))
  expect(marker.isConnected).toBe(false)
})

it("retains errors for retry and returns home when discovery is empty", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce(response([]))
  await openRadar({ feedUrl })
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Unavailable")
  })
  expect(mocks.navigate).not.toHaveBeenCalled()
  document.querySelector<HTMLButtonElement>("[role=alert] button")!.click()
  await vi.waitFor(async () => {
    await settle()
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/" })
  })
  expect(document.querySelector("[role=dialog]")).toBeNull()
})
