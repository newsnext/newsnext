import { expect, it } from "vitest"
import { openExternalLink } from "./desktop-navigation"

function linkEvent(href: string, { type = "click", button = 0, download = false } = {}): MouseEvent {
  const event = new Event(type, { cancelable: true })
  const anchor = { href, hasAttribute: (name: string) => name === "download" && download }
  Object.defineProperties(event, {
    button: { value: button },
    target: { value: { closest: (selector: string) => selector === "a[href]" ? anchor : null } },
  })
  return event as MouseEvent
}

it("routes ordinary, keyboard and middle link activation before native navigation", () => {
  const opened: string[] = []
  // Enter and programmatic anchor.click() both activate a link with button 0.
  for (const event of [linkEvent("https://example.com/article"), linkEvent("mailto:hello@example.com"), linkEvent("https://example.com/article", { type: "auxclick", button: 1 })]) {
    openExternalLink(event, url => opened.push(url), "mygo://localhost/index.html")
    expect(event.defaultPrevented).toBe(true)
  }
  expect(opened).toEqual(["https://example.com/article", "mailto:hello@example.com", "https://example.com/article"])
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
    openExternalLink(event, url => opened.push(url), "mygo://localhost/index.html")
    expect(event.defaultPrevented).toBe(prevented)
  }
  expect(opened).toEqual([])
})
