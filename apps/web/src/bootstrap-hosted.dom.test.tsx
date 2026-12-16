/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const app = vi.hoisted(() => ({ info: vi.fn(), render: vi.fn() }))
vi.mock("./lib/runtime", () => ({ isHosted: true, pwaEnabled: false }))
vi.mock("./lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("./lib/daemon")>(), daemonCall: app.info }))
vi.mock("./entrypoints/app/main", () => ({ renderApp: app.render }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  app.info.mockResolvedValue({ deepLinkScheme: "newsnext" })
  document.body.innerHTML = "<div id=root></div>"
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  history.replaceState(null, "", "/")
  document.body.replaceChildren()
})

async function submit(address: string) {
  await vi.waitFor(() => expect(document.querySelector("input")).not.toBeNull())
  document.querySelector("input")!.value = address
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
}

it("enters the app after one successful handshake without navigating", async () => {
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {})
  await import("./bootstrap")
  await vi.waitFor(() => expect(document.querySelector("input")?.value).toBe("http://localhost:7332"))
  await submit("http://localhost:2333/")
  await vi.waitFor(() => expect(app.render).toHaveBeenCalledOnce())
  expect(app.info).toHaveBeenCalledExactlyOnceWith("app.info", {}, expect.anything())
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:2333")
  expect(replace).not.toHaveBeenCalled()
})

it("keeps the saved service on failure and clears only the connection flag on success", async () => {
  localStorage.setItem("newsnext-backend", "http://localhost:7332")
  history.replaceState(null, "", "/?connect=1&other=1")
  app.info.mockRejectedValueOnce(new Error("Unavailable"))
  await import("./bootstrap")
  await submit("http://localhost:2333")
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Unavailable"))
  expect(app.render).not.toHaveBeenCalled()
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:7332")
  await submit("http://localhost:7444")
  await vi.waitFor(() => expect(app.render).toHaveBeenCalledOnce())
  expect(location.search).toBe("?other=1")
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:7444")
})

it("isolates stores loaded during a failed startup when changing services", async () => {
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {})
  localStorage.setItem("newsnext-backend", "http://localhost:7332")
  app.info.mockRejectedValueOnce(new Error("Unavailable"))
  await import("./bootstrap")
  await submit("http://localhost:2333")
  await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce())
  expect(app.render).not.toHaveBeenCalled()
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:2333")
})
