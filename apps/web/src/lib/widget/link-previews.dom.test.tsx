/** @jest-environment happy-dom */
import { resolve } from "node:path"
import { afterEach, expect, it, vi } from "bun:test"

const { bindLinkPreviews, createPreviewLink, createView } = await import(resolve("apps/web/public/widgets/newsnext.js"))
const disposers: Array<() => void> = []
afterEach(() => {
  disposers.splice(0).forEach(dispose => dispose())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("requires the current host layout instead of estimating a span for old payloads", () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  const render = vi.fn()
  const view = createView({ root, render })
  disposers.push(() => view.dispose())
  const payload = { type: "newsnext.widget.data", version: 1, status: "ready", data: {} }
  for (const layout of [undefined, { width: 1, height: 2 }, { width: 2.5, height: 2 }, { width: 2, height: 0 }]) {
    window.dispatchEvent(new MessageEvent("message", { source: window, data: { ...payload, layout } }))
  }
  expect(render).not.toHaveBeenCalled()
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { ...payload, layout: { width: 3, height: 2 } } }))
  expect(render).toHaveBeenCalledOnce()
  expect(render.mock.calls[0]?.[0].span).toEqual({ w: 3, h: 2 })
})

it("keeps the initial placeholder hidden until the first render and retains content on refresh", () => {
  vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  const pending = () => root.hasAttribute("data-newsnext-pending")
  const view = createView({ root, render: () => {
    root.textContent = pending() ? "initial" : "update"
  } })
  disposers.push(() => view.dispose())
  const send = (status: string) => window.dispatchEvent(new MessageEvent("message", {
    source: window, data: { type: "newsnext.widget.data", version: 1, status, layout: { width: 2, height: 1 } },
  }))
  expect(pending()).toBe(true)
  send("loading")
  expect(pending()).toBe(true)
  send("ready")
  expect(root.textContent).toBe("initial")
  expect(pending()).toBe(false)
  send("loading")
  expect(pending()).toBe(false)
  expect(root.textContent).toBe("update")
})

it("keeps filling views fluid through mount, resize and short panel heights", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  let resize!: () => void
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) {
      resize = callback
    }

    observe() {}
    disconnect() {}
  })
  const root = document.createElement("div")
  let height = 0
  Object.defineProperties(root, { clientWidth: { value: 400 }, clientHeight: { get: () => height } })
  const render = vi.fn()
  const view = createView({ root, fill: true, render })
  disposers.push(() => {
    view.dispose()
    document.documentElement.style.height = ""
    document.body.style.height = ""
  })
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { type: "newsnext.widget.data", version: 1, status: "ready", data: {}, layout: { width: 2, height: 2 } } }))
  expect(root.style.height).toBe("100%")
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "newsnext.widget.size", height: 0 }), "*")
  post.mockClear()
  for (height of [450, 412, 66, 150, 154]) {
    resize()
    expect(root.style.height).toBe("100%")
    expect(render.mock.lastCall?.[0].height).toBe(height)
  }
  expect(post).not.toHaveBeenCalled()
})

it("creates safe standard links from item envelopes without putting content in the DOM", () => {
  const entry = { value: { url: "https://example.com/article", title: ["Original", { name: "article" }], content: { markdown: "Large body" } } }
  const anchor = createPreviewLink("feed", 3, entry, "Source ↗")
  expect(anchor.outerHTML).toContain("data-newsnext-preview=\"feed:3\"")
  expect(anchor.textContent).toBe("Source ↗")
  expect(anchor.href).toBe(entry.value.url)
  expect(anchor.outerHTML).not.toContain("Large body")
  expect(createPreviewLink("feed", 0, entry).textContent).toBe("Original article")
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,test"]) {
    expect(() => createPreviewLink("feed", 0, { value: { ...entry.value, url } })).toThrow()
  }
  expect(() => createPreviewLink("feed", -1, entry)).toThrow()
  expect(() => createPreviewLink("feed", 10000, entry)).toThrow()
})

it("binds the standard component to the current view snapshot and disposes listeners", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  document.body.append(root)
  let current: HTMLAnchorElement | undefined
  const view = createView({ root, render(frame: { previewLink: (query: string, index: number) => HTMLAnchorElement }) {
    current = frame.previewLink("feed", 0)
    root.replaceChildren(current)
  } })
  disposers.push(() => view.dispose())
  const data = { type: "newsnext.widget.data", version: 1, status: "ready", refreshedAt: 1000, layout: { width: 2, height: 2 }, data: { feed: { items: [{ value: { title: ["First"], url: "https://example.com/first" } }] } } }
  window.dispatchEvent(new MessageEvent("message", { source: window, data }))
  expect(current?.textContent).toBe("First")
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { ...data, data: { feed: { items: [{ value: { title: ["Updated"], url: "https://example.com/updated" } }] } } } }))
  expect(current?.href).toBe("https://example.com/updated")
  current?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter", query: "feed", index: 0, revision: 1000, url: "https://example.com/updated" }), "*")
  view.dispose()
  post.mockClear()
  current?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  window.dispatchEvent(new MessageEvent("message", { source: window, data }))
  expect(post).not.toHaveBeenCalled()
  expect(current?.textContent).toBe("Updated")
})

it("delegates preview intent for dynamically rendered opt-in links and leaves normal links unchanged", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  document.body.append(root)
  const binding = bindLinkPreviews(root, () => 1000)
  const anchor = document.createElement("a")
  anchor.href = "https://example.com/article"
  anchor.dataset.newsnextPreview = "feed:0"
  root.append(anchor)
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(5, 10, 100, 20))
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter", query: "feed", index: 0, rect: { x: 5, y: 10, width: 100, height: 20 } }), "*")
  anchor.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "leave" }), "*")
  post.mockClear()
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }))
  expect(post).not.toHaveBeenCalled()
  anchor.removeAttribute("data-newsnext-preview")
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "leave" }), "*")
  binding.dismiss()
  post.mockClear()
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).not.toHaveBeenCalled()
  binding.dispose()
})
it("supports keyboard focus, Escape dismissal and listener cleanup without intercepting navigation", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  root.innerHTML = "<a href=\"https://example.com/article\" data-newsnext-preview=\"feed:0\">Source</a>"
  document.body.append(root)
  const binding = bindLinkPreviews(root, () => 1000)
  const anchor = root.querySelector("a")!
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter" }), "*")
  anchor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
  const click = new MouseEvent("click", { bubbles: true, cancelable: true })
  anchor.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(false)
  binding.dispose()
  post.mockClear()
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).not.toHaveBeenCalled()
})

it("keeps the host preview available when clicking it blurs the iframe", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  const anchor = createPreviewLink("feed", 0, { value: { url: "https://example.com/article", title: ["Article"] } })
  root.append(anchor)
  document.body.append(root)
  const binding = bindLinkPreviews(root, () => 1000)
  disposers.push(() => binding.dispose())
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  anchor.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }))
  post.mockClear()
  // Focus transfers from the sandboxed document to the host on pointerdown,
  // before the preview receives the click that expands it.
  window.dispatchEvent(new Event("blur"))
  expect(post).not.toHaveBeenCalled()
  window.dispatchEvent(new Event("pagehide"))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
})
