/** @jest-environment happy-dom */
import { afterEach, expect, it, vi } from "bun:test"
import { html, render } from "lit"
import { bindLinkPreviews, previewLink } from "./link-previews.js"

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

const article = { url: "https://example.com/article", title: ["Original", { name: "article" }], content: { markdown: "Large body" } }
const frame = { data: { article }, refreshedAt: 1000 }

it("binds original objects, including duplicate URLs, without putting article data in the DOM", () => {
  const entry = { value: { ...article, content: { text: "Second" } }, feedId: "feed" }
  const rows = [article, entry]
  const current = { data: { digest: { rows } }, refreshedAt: 42 }
  const root = document.createElement("div")
  const sorted = rows.toReversed()
  render(sorted.map(row => previewLink(current, row)), root)
  const [first, second] = root.querySelectorAll("a")
  expect(first.newsnextPreview).toEqual({ path: ["digest", "rows", "1"], revision: 42 })
  expect(second.newsnextPreview.path).toEqual(["digest", "rows", "0"])
  expect(first.textContent).toBe("Original article")
  expect(root.innerHTML).not.toContain("Large body")
  render(previewLink(current, entry, html`<span>Source ↗</span>`), root)
  expect(root.querySelector("a span").textContent).toBe("Source ↗")
  expect(root.querySelector("a").href).toBe(article.url)
  render(previewLink(current, { ...article }), root)
  expect(root.querySelector("a").newsnextPreview).toBeUndefined()
  for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,test"]) {
    expect(() => previewLink(frame, { ...article, url })).toThrow()
  }
})

it("delegates preview intent for dynamically rendered links and leaves normal links unchanged", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  document.body.append(root)
  const events = new AbortController()
  const dismiss = bindLinkPreviews(root, events.signal)
  render(html`<a href="/ordinary">Ordinary</a>${previewLink(frame, article)}`, root)
  const [ordinary, anchor] = root.querySelectorAll("a")
  ordinary.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).not.toHaveBeenCalled()
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(5, 10, 100, 20))
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith({ type: "newsnext.widget.preview", version: 1, action: "enter", path: ["article"], revision: 1000, url: anchor.href, rect: { x: 5, y: 10, width: 100, height: 20 } }, "*")
  anchor.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "leave" }), "*")
  post.mockClear()
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }))
  expect(post).not.toHaveBeenCalled()
  anchor.newsnextPreview = undefined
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
  render(previewLink(frame, article), root)
  document.body.append(root)
  const events = new AbortController()
  bindLinkPreviews(root, events.signal)
  const anchor = root.querySelector("a")
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter" }), "*")
  anchor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "dismiss" }), "*")
  let navigates = false
  root.addEventListener("click", (event) => {
    navigates = !event.defaultPrevented
    event.preventDefault() // Stop happy-dom from requesting the article.
  }, { once: true })
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
  expect(navigates).toBe(true)
  events.abort()
  post.mockClear()
  anchor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  expect(post).not.toHaveBeenCalled()
})

it("keeps the host preview available when clicking it blurs the iframe", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  render(previewLink(frame, article), root)
  const anchor = root.querySelector("a")
  document.body.append(root)
  const events = new AbortController()
  bindLinkPreviews(root, events.signal)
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
