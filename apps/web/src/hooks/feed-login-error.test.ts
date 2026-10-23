import { describe, expect, it } from "vitest"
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

  it("distinguishes disconnected Workers from login and ordinary failures", () => {
    const error = Object.assign(new Error("The browser disconnected"), { code: "WORKER_DISCONNECTED" })
    expect(getFeedErrorCode(error)).toBe("WORKER_DISCONNECTED")
    expect(getLoginUrlFromError(error)).toBeUndefined()
    expect(getFeedErrorCode(new Error("No matching NewsNext Worker is connected"))).toBeUndefined()
  })
})
