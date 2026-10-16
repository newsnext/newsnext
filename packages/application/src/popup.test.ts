import { expect, it } from "vitest"
import { isPopupRequest, isPopupState, POPUP_REQUEST, POPUP_STATE } from "./popup"

it("only accepts the popup's site and cookie permission requests", () => {
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "permissions.request", request: { origins: ["*://github.com/*"], permissions: ["cookies"] } })).toBe(true)
  for (const request of [{ origins: ["file:///*"] }, { permissions: ["debugger"] }, { origins: "*://*/*" }, { origins: ["javascript:alert(1)"] }]) {
    expect(isPopupRequest({ type: POPUP_REQUEST, action: "permissions.request", request })).toBe(false)
  }
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "eval", request: {} })).toBe(false)
})
it("accepts only bounded popup heights and explicit color schemes", () => {
  for (const height of [64, 600])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(true)
  for (const height of [0, 601, Number.NaN, Number.POSITIVE_INFINITY])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(false)
  expect(isPopupState({ type: POPUP_STATE, height: 64, dark: "dark" })).toBe(false)
})
