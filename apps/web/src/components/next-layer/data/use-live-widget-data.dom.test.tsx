import type { LiveWidgetDataResult } from "@newsnext/sdk/runtime"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { getWidgetDataQueryOptions, useLiveWidgetData } from "./use-live-widget-data"

const mocks = vi.hoisted(() => ({ data: vi.fn(), readSnapshot: vi.fn() }))
vi.mock("@/lib/insight/sdk-client", () => ({ createDaemonClient: () => ({ liveWidgets: mocks }) }))

const input = { insightId: "gold", cardIds: [] as string[], params: {}, dataRevision: "1" }
const saved: LiveWidgetDataResult = { queries: { gold: { latest: 862 } }, errors: [], refreshedAt: 1000 }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.resetAllMocks()
})

it("renders a persisted Widget snapshot when activated before its refresh settles", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<LiveWidgetDataResult>()
  const [active, setActive] = createSignal(false)
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useLiveWidgetData(() => input, active)
    return <output>{query.data?.refreshedAt ?? "Loading"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  expect(mocks.readSnapshot).not.toHaveBeenCalled()
  setActive(true)
  flush()
  await vi.waitFor(() => expect(mocks.data).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  refresh.reject(new Error("Offline"))
  await vi.waitFor(() => expect(client.getQueryCache().find({ queryKey: ["live-widget"], exact: false })?.state.status).toBe("error"))
  expect(root.textContent).toBe("1000")
})

it.each([
  { ...input, params: { currency: "USD" } },
  { ...input, cardIds: ["another-card"] },
  { ...input, dataRevision: "2" },
])("retains displayed data after a changed input fails to refresh ($dataRevision, $params, $cardIds)", async (next) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<LiveWidgetDataResult>()
  const [current, setCurrent] = createSignal(input)
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockResolvedValue(null)
  mocks.data.mockResolvedValueOnce(saved).mockReturnValue(refresh.promise)
  function Panel() {
    const query = useLiveWidgetData(current, () => true)
    return (
      <output>
        {query.data?.refreshedAt ?? "Loading"}
        {query.error ? " Offline" : ""}
      </output>
    )
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  setCurrent(next)
  await vi.waitFor(() => expect(mocks.data).toHaveBeenCalledTimes(2))
  expect(root.textContent).toBe("1000")
  refresh.reject(new Error("Offline"))
  await vi.waitFor(() => expect(root.textContent).toBe("1000 Offline"))
})

it("prefers a newer persisted snapshot over an older in-memory result during refresh", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(getWidgetDataQueryOptions(input).queryKey, saved, { updatedAt: 1 })
  const refresh = Promise.withResolvers<LiveWidgetDataResult>()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useLiveWidgetData(() => input, () => true)
    return <output>{query.data?.refreshedAt ?? "Loading"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  try {
    await vi.waitFor(() => expect(mocks.data).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(root.textContent).toBe("2000"))
  } finally {
    refresh.resolve({ ...saved, refreshedAt: 3000 })
  }
})

it("does not retain data from a different Insight definition", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [current, setCurrent] = createSignal(input)
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockResolvedValue(null)
  mocks.data.mockResolvedValueOnce(saved).mockRejectedValue(new Error("Offline"))
  function Panel() {
    const query = useLiveWidgetData(current, () => true)
    return (
      <output>
        {query.data?.refreshedAt ?? "Empty"}
        {query.error ? " Offline" : ""}
      </output>
    )
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  setCurrent({ ...input, insightId: "different" })
  await vi.waitFor(() => expect(root.textContent).toBe("Empty Offline"))
})
