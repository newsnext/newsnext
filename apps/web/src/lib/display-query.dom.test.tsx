/** @jest-environment happy-dom */
import type { JSX } from "@solidjs/web"
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createEffect, createSignal, flush, For } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { displayQuery } from "./display-query"

const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
})
function mount(client: QueryClient, view: () => JSX.Element) {
  const root = document.createElement("div")
  document.body.append(root)
  disposers.push(render(() => <QueryClientProvider client={client}>{view()}</QueryClientProvider>, root))
  disposers.push(() => client.clear())
  return root
}

it("displays cache pushes during a pending refresh and retains them after failure", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const key = ["view"]
  client.setQueryData(key, { text: "Initial" })
  const gate = Promise.withResolvers<{ text: string }>()
  const contentChanged = vi.fn()
  function Panel() {
    const query = displayQuery(() => ({ queryKey: key, queryFn: () => gate.promise, staleTime: Infinity }))
    createEffect(() => query.data, contentChanged)
    return (
      <output>
        {query.data?.text}
        {" "}
        {query.isError ? "Offline" : query.isFetching ? "Refreshing" : ""}
      </output>
    )
  }
  const root = mount(client, Panel)
  await vi.waitFor(() => expect(root.textContent).toBe("Initial "))
  const refresh = client.invalidateQueries({ queryKey: key })
  await vi.waitFor(() => expect(root.textContent).toBe("Initial Refreshing"))
  expect(contentChanged).toHaveBeenCalledOnce()
  client.setQueryData(key, { text: "Pushed" })
  await vi.waitFor(() => expect(root.textContent).toBe("Pushed Refreshing"))
  gate.reject(new Error("Offline"))
  await refresh
  await vi.waitFor(() => expect(root.textContent).toBe("Pushed Offline"))
})

it("shares requests and cancels only after their final mounted consumer leaves", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const [ids, setIds] = createSignal([1, 2])
  let signal: AbortSignal | undefined
  const load = vi.fn((context: { signal: AbortSignal }) => {
    signal = context.signal
    return new Promise<string>((_resolve, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }))
  })
  function Panel() {
    const query = displayQuery(() => ({ queryKey: ["shared"], queryFn: load }))
    return <output>{query.data ?? "Loading"}</output>
  }
  mount(client, () => <For each={ids()}>{() => <Panel />}</For>)
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
  setIds([1])
  flush()
  expect(signal?.aborted).toBe(false)
  setIds([])
  flush()
  expect(signal?.aborted).toBe(true)
  expect(client.getQueryCache().find({ queryKey: ["shared"] })?.getObserversCount()).toBe(0)
})

it("releases disabled consumers' requests while retaining their data and other active previews", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["retained"], "Saved")
  const [activeIds, setActiveIds] = createSignal([1, 2])
  let signal: AbortSignal | undefined
  const load = vi.fn((context: { signal: AbortSignal }) => {
    signal = context.signal
    return new Promise<string>((_resolve, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }))
  })
  function Panel(props: { id: number }) {
    const query = displayQuery(() => ({ queryKey: ["retained"], queryFn: load, enabled: activeIds().includes(props.id) }))
    return <output>{query.data ?? "Loading"}</output>
  }
  const root = mount(client, () => <For each={[1, 2]}>{id => <Panel id={id} />}</For>)
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
  setActiveIds([2])
  flush()
  expect(signal?.aborted).toBe(false)
  setActiveIds([])
  flush()
  expect(signal?.aborted).toBe(true)
  expect(root.textContent).toBe("SavedSaved")
})

it.each(["switch", "unmount"])("releases the old request when its last active consumer leaves by %s", async (change) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["old"], "Saved")
  const [key, setKey] = createSignal("old")
  const [mounted, setMounted] = createSignal(true)
  const signals = new Map<string, AbortSignal>()
  const load = vi.fn((context: { signal: AbortSignal, queryKey: readonly string[] }) => {
    signals.set(context.queryKey[0]!, context.signal)
    return new Promise<string>((_resolve, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason), { once: true }))
  })
  function Panel(props: { active: boolean }) {
    const query = displayQuery(() => ({ queryKey: [props.active ? key() : "old"], queryFn: load, enabled: props.active }))
    return <output>{query.data ?? "Loading"}</output>
  }
  const root = mount(client, () => (
    <>
      <Panel active={false} />
      {mounted() && <Panel active />}
    </>
  ))
  await vi.waitFor(() => expect(signals.has("old")).toBe(true))
  if (change === "switch")
    setKey("new")
  else
    setMounted(false)
  flush()
  expect(signals.get("old")!.aborted).toBe(true)
  expect(root.querySelector("output")?.textContent).toBe("Saved")
})
