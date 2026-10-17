import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import { desktopNavigationRules, desktopPreload, externalUrl } from "./navigation.ts"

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
    runInNewContext(desktopPreload("window.connected = true"), { window: page })
    expect(page.connected, `${url}, child=${child}`).toBe(expected)
  }
})

it("opens only ordinary web and mail links outside the app", () => {
  for (const url of ["https://example.com/news", "http://example.com/", "mailto:hello@example.com"])
    expect(externalUrl(url)).toBe(url)
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "views://assets/icon.png", "data:text/html,hello", "/relative", null, {}])
    expect(externalUrl(value)).toBeUndefined()
})
