/** @jest-environment happy-dom */
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { daemonEvents } from "@/lib/daemon"
import { getWidgetDataQueryOptions, useWidgetData } from "./use-live-widget-data"

const mocks = vi.hoisted(() => ({ data: vi.fn(), readSnapshot: vi.fn() }))
vi.mock("@/lib/widget/sdk-client", () => ({ createDaemonClient: () => ({ widgets: mocks }) }))

const input = { widgetId: "gold", cardIds: [] as string[], params: {}, dataRevision: "1" }
const saved: WidgetDataResult = { queries: { gold: { latest: 862 } }, errors: [], refreshedAt: 1000 }
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.resetAllMocks()
})

it("renders a persisted Widget snapshot when activated before its refresh settles", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<WidgetDataResult>()
  const [active, setActive] = createSignal(false)
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(() => input, active)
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

it.each<typeof input>([
  { ...input, params: { currency: "USD" } },
  { ...input, cardIds: ["another-card"] },
  { ...input, dataRevision: "2" },
])("retains displayed data after a changed input fails to refresh ($dataRevision, $params, $cardIds)", async (next) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = Promise.withResolvers<WidgetDataResult>()
  const [current, setCurrent] = createSignal(input)
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockResolvedValue(null)
  mocks.data.mockResolvedValueOnce(saved).mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(current, () => true)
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
  const refresh = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(() => input, () => true)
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

it("does not retain data from a different Widget definition", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [current, setCurrent] = createSignal(input)
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockResolvedValue(null)
  mocks.data.mockResolvedValueOnce(saved).mockRejectedValue(new Error("Offline"))
  function Panel() {
    const query = useWidgetData(current, () => true)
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
  setCurrent({ ...input, widgetId: "different" })
  await vi.waitFor(() => expect(root.textContent).toBe("Empty Offline"))
})

it("reads background snapshots without executing data on mount and follows result updates", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [active, setActive] = createSignal(true)
  const current = { ...input, on: { schedule: [{ cron: "*/30 * * * *", timezone: "Asia/Shanghai" }] } }
  mocks.readSnapshot.mockResolvedValue(saved)
  function Panel() {
    const query = useWidgetData(() => current, active)
    return <output>{query.data?.refreshedAt ?? "Empty"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  expect(mocks.data).not.toHaveBeenCalled()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: input.widgetId } }))
  await vi.waitFor(() => expect(root.textContent).toBe("2000"))
  setActive(false)
  flush()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 3000 })
  const reads = mocks.readSnapshot.mock.calls.length
  daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: input.widgetId } }))
  await Promise.resolve()
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(reads)
  setActive(true)
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("3000"))
  expect(mocks.data).not.toHaveBeenCalled()
})

it("manually executes a Widget without visible refresh and retains its result on failure", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  function Panel() {
    const query = useWidgetData(() => ({ ...input, on: {} }), () => true)
    return (
      <>
        <button onClick={() => void query.refetch()}>Refresh</button>
        <output>
          {query.data?.refreshedAt}
          <span>{query.error?.message}</span>
        </output>
      </>
    )
  }
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root))
  disposers.push(() => client.clear())
  flush()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("1000"))
  expect(mocks.data).not.toHaveBeenCalled()
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("2000"))
  expect(mocks.data).toHaveBeenCalledWith(expect.objectContaining({ trigger: "manual" }), expect.anything())
  mocks.data.mockRejectedValue(new Error("Offline"))
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("2000Offline"))
})

it("reads a newer background snapshot after remounting with an existing query cache", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  disposers.push(() => client.clear())
  mocks.readSnapshot.mockResolvedValue(saved)
  function Panel() {
    const query = useWidgetData(() => ({ ...input, on: {} }), () => true)
    return <output>{query.data?.refreshedAt ?? "Empty"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  const mount = () => render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root)
  const unmount = mount()
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  unmount()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  disposers.push(mount())
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("2000"))
  expect(mocks.data).not.toHaveBeenCalled()
})

it.each([{}, undefined])("retains a cached snapshot immediately after remounting with a new code revision (on: %j)", async (on) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const [revision, setRevision] = createSignal("1")
  const pending = Promise.withResolvers<WidgetDataResult | null>()
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockReturnValue(pending.promise)
  mocks.data.mockResolvedValue(saved)
  function Panel() {
    const query = useWidgetData(() => ({ ...input, dataRevision: revision(), on }), () => true)
    return <output>{query.data?.refreshedAt ?? "Empty"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  const mount = () => render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root)
  const unmount = mount()
  disposers.push(() => client.clear())
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  unmount()
  setRevision("2")
  disposers.push(mount())
  flush()
  expect(root.textContent).toBe("1000")
  await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledTimes(2))
  pending.reject(new Error("Offline"))
  await vi.waitFor(() => expect(client.getQueryCache().find({ queryKey: ["live-widget-snapshot"], exact: false })?.state.status).toBe("error"))
  expect(root.textContent).toBe("1000")
})

it("retains the latest manual result across code revisions and ignores an older snapshot response", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const [revision, setRevision] = createSignal("1")
  const pending = Promise.withResolvers<WidgetDataResult | null>()
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockReturnValue(pending.promise)
  mocks.data.mockResolvedValue({ ...saved, refreshedAt: 3000 })
  function Panel() {
    const query = useWidgetData(() => ({ ...input, dataRevision: revision(), on: {} }), () => true)
    return (
      <>
        <button onClick={() => void query.refetch()}>Refresh</button>
        <output>{query.data?.refreshedAt ?? "Empty"}</output>
      </>
    )
  }
  const root = document.createElement("div")
  document.body.append(root)
  const mount = () => render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root)
  disposers.push(() => client.clear())
  const unmount = mount()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("1000"))
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("3000"))
  unmount()
  setRevision("2")
  disposers.push(mount())
  flush()
  expect(root.querySelector("output")?.textContent).toBe("3000")
  await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledTimes(2))
  pending.resolve({ ...saved, refreshedAt: 2000 })
  await vi.waitFor(() => expect(client.isFetching({ queryKey: ["live-widget-snapshot"] })).toBe(0))
  expect(root.querySelector("output")?.textContent).toBe("3000")
})

it.each<typeof input>([
  { ...input, params: { currency: "USD" } },
  { ...input, cardIds: ["another-card"] },
  { ...input, widgetId: "different" },
])("does not seed another snapshot identity when remounting ($widgetId, $params, $cardIds)", async (next) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const [current, setCurrent] = createSignal(input)
  const pending = Promise.withResolvers<WidgetDataResult | null>()
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockReturnValue(pending.promise)
  function Panel() {
    const query = useWidgetData(() => ({ ...current(), on: {} }), () => true)
    return <output>{query.data?.refreshedAt ?? (query.isFetching ? "Loading" : "Empty")}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  const mount = () => render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root)
  disposers.push(() => client.clear())
  const unmount = mount()
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  unmount()
  setCurrent(next)
  disposers.push(mount())
  flush()
  expect(root.textContent).toBe("Loading")
  pending.resolve(null)
  await vi.waitFor(() => expect(root.textContent).toBe("Empty"))
  expect(mocks.data).not.toHaveBeenCalled()
})

it("keeps the saved result if a code revision has no persisted snapshot yet", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const [revision, setRevision] = createSignal("1")
  const pending = Promise.withResolvers<WidgetDataResult | null>()
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockReturnValue(pending.promise)
  function Panel() {
    const query = useWidgetData(() => ({ ...input, dataRevision: revision(), on: {} }), () => true)
    return <output>{query.data?.refreshedAt ?? "Empty"}</output>
  }
  const root = document.createElement("div")
  document.body.append(root)
  const mount = () => render(() => <QueryClientProvider client={client}><Panel /></QueryClientProvider>, root)
  disposers.push(() => client.clear())
  const unmount = mount()
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  unmount()
  setRevision("2")
  disposers.push(mount())
  flush()
  expect(root.textContent).toBe("1000")
  await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledTimes(2))
  pending.resolve(null)
  await vi.waitFor(() => expect(client.isFetching({ queryKey: ["live-widget-snapshot"] })).toBe(0))
  expect(root.textContent).toBe("1000")
  expect(mocks.data).not.toHaveBeenCalled()
})
