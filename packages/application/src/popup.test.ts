import { expect, it } from "vitest"
import { isPopupRequest, isPopupState, POPUP_REQUEST, POPUP_STATE } from "./popup"

it("accepts only App navigation with a valid local route", () => {
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "app.open", href: "/board/main?layer=next&settings=connections" })).toBe(true)
  for (const action of ["permissions.request", "permissions.contains", "eval"]) {
    expect(isPopupRequest({ type: POPUP_REQUEST, action, href: "/" })).toBe(false)
  }
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "app.open", href: "https://example.com" })).toBe(false)
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "app.open" })).toBe(false)
})
it("accepts only bounded popup heights and explicit color schemes", () => {
  for (const height of [64, 600])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(true)
  for (const height of [0, 601, Number.NaN, Number.POSITIVE_INFINITY])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(false)
  expect(isPopupState({ type: POPUP_STATE, height: 64, dark: "dark" })).toBe(false)
})
