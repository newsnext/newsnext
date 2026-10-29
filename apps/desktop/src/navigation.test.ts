import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import { desktopDevelopmentUrl, desktopNavigationRules, desktopPreload, externalUrl, openExternalLink } from "./navigation.ts"

it("allows widget documents only from the connected daemon's Insight resources", () => {
  expect(desktopNavigationRules()).toEqual(["^*", "views://web/*"])
  expect(desktopNavigationRules("http://127.0.0.1:7332/")).toEqual([
    "^*",
    "views://web/*",
    "http://127.0.0.1:7332/insights/*",
  ])
  expect(desktopNavigationRules("http://127.0.0.1:7444")).toContain("http://127.0.0.1:7444/insights/*")
})

it("initializes desktop RPC only in the trusted top-level app document", () => {
  for (const [url, child, expected] of [
    ["views://web/index.html", false, true],
    ["views://web/board/main", false, true],
    ["views://web/index.html", true, false],
    ["http://127.0.0.1:7332/insights/clock/index.html", true, false],
    ["http://127.0.0.1:7332/insights/clock/index.html", false, false],
    ["views://other/index.html", false, false],
  ] as const) {
    const page = { location: new URL(url), top: undefined as unknown, connected: false }
    page.top = child ? {} : page
    runInNewContext(desktopPreload("(() => { window.connected = true })()"), { window: page })
    expect(page.connected, `${url}, child=${child}`).toBe(expected)
  }
})

it("limits hot reload to loopback development origins and ignores it in packaged apps", () => {
  expect(desktopDevelopmentUrl("http://127.0.0.1:3012", false)).toBe("http://127.0.0.1:3012/")
  expect(desktopDevelopmentUrl(undefined, false)).toBeUndefined()
  expect(desktopDevelopmentUrl("http://127.0.0.1:3012", true)).toBeUndefined()
  for (const url of ["https://example.com", "http://192.168.1.2:3012", "http://127.0.0.1:3012/other", "http://user@localhost:3012", "http://localhost:3012/?token=test"]) {
    expect(() => desktopDevelopmentUrl(url, false)).toThrow(/loopback HTTP origin/)
  }
})

it("grants development RPC only to the exact frontend origin and app document", () => {
  const development = "http://127.0.0.1:3012/"
  expect(desktopNavigationRules(undefined, development)).toEqual([
    "^*",
    "views://web/*",
    development,
    `${development}index.html*`,
    `${development}insights/*`,
  ])
  for (const [url, child, expected] of [
    [development, false, true],
    [`${development}index.html#/board/main`, false, true],
    [development, true, false],
    [`${development}insights/clock/index.html`, false, false],
    ["http://127.0.0.1:3013/", false, false],
    ["https://example.com/", false, false],
  ] as const) {
    const page = { location: new URL(url), top: undefined as unknown, connected: false }
    page.top = child ? {} : page
    runInNewContext(desktopPreload("window.connected = true", development), { window: page })
    expect(page.connected, `${url}, child=${child}`).toBe(expected)
  }
})

it("keeps development app routes local while opening article links externally", () => {
  const opened: string[] = []
  const internal = linkEvent("http://127.0.0.1:3012/index.html#/board/main")
  openExternalLink(internal, url => opened.push(url), "http://127.0.0.1:3012/")
  expect(internal.defaultPrevented).toBe(false)
  const external = linkEvent("https://example.com/article")
  openExternalLink(external, url => opened.push(url), "http://127.0.0.1:3012/")
  expect(external.defaultPrevented).toBe(true)
  expect(opened).toEqual(["https://example.com/article"])
})

it("opens only ordinary web and mail links outside the app", () => {
  for (const url of ["https://example.com/news", "http://example.com/", "mailto:hello@example.com"])
    expect(externalUrl(url)).toBe(url)
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "views://assets/icon.png", "data:text/html,hello", "/relative", null, {}])
    expect(externalUrl(value)).toBeUndefined()
})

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
    openExternalLink(event, url => opened.push(url))
    expect(event.defaultPrevented).toBe(true)
  }
  expect(opened).toEqual(["https://example.com/article", "mailto:hello@example.com", "https://example.com/article"])
})

it("preserves internal routes, downloads, cancelled actions and other mouse buttons", () => {
  const opened: string[] = []
  const cancelled = linkEvent("https://example.com/cancelled")
  cancelled.preventDefault()
  for (const event of [
    linkEvent("views://web/index.html#/board/main"),
    linkEvent("blob:views://web/export", { download: true }),
    linkEvent("https://example.com/export", { download: true }),
    linkEvent("https://example.com/context", { type: "auxclick", button: 2 }),
    linkEvent("https://example.com/middle", { button: 1 }),
    cancelled,
  ]) {
    const prevented = event.defaultPrevented
    openExternalLink(event, url => opened.push(url))
    expect(event.defaultPrevented).toBe(prevented)
  }
  expect(opened).toEqual([])
})
