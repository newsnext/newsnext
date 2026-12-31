/** @jest-environment happy-dom */
import { render } from "@solidjs/web"
import { QueryClient } from "@tanstack/solid-query"
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/solid-router"
import { flush } from "solid-js"
import { expect, it, onTestFinished, vi } from "bun:test"
import { routeTree } from "@/entrypoints/app/routes"

const definition = {
  id: "sample",
  title: "Sample",
  color: "teal",
  width: 2,
  height: 1,
  hasData: true,
  viewRevision: "v1",
  dataRevision: "d1",
  url: "about:blank",
}
const refetch = vi.fn(async () => {})
vi.mock("@/components/header", () => ({ Header: () => <header>Board navigation</header> }))
vi.mock("@/pages/board/$boardId", () => ({ BoardIdComponent: () => null }))
vi.mock("@/pages/index", () => ({ IndexComponent: () => null }))
vi.mock("@/hooks/use-i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock("@/store/board", () => ({ boards: () => [] }))
vi.mock("@/store/settings", () => ({
  recentBoardId: () => undefined,
  themeMode: () => "light",
  persistedSettings: () => ({ appearance: { appIconColor: "red" } }),
}))
vi.mock("@/hooks/use-card-activity", () => ({ useCardActivity: () => ({ active: () => true }) }))
vi.mock("@/components/card-shell/card-header", () => ({ CardHeader: () => null, CardHeaderActionButton: () => null }))
vi.mock("@/components/next-layer/catalog/use-widget-definitions", () => ({ useWidgetDefinitions: () => ({ widgets: [definition] }) }))
vi.mock("@/components/next-layer/data/use-live-widget-data", () => ({
  useWidgetData: () => ({ data: { data: { count: 2 }, refreshedAt: 1, refreshed: false }, refetch }),
}))
vi.mock("@/components/next-layer/widget-sdk", () => ({ bindWidgetSdk: () => () => {} }))

it("switches samples without replacing the sandbox, assigning an instance or changing the saved result", async () => {
  const setAttribute = Element.prototype.setAttribute
  vi.spyOn(HTMLIFrameElement.prototype, "setAttribute").mockImplementation(function (this: HTMLIFrameElement, name, value) {
    if (name === "src") setAttribute.call(this, "srcdoc", "<!doctype html>")
    setAttribute.call(this, name, value)
  })
  const root = document.createElement("div")
  document.body.append(root)
  const client = new QueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/widget-preview/sample"] }),
    context: { queryClient: client },
    isServer: false,
  })
  await router.load()
  const dispose = render(() => <RouterProvider router={router} />, root)
  onTestFinished(() => {
    dispose()
    client.clear()
    root.remove()
    vi.restoreAllMocks()
  })
  await vi.waitFor(() => expect(root.querySelector("iframe")).not.toBeNull())
  expect(root.querySelector("code")?.textContent).toBe("sample")
  expect(root.textContent).not.toContain("Board navigation")
  const frame = root.querySelector("iframe")!
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {})
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.ready", version: 1 } }))
  const last = () => post.mock.calls.at(-1)![0]
  expect(last()).toMatchObject({ status: "ready", data: { count: 2 }, liveWidgetId: undefined })
  const dimensions = () => root.querySelector("aside output")?.textContent
  expect(dimensions()).toBe("400 × 238 px")
  expect(root.querySelector("footer")).toBeNull()
  expect(root.querySelector("aside dl")).toBeNull()
  window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, data: { type: "newsnext.widget.size", version: 1, height: 186 } }))
  flush()
  expect(Array.from(root.querySelectorAll("aside dt"), label => label.textContent)).toEqual(["previewLoadTime", "previewFirstLayout"])
  expect(root.querySelectorAll("aside dd")).toHaveLength(2)
  const radio = (label: string, value: string) => [...root.querySelectorAll<HTMLButtonElement>(`[aria-label="${label}"] [role=radio]`)].find(item => item.textContent === value)!
  radio("previewColumns", "4").click()
  radio("previewRows", "2").click()
  await vi.waitFor(() => expect(last()).toMatchObject({ layout: { width: 4, height: 2 } }))
  expect(dimensions()).toBe("824 × 500 px")
  root.querySelector<HTMLButtonElement>("[aria-label=previewZoomIn]")!.click()
  flush()
  expect(root.querySelector("[title=previewActualSize]")?.textContent).toBe("110%")
  expect(dimensions()).toBe("824 × 500 px")
  expect(last()).toMatchObject({ layout: { width: 4, height: 2 } })
  Array.from(root.querySelectorAll<HTMLButtonElement>("aside button")).find(button => button.textContent === "reset")!.click()
  await vi.waitFor(() => expect(last()).toMatchObject({ layout: { width: 2, height: 1 } }))
  expect(root.querySelector("[title=previewActualSize]")?.textContent).toBe("100%")
  expect(dimensions()).toBe("400 × 238 px")
  expect(root.querySelector("iframe")).toBe(frame)

  const mode = root.querySelector<HTMLButtonElement>("[aria-label=previewData]")!
  async function change(value: string) {
    mode.click()
    const option = () => Array.from(document.querySelectorAll<HTMLElement>("[role=option]")).find(item => item.textContent === value)
    await vi.waitFor(() => expect(option()).toBeTruthy())
    option()!.click()
    await vi.waitFor(() => expect(mode.textContent).toContain(value))
    flush()
  }
  await change("previewLoading")
  expect(last()).toMatchObject({ status: "loading" })
  await change("previewEmpty")
  expect(last()).not.toHaveProperty("data")
  await change("previewError")
  expect(last()).toMatchObject({ status: "error", error: "previewError" })
  await change("previewExample")
  const editor = root.querySelector<HTMLTextAreaElement>("textarea[aria-label=previewExample]")!
  expect(JSON.parse(editor.value)).toEqual({ count: 2 })
  editor.value = "{"
  editor.dispatchEvent(new Event("input", { bubbles: true }))
  flush()
  await Promise.resolve()
  expect(editor.value).toBe("{")
  expect(editor.getAttribute("aria-invalid")).toBe("true")
  expect(root.querySelector("[role=alert]")).toBeTruthy()
  editor.value = "{\"count\":7}"
  editor.dispatchEvent(new Event("input", { bubbles: true }))
  flush()
  expect(root.querySelector("[role=alert]")).toBeNull()
  expect(last()).toMatchObject({ status: "ready", data: { count: 7 } })
  await change("previewLive")
  expect(last()).toMatchObject({ status: "ready", data: { count: 2 } })
  expect(root.querySelector("iframe")).toBe(frame)
  await change("previewExample")
  expect(JSON.parse(root.querySelector<HTMLTextAreaElement>("textarea[aria-label=previewExample]")!.value)).toEqual({ count: 7 })
  expect(refetch).not.toHaveBeenCalled()

  radio("appearance", "dark").click()
  await vi.waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true))
  await router.navigate({ to: "/widget-preview/$widgetId", params: { widgetId: "missing" } })
  await vi.waitFor(() => expect(root.textContent).toContain("noWidgetsFound"))
  expect(root.querySelector("iframe")).toBeNull()
  expect(document.documentElement.classList.contains("dark")).toBe(false)
  await router.navigate({ to: "/" })
  await vi.waitFor(() => expect(root.textContent).toContain("Board navigation"))
})
