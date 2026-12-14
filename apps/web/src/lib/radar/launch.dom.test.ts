/** @jest-environment happy-dom */
import { afterEach, expect, it } from "bun:test"
import { readRadarLaunch } from "./launch"

afterEach(() => history.replaceState(null, "", "/"))

it("opens the RSS subscription from a direct HTTP link", () => {
  const feedUrl = "https://example.test/feed?key=a%2Fb&limit=20#latest"
  history.replaceState(null, "", `/?add_feed=${encodeURIComponent(feedUrl)}`)

  expect(readRadarLaunch()).toEqual({ feedUrl })
  expect(location.search).toBe("")
})

it("keeps a Board URL with a similarly named parameter as a Board URL", () => {
  const route = "/board/main?add_feed=example"
  history.replaceState(null, "", route)

  expect(readRadarLaunch()).toBeUndefined()
  expect(location.pathname + location.search).toBe(route)
})
