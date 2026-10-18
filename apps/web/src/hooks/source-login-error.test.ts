import { describe, expect, it } from "vitest"
import { getLoginUrlFromError, getSourceErrorCode } from "./source-login-error"

describe("getLoginUrlFromError", () => {
  it("reads structured source login errors", () => {
    const error = Object.assign(new Error("Source login required."), {
      code: "SOURCE_LOGIN_REQUIRED",
      loginUrl: " https://x.com ",
    })

    expect(getLoginUrlFromError(error)).toBe("https://x.com")
  })

  it("ignores ordinary source errors", () => {
    expect(getLoginUrlFromError(new Error("Network request failed."))).toBeUndefined()
  })

  it("distinguishes disconnected Workers from login and ordinary failures", () => {
    const error = Object.assign(new Error("The browser disconnected"), { code: "WORKER_DISCONNECTED" })
    expect(getSourceErrorCode(error)).toBe("WORKER_DISCONNECTED")
    expect(getLoginUrlFromError(error)).toBeUndefined()
    expect(getSourceErrorCode(new Error("No matching NewsNext Worker is connected"))).toBeUndefined()
  })
})
