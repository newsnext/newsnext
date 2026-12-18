import { describe, expect, it } from "bun:test"
import { getFeedErrorCode, getLoginUrlFromError, isFeedConnectionReset } from "./feed-error"

describe("getLoginUrlFromError", () => {
  it("reads structured source login errors", () => {
    const error = Object.assign(new Error("Feed login required."), {
      code: "FEED_LOGIN_REQUIRED",
      loginUrl: " https://x.com ",
    })

    expect(getLoginUrlFromError(error)).toBe("https://x.com")
  })

  it.each(["javascript:alert(1)", "file:///tmp/login", "https://user:pass@example.com", "/login"])("rejects unsafe login URL %s", (loginUrl) => {
    const error = Object.assign(new Error("Feed login required."), { code: "FEED_LOGIN_REQUIRED", loginUrl })
    expect(getLoginUrlFromError(error)).toBeUndefined()
  })

  it("ignores ordinary source errors", () => {
    expect(getLoginUrlFromError(new Error("Network request failed."))).toBeUndefined()
  })

  it("distinguishes disconnected browsers from login and ordinary failures", () => {
    const error = Object.assign(new Error("The browser disconnected"), { code: "BROWSER_DISCONNECTED" })
    expect(getFeedErrorCode(error)).toBe("BROWSER_DISCONNECTED")
    expect(getLoginUrlFromError(error)).toBeUndefined()
    expect(getFeedErrorCode(new Error("The selected browser is not connected"))).toBeUndefined()
  })
})

it("recognizes connection resets without treating unrelated proxy errors as resets", () => {
  expect(isFeedConnectionReset(undefined, "read tcp 127.0.0.1:65045->127.0.0.1:1080: read: connection reset by peer")).toBe(true)
  expect(isFeedConnectionReset("ECONNRESET")).toBe(true)
  expect(isFeedConnectionReset(undefined, "proxyconnect tcp: connection refused")).toBe(false)
})
