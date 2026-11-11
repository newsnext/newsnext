import { resolve } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

const { bindLinkPreviews } = await import(resolve("apps/web/public/widgets/newsnext.js"))
afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

it("delegates preview intent for dynamically rendered opt-in links and leaves normal links unchanged", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
  const root = document.createElement("div")
  document.body.append(root)
  const binding = bindLinkPreviews(root)
  const anchor = document.createElement("a")
  anchor.href = "https://example.com/article"
  anchor.dataset.newsnextPreview = "Original article"
  root.append(anchor)
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(5, 10, 100, 20))
  anchor.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ action: "enter", title: "Original article", rect: { x: 5, y: 10, width: 100, height: 20 } }), "*")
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
  root.innerHTML = "<a href=\"https://example.com/article\" data-newsnext-preview=\"Article\">Source</a>"
  document.body.append(root)
  const binding = bindLinkPreviews(root)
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
