import { expect, it } from "vitest"
import { isPopupRequest, isPopupState, POPUP_REQUEST, POPUP_STATE } from "./popup"

it("only accepts app navigation and rejects obsolete permission messages", () => {
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "app.open", settingsTab: "connections" })).toBe(true)
  for (const action of ["permissions.request", "permissions.contains", "eval"]) {
    expect(isPopupRequest({ type: POPUP_REQUEST, action, request: { permissions: ["cookies"] } })).toBe(false)
  }
  expect(isPopupRequest({ type: POPUP_REQUEST, action: "app.open", settingsTab: 1 })).toBe(false)
})
it("accepts only bounded popup heights and explicit color schemes", () => {
  for (const height of [64, 600])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(true)
  for (const height of [0, 601, Number.NaN, Number.POSITIVE_INFINITY])
    expect(isPopupState({ type: POPUP_STATE, height, dark: false })).toBe(false)
  expect(isPopupState({ type: POPUP_STATE, height: 64, dark: "dark" })).toBe(false)
})
