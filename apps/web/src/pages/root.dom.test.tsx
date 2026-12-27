/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { createStore, flush, reconcile, resolve } from "solid-js"
import { afterEach, expect, it, onTestFinished, vi } from "bun:test"
import { routeTree } from "@/entrypoints/app/routes"
import { recentBoardId, rememberBoardId } from "@/store/settings"

function workspace(ids: string[]) {
  return {
    boardOrder: ids,
    boards: Object.fromEntries(ids.map(id => [id, { name: id, layer: id === "other" ? "next" : "now" }])),
  }
}
const [state, setState] = createStore({ data: workspace(["main", "other"]) })
function setBoards(ids: string[]) {
  setState((draft) => {
    reconcile(workspace(ids))(draft.data)
  })
}
let preferred: string | null = null
vi.mock("@/lib/daemon", () => ({ getDaemonBackend: () => location.origin }))
vi.mock("@/lib/actions", () => ({ actions: {} }))
vi.mock("@/lib/appearance/theme", () => ({ handleThemeSwitch: () => {} }))
vi.mock("@/store/daemon-state", () => ({
  applicationState: () => ({
    settings: { general: { defaultBoardId: preferred } },
    data: state.data,
  }),
}))
vi.mock("@/components/header", async () => {
  const { useBoardRoute } = await import("@/hooks/use-board-route")
  return {
    Header() {
      const { boardId, layer } = useBoardRoute()
      return (
        <header>
          {boardId()}
          /
          {layer()}
        </header>
      )
    },
  }
})
vi.mock("@/pages/widget-preview", () => ({ WidgetPreview: () => <div>Preview</div> }))
vi.mock("@/components/board-view", () => ({
  BoardView: (props: { boardId: string, layer: string }) => (
    <article>
      {props.boardId}
      /
      {props.layer}
    </article>
  ),
}))

afterEach(() => {
  document.body.replaceChildren()
  setBoards(["main", "other"])
  preferred = null
  rememberBoardId("")
  localStorage.clear()
  vi.restoreAllMocks()
})

async function open(href: string) {
  const client = new QueryClient()
  const history = createMemoryHistory({ initialEntries: [href] })
  const router = createRouter({ routeTree, history, context: { queryClient: client }, isServer: false })
  await router.load()
  const root = document.createElement("div")
  document.body.append(root)
  const unmount = render(() => <QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>, root)
  onTestFinished(() => {
    unmount()
    client.clear()
    root.remove()
  })
  flush()
  await resolve(() => undefined)
  const visible = (value: string) => vi.waitFor(() => {
    flush()
    expect(root.querySelector("header")?.textContent).toBe(value)
    expect(root.querySelector("article")?.textContent).toBe(value)
  })
  return { router, history, visible, root }
}

it("replaces the index using the default Board and preserves an explicit layer", async () => {
  rememberBoardId("main")
  preferred = "other"
  const { router, history, visible } = await open("/?layer=now")
  await visible("other/now")
  expect(router.state.location.href).toBe("/board/other?layer=now")
  expect(history.length).toBe(1)
  expect(recentBoardId()).toBe("other")
})

it("uses a valid recent Board when the configured default disappeared", async () => {
  preferred = "deleted"
  rememberBoardId("other")
  const { visible } = await open("/")
  await visible("other/next")
})

function updateDeviceState(newValue: string | null, key = "newsnext-device-state") {
  window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage, newValue }))
  flush()
}

it("ignores another daemon's Board history and tolerates corrupted local data", () => {
  rememberBoardId("main")
  expect(JSON.parse(localStorage.getItem("newsnext-device-state")!)).toEqual({ version: 1, currentBoardId: "main" })
  updateDeviceState(JSON.stringify({ version: 1, currentBoardId: "other" }), "newsnext-device-state:http://localhost:7331")
  expect(recentBoardId()).toBe("main")
  updateDeviceState("{")
  expect(recentBoardId()).toBe("")
})

it("keeps each tab on its URL when device history changes and follows back/forward", async () => {
  const { router, history, visible, root } = await open("/board/main?layer=next")
  await visible("main/next")
  const view = root.querySelector("article")
  expect(recentBoardId()).toBe("main")
  updateDeviceState(JSON.stringify({ version: 1, currentBoardId: "other" }))
  await resolve(() => undefined)
  expect(recentBoardId()).toBe("other")
  expect(router.state.location.href).toBe("/board/main?layer=next")
  await visible("main/next")
  await router.navigate({ to: "/board/$boardId", params: { boardId: "other" }, search: { layer: "now" } })
  await visible("other/now")
  history.back()
  await visible("main/next")
  expect(recentBoardId()).toBe("main")
  history.forward()
  await visible("other/now")
  expect(root.querySelector("article")).toBe(view)
  expect(recentBoardId()).toBe("other")
})

it("replaces a removed Board after import, including a temporarily empty workspace", async () => {
  const warnings = vi.spyOn(console, "warn")
  const { router, history, visible } = await open("/board/main")
  await visible("main/now")
  setBoards([])
  flush()
  expect(router.state.location.pathname).toBe("/board/main")
  setBoards(["imported-board"])
  await visible("imported-board/now")
  expect(router.state.location.pathname).toBe("/board/imported-board")
  expect(history.length).toBe(1)
  expect(recentBoardId()).toBe("imported-board")
  expect(warnings).not.toHaveBeenCalled()
})

it("recovers the same Board when a snapshot is restored without changing the URL", async () => {
  const { history, visible } = await open("/board/main")
  await visible("main/now")
  setBoards([])
  flush()
  setBoards(["main"])
  await visible("main/now")
  expect(history.length).toBe(1)
})

it("replaces an unknown Board with the recent Board without picking an inherited property", async () => {
  rememberBoardId("other")
  const { history, visible } = await open("/board/constructor")
  await visible("other/next")
  expect(history.length).toBe(1)
})

it("leaves the Board layout for the standalone preview without redirecting back", async () => {
  const { router, history, visible, root } = await open("/board/main?layer=next")
  await visible("main/next")
  await router.navigate({ to: "/widget-preview/$widgetId", params: { widgetId: "demo" } })
  await vi.waitFor(() => expect(root.textContent).toBe("Preview"))
  rememberBoardId("other")
  flush()
  expect(router.state.location.href).toBe("/widget-preview/demo")
  history.back()
  await visible("main/next")
})
