/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { flush, resolve } from "solid-js"
import { afterEach, expect, it, vi } from "bun:test"
import { routeTree } from "@/entrypoints/app/routes"

const state = vi.hoisted(() => ({ setBoards: undefined as ((ids: string[]) => void) | undefined }))
vi.mock("@/store/board", async () => {
  const { createSignal } = await import("solid-js")
  const [ids, setIds] = createSignal(["main"])
  state.setBoards = setIds
  return { boards: () => ids().map(id => ({ id })) }
})
vi.mock("@/store/settings", () => ({ currentBoardId: () => "main" }))
vi.mock("@/components/header", () => ({ Header: () => null }))
vi.mock("@/components/radar/radar-dialog", () => ({ RadarDialog: () => null }))
vi.mock("@/pages/board/$boardId", () => ({ BoardIdComponent: () => <div>Board</div> }))
vi.mock("@/pages/index", () => ({ IndexComponent: () => null }))

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.replaceChildren()
  state.setBoards?.(["main"])
  vi.restoreAllMocks()
})

it("moves the main window to a valid Board after another window replaces application data", async () => {
  const warnings = vi.spyOn(console, "warn")
  const client = new QueryClient()
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/board/main"] }), context: { queryClient: client }, isServer: false })
  await router.load()
  const root = document.createElement("div")
  document.body.append(root)
  const unmount = render(() => <QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>, root)
  dispose = () => {
    unmount()
    client.clear()
  }
  flush()
  await resolve(() => undefined)
  expect(router.state.location.pathname).toBe("/board/main")
  state.setBoards?.(["imported-board"])
  await vi.waitFor(() => {
    flush()
    expect(router.state.location.pathname).toBe("/board/imported-board")
  })
  expect(warnings).not.toHaveBeenCalled()
})
