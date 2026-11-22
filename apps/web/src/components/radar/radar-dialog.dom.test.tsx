/** @jest-environment happy-dom */
import type { DesktopRadarRequest } from "@/lib/mygo.gen"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, resolve } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { RadarDialog } from "./radar-dialog"

const mocks = vi.hoisted(() => ({ navigate: vi.fn(async () => {}), acknowledge: vi.fn(async () => {}), subscribe: vi.fn(), fetch: vi.fn(), animate: vi.fn() }))
vi.mock("@tanstack/solid-router", () => ({ useNavigate: () => mocks.navigate }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/lib/mygo.gen", () => ({ Desktop: { acknowledgeRadar: mocks.acknowledge } }))
vi.mock("@/lib/radar/desktop", () => ({ subscribeToRadarRequests: mocks.subscribe }))
vi.mock("@/lib/radar/creation-animation", () => ({ animateRadarCreation: mocks.animate }))
vi.mock("./radar-deck", () => ({ RadarDeck: (props: { suggestions: unknown[], onCreated: (card: string, board: string, preview: null) => Promise<void> }) => (
  <button onClick={() => props.onCreated("saved", "board", null)}>{`Create ${props.suggestions.length}`}</button>
) }))

let receive!: (request: DesktopRadarRequest) => void
let dispose: () => void
let client: QueryClient
const request = (revision: number): DesktopRadarRequest => ({ revision, connection: { backend: "http://127.0.0.1:7332", token: `scoped-${revision}` } })
const response = (result: unknown[]) => Response.json({ result })
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn")
  vi.stubGlobal("fetch", mocks.fetch)
  mocks.subscribe.mockImplementation((listener) => {
    receive = listener
    return () => {}
  })
  mocks.animate.mockImplementation(async (_card, _preview, prepare) => prepare())
  client = new QueryClient()
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => <QueryClientProvider client={client}><RadarDialog /></QueryClientProvider>, root)
  await settle()
})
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
  receive(request(1))
  await settle()
  expect(document.querySelector("[role=dialog]")).toBeNull()
  expect(mocks.acknowledge).not.toHaveBeenCalled()
  expect(mocks.fetch).toHaveBeenCalledWith(new URL("http://127.0.0.1:7332/api/rpc"), expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer scoped-1" }), credentials: "omit" }))
  discovered.resolve(response([{ id: "found" }]))
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).not.toBeNull()
  })
  expect(mocks.acknowledge).toHaveBeenCalledWith(1)
  document.querySelector<HTMLButtonElement>("[role=dialog] button")!.click()
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).toBeNull()
  })
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/board/$boardId", params: { boardId: "board" }, search: { layer: "now" } })
})

it("cancels replaced discovery and ignores its late empty result", async () => {
  const oldDiscovery = Promise.withResolvers<Response>()
  mocks.fetch.mockReturnValueOnce(oldDiscovery.promise).mockResolvedValueOnce(response([{ id: "new" }]))
  receive(request(1))
  await settle()
  const oldSignal = mocks.fetch.mock.calls[0]![1].signal as AbortSignal
  receive(request(2))
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog]")).not.toBeNull()
  })
  expect(oldSignal.aborted).toBe(true)
  oldDiscovery.resolve(response([]))
  await settle()
  expect(document.querySelector("[role=dialog]")).not.toBeNull()
  expect(mocks.acknowledge).toHaveBeenCalledExactlyOnceWith(2)
  expect(mocks.navigate).not.toHaveBeenCalled()
})

it("retains errors for retry and returns home when discovery is empty", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce(response([]))
  receive(request(1))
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
