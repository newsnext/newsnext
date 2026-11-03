import { expect, it } from "vitest"
import { resolveDesktopLink } from "./desktop-navigation"

function linkEvent(href: string, { type = "click", button = 0, download = false, metaKey = false, ctrlKey = false, shiftKey = false, altKey = false } = {}): MouseEvent {
  const event = new Event(type, { cancelable: true })
  const anchor = { href, hasAttribute: (name: string) => name === "download" && download }
  Object.defineProperties(event, {
    button: { value: button },
    metaKey: { value: metaKey },
    ctrlKey: { value: ctrlKey },
    shiftKey: { value: shiftKey },
    altKey: { value: altKey },
    target: { value: { closest: (selector: string) => selector === "a[href]" ? anchor : null } },
  })
  return event as MouseEvent
}

it.each(["peek", "system"] as const)("resolves ordinary and Shift activation with the %s preference", (preference) => {
  const url = "https://example.com/article"
  const page = "mygo://localhost/index.html"
  const ordinary = linkEvent(url)
  const shifted = linkEvent(url, { shiftKey: true })
  expect(resolveDesktopLink(ordinary, preference, page)).toEqual({ url, target: preference })
  expect(resolveDesktopLink(shifted, preference, page)).toEqual({ url, target: preference === "peek" ? "system" : "peek" })
  expect(ordinary.defaultPrevented).toBe(false)
  expect(shifted.defaultPrevented).toBe(false)
})

it.each([false, true])("keeps mail, middle and Cmd/Ctrl/Alt activation external with Shift=%s", (shiftKey) => {
  const url = "https://example.com/article"
  const page = "http://127.0.0.1:3012/"
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }, { type: "auxclick", button: 1 }]) {
    expect(resolveDesktopLink(linkEvent(url, { ...modifiers, shiftKey }), "system", page)).toEqual({ url, target: "system" })
    expect(resolveDesktopLink(linkEvent(url, { ...modifiers, shiftKey }), "peek", page)).toEqual({ url, target: "system" })
  }
  expect(resolveDesktopLink(linkEvent("mailto:hello@example.com", { shiftKey }), "peek", page)).toEqual({ url: "mailto:hello@example.com", target: "system" })
})

it("ignores internal routes, unsafe URLs, downloads, cancelled actions and other mouse buttons", () => {
  const cancelled = linkEvent("https://example.com/cancelled")
  cancelled.preventDefault()
  for (const event of [
    linkEvent("mygo://localhost/index.html#/board/main"),
    linkEvent("blob:mygo://localhost/export", { download: true }),
    linkEvent("https://example.com/export", { download: true }),
    linkEvent("https://example.com/context", { type: "auxclick", button: 2 }),
    linkEvent("https://example.com/middle", { button: 1 }),
    linkEvent("https://example.com/press", { type: "mousedown" }),
    linkEvent("javascript:alert(1)"),
    linkEvent("file:///tmp/private"),
    linkEvent("invalid"),
    cancelled,
  ]) {
    expect(resolveDesktopLink(event, "peek", "mygo://localhost/index.html")).toBeUndefined()
  }
  expect(resolveDesktopLink(linkEvent("http://127.0.0.1:3012/#/board/main"), "peek", "http://127.0.0.1:3012/")).toBeUndefined()
})
