/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, expect, it, vi } from "bun:test"
import { displayQuery } from "@/lib/display-query"
import QueryDevtools from "./query-devtools"

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

it("inspects live cache data without enabling offscreen queries, then releases subscriptions", async () => {
  const warnings = vi.spyOn(console, "warn")
  const errors = vi.spyOn(console, "error")
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const load = vi.fn(async () => "Fresh")
  client.setQueryData(["card", "saved"], "Cached")
  function Content() {
    displayQuery(() => ({ queryKey: ["card", "saved"], queryFn: load, enabled: false }))
    return <QueryDevtools />
  }
  const root = document.createElement("div")
  document.body.append(root)
  const unmount = render(() => <QueryClientProvider client={client}><Content /></QueryClientProvider>, root)
  dispose = () => {
    unmount()
    client.clear()
  }
  await vi.waitFor(() => expect(root.querySelectorAll("[aria-label='Open Tanstack query devtools']")).toHaveLength(1), { timeout: 3000 })
  root.querySelector<HTMLButtonElement>("[aria-label='Open Tanstack query devtools']")!.click()
  await vi.waitFor(() => expect(root.textContent).toContain("[\"card\",\"saved\"]"))
  root.querySelector<HTMLButtonElement>("button[aria-label='Query key [\"card\",\"saved\"], disabled']")!.click()
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>(".tsqd-query-details-data-explorer input")?.value).toBe("Cached"))
  client.setQueryData(["card", "saved"], "Updated")
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>(".tsqd-query-details-data-explorer input")?.value).toBe("Updated"))
  expect(load).not.toHaveBeenCalled()
  expect(root.querySelector("[aria-label='Open TanStack Devtools']")).toBeNull()
  expect(root.querySelector("[aria-label='Open TanStack Router Devtools']")).toBeNull()
  expect(warnings).not.toHaveBeenCalled()
  expect(errors).not.toHaveBeenCalled()
  unmount()
  dispose = () => client.clear()
  expect(client.getQueryCache().hasListeners()).toBe(false)
  expect(client.getQueryCache().find({ queryKey: ["card", "saved"] })?.getObserversCount()).toBe(0)
})
