import { expect, it } from "vitest"
import { openDesktopLink } from "./desktop-navigation"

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

it("routes ordinary and keyboard activation to Peek and mail and middle clicks externally", () => {
  const opened: [string, boolean][] = []
  // Enter and programmatic anchor.click() both activate a link with button 0.
  for (const event of [linkEvent("https://example.com/article"), linkEvent("mailto:hello@example.com"), linkEvent("https://example.com/article", { type: "auxclick", button: 1 })]) {
    openDesktopLink(event, (url, external) => opened.push([url, external]), "mygo://localhost/index.html")
    expect(event.defaultPrevented).toBe(true)
  }
  expect(opened).toEqual([["https://example.com/article", false], ["mailto:hello@example.com", true], ["https://example.com/article", true]])
})

it("keeps modified link activation in the default browser", () => {
  const opened: boolean[] = []
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
    const event = linkEvent("https://example.com/article", modifiers)
    openDesktopLink(event, (_, external) => opened.push(external), "http://127.0.0.1:3012/")
    expect(event.defaultPrevented).toBe(true)
  }
  expect(opened).toEqual([true, true, true, true])
})

it("preserves internal routes, downloads, cancelled actions and other mouse buttons", () => {
  const opened: string[] = []
  const cancelled = linkEvent("https://example.com/cancelled")
  cancelled.preventDefault()
  for (const event of [
    linkEvent("mygo://localhost/index.html#/board/main"),
    linkEvent("blob:mygo://localhost/export", { download: true }),
    linkEvent("https://example.com/export", { download: true }),
    linkEvent("https://example.com/context", { type: "auxclick", button: 2 }),
    linkEvent("https://example.com/middle", { button: 1 }),
    cancelled,
  ]) {
    const prevented = event.defaultPrevented
    openDesktopLink(event, url => opened.push(url), "mygo://localhost/index.html")
    expect(event.defaultPrevented).toBe(prevented)
  }
  expect(opened).toEqual([])
})
