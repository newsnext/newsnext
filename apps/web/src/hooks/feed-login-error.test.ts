import { describe, expect, it } from "bun:test"
import { getFeedErrorCode, getLoginUrlFromError } from "./feed-login-error"

describe("getLoginUrlFromError", () => {
  it("reads structured source login errors", () => {
    const error = Object.assign(new Error("Feed login required."), {
      code: "FEED_LOGIN_REQUIRED",
      loginUrl: " https://x.com ",
    })

    expect(getLoginUrlFromError(error)).toBe("https://x.com")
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
