/** @jest-environment happy-dom */
import { expect, it, vi } from "bun:test"
import { flush } from "solid-js"
import { localWebFallback } from "@/lib/backend"
import { renderBackendConnection } from "./backend-connection"

it("submits the edited service address instead of the initial value", async () => {
  const connect = vi.fn(async () => {})
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const dispose = renderBackendConnection({ initialAddress: "http://localhost:7332", connect })
  try {
    flush()
    const input = root.querySelector("input")!
    expect(input.defaultValue).toBe("http://localhost:7332")
    expect(input.disabled).toBe(false)
    expect(input.readOnly).toBe(false)
    input.focus()
    async function edit(value: string, data: string | null) {
      input.value = value
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: data ? "insertText" : "deleteContentBackward", data }))
      await Promise.resolve()
      expect(input.value).toBe(value)
      flush()
      expect(input.value).toBe(value)
    }
    const prefix = "http://localhost:"
    while (input.value.length > prefix.length)
      await edit(input.value.slice(0, -1), null)
    for (const digit of "2333")
      await edit(input.value + digit, digit)
    root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(connect).toHaveBeenCalledExactlyOnceWith("http://localhost:2333"))
  } finally {
    dispose()
    root.remove()
  }
})

it("offers the local Web UI only for failed HTTP loopback connections from HTTPS", async () => {
  vi.stubGlobal("navigator", { languages: ["zh-CN"], vendor: "Apple Computer, Inc.", userAgent: "Version/27.0 Safari/605.1.15" })
  vi.stubGlobal("location", new URL("https://web.newsnext.app"))
  const root = document.createElement("div")
  root.id = "root"
  document.body.append(root)
  const dispose = renderBackendConnection({
    initialAddress: "http://localhost:7331",
    initialError: new TypeError("Load failed"),
    connect: async () => {
      throw new TypeError("Load failed")
    },
  })
  try {
    flush()
    const link = () => root.querySelector("a")?.getAttribute("href")
    expect(document.documentElement.lang).toBe("en")
    expect(root.querySelector("h1")?.textContent).toBe("Connect to NewsNext")
    expect(root.querySelector("a")?.textContent).toContain("Open NewsNext locally")
    expect(link()).toBe("http://localhost:7331")
    const alert = () => root.querySelector("[role=alert]")?.textContent
    expect(alert()).toContain("Safari")
    expect(alert()).not.toContain("Load failed")
    const input = root.querySelector("input")!
    input.value = "http://127.0.0.1:2333"
    input.dispatchEvent(new InputEvent("input", { bubbles: true }))
    flush()
    expect(link()).toBeUndefined()
    root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(link()).toBe(input.value))
    expect(alert()).toContain("Safari")
  } finally {
    dispose()
    root.remove()
    vi.unstubAllGlobals()
  }
})

it("limits fallback links to plain HTTP loopback origins from an HTTPS page", () => {
  vi.stubGlobal("location", new URL("https://web.newsnext.app"))
  try {
    expect(localWebFallback("http://[::1]:2333/")).toBe("http://[::1]:2333")
    for (const address of ["http://localhost.example", "http://user@localhost", "http://localhost/api", "https://localhost", "invalid"])
      expect(localWebFallback(address)).toBeUndefined()
    vi.stubGlobal("location", new URL("http://localhost:7333"))
    expect(localWebFallback("http://localhost:7332")).toBeUndefined()
  } finally {
    vi.unstubAllGlobals()
  }
})
