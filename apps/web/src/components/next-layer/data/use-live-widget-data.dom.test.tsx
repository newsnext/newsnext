/** @jest-environment happy-dom */
import type { WidgetDataResult } from "@newsnext/sdk/runtime"
import type { JSX } from "@solidjs/web"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { daemonEvents } from "@/lib/daemon"
import { getWidgetDataQueryOptions, useWidgetData, widgetInputKey } from "./use-live-widget-data"

const mocks = vi.hoisted(() => ({ data: vi.fn(), readSnapshot: vi.fn() }))
vi.mock("@/lib/widget/sdk-client", () => ({ widgets: mocks }))
const placed = vi.hoisted(() => ({ load: vi.fn(), readSnapshot: vi.fn() }))
vi.mock("@/lib/actions", () => ({ actions: { liveWidget: placed } }))

const input = { widgetId: "gold", cardIds: [] as string[], params: {}, dataRevision: "1" }
const saved: WidgetDataResult = { data: { gold: { latest: 862 } }, errors: [], refreshedAt: 1000 }
const disposers: Array<() => void> = []
function mountPanel(client: QueryClient, view: () => JSX.Element) {
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}>{view()}</QueryClientProvider>, root))
  disposers.push(() => client.clear())
  return root
}
function notifyWidget(target: Pick<typeof input, "widgetId" | "cardIds" | "params"> = input) {
  daemonEvents.dispatchEvent(new CustomEvent("widget.changed", { detail: { widgetId: target.widgetId, inputKey: widgetInputKey(target) } }))
}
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
  const root = mountPanel(client, () => <Panel />)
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
  const root = mountPanel(client, () => <Panel />)
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  setCurrent(next)
  await vi.waitFor(() => expect(mocks.data).toHaveBeenCalledTimes(2))
  expect(root.textContent).toBe("1000")
  refresh.reject(new Error("Offline"))
  await vi.waitFor(() => expect(root.textContent).toBe("1000 Offline"))
})

it("prefers a newer persisted snapshot over an older in-memory result during refresh", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(getWidgetDataQueryOptions(input, client).queryKey, saved, { updatedAt: 1 })
  const refresh = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(() => input, () => true)
    return <output>{query.data?.refreshedAt ?? "Loading"}</output>
  }
  const root = mountPanel(client, () => <Panel />)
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
  const root = mountPanel(client, () => <Panel />)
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
    return (
      <output>
        {query.data?.refreshedAt ?? "Empty"}
        {query.error?.message}
      </output>
    )
  }
  const root = mountPanel(client, () => <Panel />)
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  expect(mocks.data).not.toHaveBeenCalled()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  notifyWidget()
  await vi.waitFor(() => expect(root.textContent).toBe("2000"))
  setActive(false)
  flush()
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 3000 })
  const reads = mocks.readSnapshot.mock.calls.length
  notifyWidget()
  await Promise.resolve()
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(reads)
  setActive(true)
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("3000"))
  mocks.readSnapshot.mockRejectedValueOnce(new Error("Offline"))
  notifyWidget()
  await vi.waitFor(() => expect(root.textContent).toBe("3000Offline"))
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 3000 })
  notifyWidget()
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
  const root = mountPanel(client, () => <Panel />)
  flush()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("1000"))
  expect(mocks.data).not.toHaveBeenCalled()
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("2000"))
  expect(mocks.data).toHaveBeenCalledWith(expect.objectContaining({ trigger: "manual" }), expect.anything())
  mocks.data.mockRejectedValue(new Error("Offline"))
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("2000Offline"))
  // A notification can belong to another instance of the same definition.
  notifyWidget()
  await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(client.isFetching()).toBe(0))
  expect(root.querySelector("output")?.textContent).toBe("2000Offline")
  mocks.readSnapshot.mockResolvedValue({ ...saved, refreshedAt: 3000 })
  notifyWidget()
  await vi.waitFor(() => expect(root.querySelector("output")?.textContent).toBe("3000"))
  expect(mocks.data).toHaveBeenCalledTimes(2)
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
  const key = getWidgetDataQueryOptions({ ...input, dataRevision: "2" }, client).queryKey
  await vi.waitFor(() => expect(client.getQueryState(key)?.status).toBe(on ? "error" : "success"))
  expect(mocks.data).toHaveBeenCalledTimes(on ? 0 : 2)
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
  await vi.waitFor(() => expect(client.isFetching({ queryKey: ["live-widget"] })).toBe(0))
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
  await vi.waitFor(() => expect(client.isFetching({ queryKey: ["live-widget"] })).toBe(0))
  expect(root.textContent).toBe("1000")
  expect(mocks.data).not.toHaveBeenCalled()
})

it("observes a single Widget query and cancels its snapshot only after the last view leaves", async () => {
  const client = new QueryClient()
  const snapshot = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockReturnValue(snapshot.promise)
  const [count, setCount] = createSignal(2)
  function Panel(props: { id: number }) {
    const query = useWidgetData(() => ({ ...input, cardIds: props.id === 1 ? ["a", "b"] : ["b", "a"] }), () => props.id <= count())
    return <output>{query.data?.refreshedAt ?? "Empty"}</output>
  }
  const root = mountPanel(client, () => (
    <>
      <Panel id={1} />
      <Panel id={2} />
    </>
  ))
  await vi.waitFor(() => expect(mocks.readSnapshot).toHaveBeenCalledOnce())
  expect(client.getQueryCache().findAll({ type: "active" })).toHaveLength(1)
  expect(mocks.data).not.toHaveBeenCalled()
  const signal = mocks.readSnapshot.mock.calls[0]![1].signal as AbortSignal
  setCount(1)
  flush()
  expect(signal.aborted).toBe(false)
  setCount(0)
  flush()
  expect(signal.aborted).toBe(true)
  snapshot.resolve(saved)
  await snapshot.promise
  flush()
  expect(root.textContent).toBe("EmptyEmpty")
  expect(mocks.data).not.toHaveBeenCalled()
  expect(client.getQueryCache().getAll().every(query => query.state.data === undefined)).toBe(true)
})

it("updates only matching inputs and shares a placed snapshot across equivalent instances", async () => {
  const client = new QueryClient()
  const usd = { ...input, params: { currency: "USD" }, cardIds: ["a", "b"], on: {} }
  const others = [
    { ...usd, params: { currency: "CNY" } },
    { ...usd, cardIds: ["a"] },
  ]
  placed.readSnapshot.mockResolvedValue(null)
  placed.load.mockResolvedValue({ ...saved, refreshedAt: 2000 })
  function Panel(props: { id: string, config: typeof usd }) {
    const query = useWidgetData(() => ({ ...props.config, liveWidgetId: props.id }), () => true)
    return <button onClick={() => void query.refetch()}>{query.data?.refreshedAt ?? "-"}</button>
  }
  const root = mountPanel(client, () => (
    <>
      <Panel id="first" config={usd} />
      <Panel id="second" config={{ ...usd, cardIds: ["b", "a"] }} />
      <Panel id="other-params" config={others[0]!} />
      <Panel id="other-cards" config={others[1]!} />
    </>
  ))
  await vi.waitFor(() => expect(placed.readSnapshot).toHaveBeenCalledTimes(3))
  await vi.waitFor(() => expect(client.isFetching()).toBe(0))
  expect(root.textContent).toBe("----")
  placed.readSnapshot.mockResolvedValue(saved)
  notifyWidget({ ...usd, widgetId: "other" })
  notifyWidget(usd)
  await vi.waitFor(() => expect(root.textContent).toBe("10001000--"))
  expect(placed.readSnapshot).toHaveBeenCalledTimes(4)
  expect(placed.load).not.toHaveBeenCalled()
  root.querySelectorAll("button")[1]!.click()
  await vi.waitFor(() => expect(root.textContent).toBe("20002000--"))
  expect(placed.load).toHaveBeenCalledExactlyOnceWith({ liveWidgetId: "second", trigger: "manual" }, { signal: expect.any(AbortSignal) })
  expect(mocks.data).not.toHaveBeenCalled()
  expect(mocks.readSnapshot).not.toHaveBeenCalled()
})

it("coalesces notifications during a visible refresh and catches up without another execution", async () => {
  const client = new QueryClient()
  const refresh = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockResolvedValueOnce(saved).mockResolvedValue({ ...saved, refreshedAt: 3000 })
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(() => input, () => true)
    return <output>{query.data?.refreshedAt}</output>
  }
  const root = mountPanel(client, () => (
    <>
      <Panel />
      <Panel />
    </>
  ))
  await vi.waitFor(() => expect(root.textContent).toBe("10001000"))
  expect(mocks.data).toHaveBeenCalledOnce()
  expect(mocks.data).toHaveBeenCalledWith(expect.objectContaining({ trigger: "visible" }), expect.anything())
  for (let index = 0; index < 2; index++)
    notifyWidget()
  expect(mocks.data.mock.calls[0]![1].signal.aborted).toBe(false)
  refresh.resolve({ ...saved, refreshedAt: 2000 })
  await vi.waitFor(() => expect(root.textContent).toBe("30003000"))
  expect(mocks.data).toHaveBeenCalledOnce()
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(2)
  expect(client.getQueryCache().findAll({ type: "active" })).toHaveLength(1)
})

it("keeps a manual refresh local to that invocation and resumes visible refreshes on reconnect", async () => {
  const client = new QueryClient()
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockResolvedValueOnce(saved).mockResolvedValueOnce({ ...saved, refreshedAt: 2000 }).mockResolvedValueOnce({ ...saved, refreshedAt: 3000 })
  function Panel() {
    const query = useWidgetData(() => input, () => true)
    return <button onClick={() => void query.refetch()}>{query.data?.refreshedAt}</button>
  }
  const root = mountPanel(client, () => <Panel />)
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  root.querySelector("button")!.click()
  await vi.waitFor(() => expect(root.textContent).toBe("2000"))
  await client.invalidateQueries()
  await vi.waitFor(() => expect(root.textContent).toBe("3000"))
  expect(mocks.data.mock.calls.map(([input]) => input.trigger)).toEqual(["visible", "manual", "visible"])
  expect(mocks.readSnapshot).toHaveBeenCalledTimes(2)
})

it("resumes an interrupted execution on re-entry without dropping the hydrated snapshot", async () => {
  const client = new QueryClient()
  const [active, setActive] = createSignal(true)
  const refresh = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockReturnValueOnce(refresh.promise).mockResolvedValue({ ...saved, refreshedAt: 3000 })
  function Panel() {
    const query = useWidgetData(() => input, active)
    return <output>{query.data?.refreshedAt}</output>
  }
  const root = mountPanel(client, () => <Panel />)
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  const signal = mocks.data.mock.calls[0]![1].signal as AbortSignal
  expect(signal).toBe(mocks.readSnapshot.mock.calls[0]![1].signal)
  setActive(false)
  flush()
  expect(signal.aborted).toBe(true)
  refresh.resolve({ ...saved, refreshedAt: 4000 })
  await refresh.promise
  expect(root.textContent).toBe("1000")
  setActive(true)
  flush()
  await vi.waitFor(() => expect(root.textContent).toBe("3000"))
  expect(mocks.readSnapshot).toHaveBeenCalledOnce()
  expect(mocks.data).toHaveBeenCalledTimes(2)
})

it("applies a visible trigger change without requiring a new Widget data revision", async () => {
  const client = new QueryClient()
  const [visible, setVisible] = createSignal(false)
  const refresh = Promise.withResolvers<WidgetDataResult>()
  mocks.readSnapshot.mockResolvedValue(saved)
  mocks.data.mockReturnValue(refresh.promise)
  function Panel() {
    const query = useWidgetData(() => ({ ...input, on: visible() ? undefined : {} }), () => true)
    return <output>{query.data?.refreshedAt}</output>
  }
  const root = mountPanel(client, () => <Panel />)
  await vi.waitFor(() => expect(root.textContent).toBe("1000"))
  expect(mocks.data).not.toHaveBeenCalled()
  setVisible(true)
  await vi.waitFor(() => expect(mocks.data).toHaveBeenCalledOnce())
  const signal = mocks.data.mock.calls[0]![1].signal as AbortSignal
  setVisible(false)
  await vi.waitFor(() => expect(signal.aborted).toBe(true))
  refresh.resolve({ ...saved, refreshedAt: 2000 })
  await vi.waitFor(() => expect(client.isFetching()).toBe(0))
  expect(root.textContent).toBe("1000")
  expect(mocks.data).toHaveBeenCalledOnce()
})
