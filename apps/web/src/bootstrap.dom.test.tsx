/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const lifecycle = vi.hoisted(() => ({
  call: vi.fn(),
  disconnect: vi.fn(),
}))
vi.mock("./lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("./lib/daemon")>(), daemonCall: lifecycle.call, connectDaemonEvents: vi.fn(), disconnectDaemonEvents: lifecycle.disconnect }))
vi.mock("./components/app-provider", () => ({ AppProvider: () => null }))
vi.mock("./entrypoints/app/routes", async () => {
  const { createRootRoute } = await import("@tanstack/solid-router")
  return { routeTree: createRootRoute() }
})

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  localStorage.clear()
  document.body.innerHTML = "<div id=root></div>"
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it("lets a Web user retry after app.info succeeds and the first workspace read fails", async () => {
  const requested = Promise.withResolvers<void>()
  const state = Promise.withResolvers<never>()
  lifecycle.call.mockImplementation((method: string) => {
    if (method === "app.info")
      return { deepLinkScheme: "newsnext" }
    requested.resolve()
    return state.promise
  })
  localStorage.setItem("newsnext-backend", "http://localhost:2333")
  await import("./bootstrap")
  await requested.promise
  expect(lifecycle.call).toHaveBeenCalledWith("app.state", {}, expect.anything())
  state.reject(new Error("Workspace temporarily unavailable"))
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Workspace temporarily unavailable"))

  expect(lifecycle.disconnect).toHaveBeenCalledOnce()
  expect(document.querySelector("input")?.value).toBe(location.origin)
  expect(document.querySelector("button")?.textContent).toBe("Retry")
  lifecycle.call.mockRejectedValueOnce(new Error("Retry reached the daemon"))
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Retry reached the daemon"))
  expect(document.querySelector("button")?.disabled).toBe(false)
  lifecycle.call.mockImplementation((method: string) => method === "app.info" ? { deepLinkScheme: "newsnext" } : Promise.reject(new Error("Workspace retry reached the daemon")))
  const reload = vi.spyOn(location, "replace").mockImplementation(() => {})
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Workspace retry reached the daemon"))
  expect(reload).not.toHaveBeenCalled()
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:2333")
})
