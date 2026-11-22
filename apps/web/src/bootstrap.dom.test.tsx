/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const lifecycle = vi.hoisted(() => ({
  desktop: false,
  call: vi.fn(),
  rendered: vi.fn(async (_error?: string) => {}),
}))
vi.mock("./lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("./lib/daemon")>(), daemonCall: lifecycle.call }))
vi.mock("./lib/desktop/index", () => ({
  isDesktop: () => lifecycle.desktop,
  connectDesktop: async () => ({ backend: "http://127.0.0.1:2333", token: "token" }),
  notifyDesktopRendered: lifecycle.rendered,
}))
vi.mock("./components/app-provider", () => ({ AppProvider: () => null }))
vi.mock("./entrypoints/app/routes", async () => {
  const { createRootRoute } = await import("@tanstack/solid-router")
  return { routeTree: createRootRoute() }
})

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  lifecycle.desktop = false
  localStorage.clear()
  document.body.innerHTML = "<div id=root></div>"
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it("lets a Web user retry after app.info succeeds and the first workspace read fails", async () => {
  const state = Promise.withResolvers<never>()
  lifecycle.call.mockImplementation((method: string) => method === "app.info" ? { deepLinkScheme: "newsnext" } : state.promise)
  await import("./bootstrap")
  await vi.waitFor(() => expect(lifecycle.call).toHaveBeenCalledWith("app.state", {}, expect.anything()))
  state.reject(new Error("Workspace temporarily unavailable"))
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Workspace temporarily unavailable"))

  lifecycle.call.mockRejectedValueOnce(new Error("Retry reached the daemon"))
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Retry reached the daemon"))
  expect(document.querySelector("button")?.disabled).toBe(false)
  const reload = vi.spyOn(location, "replace").mockImplementation(() => {})
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(reload).toHaveBeenCalledWith(new URL("/", location.origin).href))
  expect(localStorage.getItem("newsnext-backend")).toBe(location.origin)
  expect(lifecycle.rendered).not.toHaveBeenCalled()
})

it("reports the first workspace read failure to the desktop shell once", async () => {
  lifecycle.desktop = true
  lifecycle.call.mockRejectedValue(new Error("Workspace temporarily unavailable"))
  await import("./bootstrap")
  await vi.waitFor(() => expect(lifecycle.rendered).toHaveBeenCalledExactlyOnceWith("Error: Workspace temporarily unavailable"))
  expect(document.getElementById("root")?.textContent).toContain("Workspace temporarily unavailable")
  expect(document.querySelector("form")).toBeNull()
})
