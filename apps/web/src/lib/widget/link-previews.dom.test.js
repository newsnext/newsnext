/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { render } from "lit"
import { bindLinkPreviews, previewLink } from "./link-previews.js"

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it("creates safe standard links from item envelopes without putting content in the DOM", () => {
  const entry = { value: { url: "https://example.com/article", title: ["Original", { name: "article" }], content: { markdown: "Large body" } } }
  const root = document.createElement("div")
  render(previewLink("feed", 3, entry, "Source ↗"), root)
  const anchor = root.querySelector("a")
  expect(anchor.outerHTML).toContain("data-newsnext-preview=\"feed:3\"")
  expect(anchor.textContent).toBe("Source ↗")
  expect(anchor.href).toBe(entry.value.url)
  expect(anchor.outerHTML).not.toContain("Large body")
  render(previewLink("feed", 0, entry), root)
  expect(root.textContent).toBe("Original article")
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,test"]) {
    expect(() => previewLink("feed", 0, { value: { ...entry.value, url } })).toThrow()
  }
  expect(() => previewLink("feed", -1, entry)).toThrow()
  expect(() => previewLink("feed", 10000, entry)).toThrow()
})

it("delegates preview intent for dynamically rendered opt-in links and leaves normal links unchanged", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  document.body.append(root)
  const events = new AbortController()
  const dismiss = bindLinkPreviews(root, () => 1000, events.signal)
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
  dismiss()
  post.mockClear()
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).not.toHaveBeenCalled()
  events.abort()
})
it("supports keyboard focus, Escape dismissal and listener cleanup without intercepting navigation", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  root.innerHTML = "<a href=\"https://example.com/article\" data-newsnext-preview=\"feed:0\">Source</a>"
  document.body.append(root)
  const events = new AbortController()
  bindLinkPreviews(root, () => 1000, events.signal)
  const anchor = root.querySelector("a")
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter" }), "*")
  anchor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
  const click = new MouseEvent("click", { bubbles: true, cancelable: true })
  anchor.dispatchEvent(click)
  expect(click.defaultPrevented).toBe(false)
  events.abort()
  post.mockClear()
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).not.toHaveBeenCalled()
})

it("keeps the host preview available when clicking it blurs the iframe", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  root.innerHTML = "<a href=\"https://example.com/article\" data-newsnext-preview=\"feed:0\">Article</a>"
  const anchor = root.querySelector("a")
  document.body.append(root)
  const events = new AbortController()
  bindLinkPreviews(root, () => 1000, events.signal)
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  anchor.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }))
  post.mockClear()
  // Focus transfers from the sandboxed document to the host on pointerdown,
  // before the preview receives the click that expands it.
  window.dispatchEvent(new Event("blur"))
  expect(post).not.toHaveBeenCalled()
  window.dispatchEvent(new Event("pagehide"))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
  events.abort()
})
