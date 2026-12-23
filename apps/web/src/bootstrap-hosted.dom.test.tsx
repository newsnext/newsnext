/** @jest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "bun:test"

const app = vi.hoisted(() => ({ info: vi.fn(), render: vi.fn(), register: vi.fn() }))
vi.mock("./lib/runtime", () => ({ isHosted: true, pwaEnabled: true }))
vi.mock("./lib/pwa-update", () => ({ registerPwa: app.register }))
vi.mock("./lib/daemon", async importOriginal => ({ ...await importOriginal<typeof import("./lib/daemon")>(), daemonCall: app.info }))
vi.mock("./entrypoints/app/main", () => ({ renderApp: app.render }))

let link: HTMLLinkElement

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  app.info.mockResolvedValue({ deepLinkScheme: "newsnext" })
  link = document.createElement("link")
  link.id = "newsnext-app"
  link.href = "/assets/app.js"
  document.head.append(link)
  document.body.innerHTML = "<div id=root></div>"
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  history.replaceState(null, "", "/")
  link.remove()
  document.body.replaceChildren()
})

async function openConnect() {
  await import("./bootstrap")
  await vi.waitFor(() => expect(document.querySelector("input")).not.toBeNull())
}

function submit(address: string) {
  document.querySelector("input")!.value = address
  document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
}

it("preloads on submit and enters the app after one successful handshake without navigating", async () => {
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {})
  const info = Promise.withResolvers<{ deepLinkScheme: string }>()
  app.info.mockReturnValueOnce(info.promise)
  await openConnect()
  expect(document.querySelector("input")?.value).toBe("http://localhost:7332")
  expect(link.rel).toBe("")
  expect(app.info).not.toHaveBeenCalled()
  expect(app.register).not.toHaveBeenCalled()
  submit("http://localhost:2333/")
  expect(link.rel).toBe("modulepreload")
  expect(app.render).not.toHaveBeenCalled()
  expect(app.register).not.toHaveBeenCalled()
  info.resolve({ deepLinkScheme: "newsnext" })
  await vi.waitFor(() => expect(app.render).toHaveBeenCalledOnce())
  expect(app.register).toHaveBeenCalledOnce()
  expect(app.info).toHaveBeenCalledExactlyOnceWith("app.info", {}, expect.anything())
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:2333")
  expect(replace).not.toHaveBeenCalled()
})

it("starts the app directly for a saved server and preserves the Board URL", async () => {
  localStorage.setItem("newsnext-backend", "http://localhost:7332")
  history.replaceState(null, "", "/board/example?other=1#item")
  await import("./bootstrap")
  await vi.waitFor(() => expect(app.render).toHaveBeenCalledOnce())
  expect(link.rel).toBe("modulepreload")
  expect(app.info).toHaveBeenCalledOnce()
  expect(app.register).toHaveBeenCalledOnce()
  expect(document.querySelector("input")).toBeNull()
  expect(location.href).toEndWith("/board/example?other=1#item")
})

it("keeps the saved service on failure and clears only the connection flag on success", async () => {
  localStorage.setItem("newsnext-backend", "http://localhost:7332")
  history.replaceState(null, "", "/?connect=1&other=1")
  app.info.mockRejectedValueOnce(new Error("Unavailable"))
  await openConnect()
  expect(link.rel).toBe("")
  submit("http://localhost:2333")
  await vi.waitFor(() => expect(document.querySelector("[role=alert]")?.textContent).toContain("Unavailable"))
  expect(app.render).not.toHaveBeenCalled()
  expect(app.register).not.toHaveBeenCalled()
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:7332")
  submit("http://localhost:7444")
  await vi.waitFor(() => expect(app.render).toHaveBeenCalledOnce())
  expect(app.register).toHaveBeenCalledOnce()
  expect(location.search).toBe("?other=1")
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:7444")
})

it("isolates stores loaded during a failed startup when changing services", async () => {
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {})
  localStorage.setItem("newsnext-backend", "http://localhost:7332")
  app.info.mockRejectedValueOnce(new Error("Unavailable"))
  await openConnect()
  submit("http://localhost:2333")
  await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce())
  expect(app.render).not.toHaveBeenCalled()
  expect(localStorage.getItem("newsnext-backend")).toBe("http://localhost:2333")
})
