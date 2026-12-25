/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, resolve, Show } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "bun:test"
import { useRadarLaunch } from "@/hooks/use-radar-launch"
import { RadarDialog } from "./radar-dialog"

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), close: vi.fn() }))
vi.mock("@/lib/daemon", async original => ({ ...await original<typeof import("@/lib/daemon")>(), daemonCall: async () => ({}) }))
vi.mock("@/store/daemon-state", () => ({ daemonState: { receive: vi.fn() } }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("./radar-deck", () => ({ RadarDeck: (props: { suggestions: unknown[], onCreated: () => void }) => (
  <section data-radar-deck>
    <div data-radar-stack />
    <div data-radar-controls><button onClick={() => props.onCreated()}>{`Create ${props.suggestions.length}`}</button></div>
  </section>
) }))

let dispose: () => void
let client: QueryClient
const ticket = "x".repeat(43)
const response = (suggestions: unknown[]) => Response.json({ result: { connection: { id: "test", browser: "chrome", extensionVersion: "1" }, suggestions } })
async function settle() {
  flush()
  await resolve(() => undefined)
  flush()
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn")
  vi.stubGlobal("fetch", mocks.fetch)
  vi.spyOn(location, "replace").mockImplementation(() => {})
  client = new QueryClient()
})
async function openRadar(initialTicket?: string) {
  const root = document.createElement("div")
  document.body.append(root)
  dispose = render(() => {
    if (initialTicket) return <QueryClientProvider client={client}><RadarDialog request={{ ticket: initialTicket }} onClose={mocks.close} /></QueryClientProvider>
    const { radar, close } = useRadarLaunch()
    return (
      <QueryClientProvider client={client}>
        <Show when={radar()} keyed>
          {current => <RadarDialog request={current} onClose={close} />}
        </Show>
      </QueryClientProvider>
    )
  }, root)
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

it("retains errors for retry and dismisses when discovery is empty", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce(response([]))
  await openRadar(ticket)
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Unavailable")
  })
  expect(mocks.close).not.toHaveBeenCalled()
  document.querySelector<HTMLButtonElement>("[role=alert] button")!.click()
  await vi.waitFor(async () => {
    await settle()
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith()
  })
})

it("reopens on desktop launches without reusing the previous discovery", async () => {
  await openRadar()
  const launch = (detail: string) => window.dispatchEvent(new CustomEvent("newsnext-radar", { cancelable: true, detail }))
  expect(launch("invalid")).toBe(true)
  for (const count of [1, 2]) {
    const ticket = String(count).repeat(43)
    mocks.fetch.mockResolvedValueOnce(response(Array.from({ length: count }, (_, id) => ({ id }))))
    expect(launch(ticket)).toBe(false)
    await vi.waitFor(async () => {
      await settle()
      expect(document.querySelector("[role=dialog] button")?.textContent).toBe(`Create ${count}`)
    })
    expect(mocks.fetch).toHaveBeenLastCalledWith("/api/radar", expect.objectContaining({ body: JSON.stringify({ ticket }) }))
    document.querySelector<HTMLButtonElement>("[role=dialog] button")!.click()
    await vi.waitFor(async () => {
      await settle()
      expect(document.querySelector("[role=dialog]")).toBeNull()
    })
  }
  expect(mocks.fetch).toHaveBeenCalledTimes(2)
})

it("dismisses the panel after saving without navigating", async () => {
  const discovered = Promise.withResolvers<Response>()
  mocks.fetch.mockReturnValueOnce(discovered.promise)
  await openRadar(ticket)
  expect(document.querySelector("[role=status]")).not.toBeNull()
  expect(mocks.fetch).toHaveBeenCalledWith("/api/radar", expect.objectContaining({ body: JSON.stringify({ ticket }), credentials: "omit" }))
  discovered.resolve(response([{ id: "found" }]))
  await vi.waitFor(async () => {
    await settle()
    expect(document.querySelector("[role=dialog] button")?.textContent).toBe("Create 1")
  })
  document.querySelector<HTMLButtonElement>("[role=dialog] button")!.click()
  await settle()
  expect(mocks.close).not.toHaveBeenCalled()
  expect(document.querySelector<HTMLElement>("[data-radar-deck]")?.inert).toBe(true)
  await vi.waitFor(() => expect(mocks.close).toHaveBeenCalledExactlyOnceWith())
  expect(location.replace).not.toHaveBeenCalled()
})

it("cancels a pending exit when a new launch replaces the panel", async () => {
  await openRadar()
  const launch = (value: string) => {
    mocks.fetch.mockResolvedValueOnce(response([{ id: value }]))
    window.dispatchEvent(new CustomEvent("newsnext-radar", { cancelable: true, detail: value.repeat(43) }))
  }
  launch("a")
  await vi.waitFor(() => expect(document.querySelector("[data-radar-deck] button")?.textContent).toBe("Create 1"))
  const first = document.querySelector<HTMLElement>("[data-radar-deck]")!
  first.querySelector("button")!.click()
  expect(first.inert).toBe(true)
  launch("b")
  await vi.waitFor(() => {
    expect(first.isConnected).toBe(false)
    expect(document.querySelector("[data-radar-deck] button")?.textContent).toBe("Create 1")
  })
  await settle()
  expect(location.replace).not.toHaveBeenCalled()
})

it("skips the exit delay with reduced motion", async () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)")
  vi.spyOn(media, "matches", "get").mockReturnValue(true)
  vi.spyOn(window, "matchMedia").mockReturnValue(media)
  mocks.fetch.mockResolvedValueOnce(response([{ id: "found" }]))
  await openRadar(ticket)
  await vi.waitFor(() => expect(document.querySelector("[data-radar-deck] button")?.textContent).toBe("Create 1"))
  document.querySelector<HTMLButtonElement>("[data-radar-deck] button")!.click()
  expect(mocks.close).toHaveBeenCalledExactlyOnceWith()
})

it("names the issuing profile without repeating discovery or changing the default", async () => {
  const connection = { id: "work-id", browser: "chrome", extensionVersion: "1" }
  mocks.fetch.mockResolvedValueOnce(Response.json({ result: { connection: { ...connection, renameTicket: "rename-only" }, suggestions: [{ id: "suggestion" }] } }))
  await openRadar(ticket)
  const button = () => document.querySelector<HTMLButtonElement>("button[title=\"renameConnection\"]")
  await vi.waitFor(async () => {
    await settle()
    expect(button()?.textContent).toContain("Chrome")
  })
  button()!.click()
  await settle()
  const field = document.querySelector<HTMLInputElement>("input[name=\"name\"]")!
  field.value = "Work"
  field.dispatchEvent(new Event("input", { bubbles: true }))
  await settle()
  mocks.fetch.mockResolvedValueOnce(Response.json({ result: { ...connection, name: "Work" } }))
  field.form!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))
  await vi.waitFor(async () => {
    await settle()
    expect(button()?.textContent).toBe("Chrome · Work")
  })
  expect(mocks.fetch).toHaveBeenLastCalledWith("/api/radar", expect.objectContaining({
    body: JSON.stringify({ browserConnectionId: "work-id", renameTicket: "rename-only", name: "Work" }),
  }))
  expect(mocks.close).not.toHaveBeenCalled()
})
