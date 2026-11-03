import { expect, it } from "vitest"
import { isAppHref, toAppDeepLink } from "./app-link"

it("preserves encoded Router paths, queries and fragments in both App identities", () => {
  const href = "/board/name%20with%20spaces?layer=next&settings=data#card%20title"
  expect(isAppHref(href)).toBe(true)
  expect(toAppDeepLink(href, "newsnext")).toBe(`newsnext://${href}`)
  expect(toAppDeepLink(href, "newsnext-dev")).toBe(`newsnext-dev://${href}`)
  expect(toAppDeepLink("/", "newsnext")).toBe("newsnext:///")
})

it.each([undefined, 1, "", "board/main", "https://example.com", "//example.com", "/%2Fexample.com", "/\\example.com", "/board\\main", "/board/%5Cmain", "/board/%zz"])("rejects invalid or external App href %s", (href) => {
  expect(isAppHref(href)).toBe(false)
  if (typeof href === "string")
    expect(() => toAppDeepLink(href, "newsnext")).toThrow("Invalid application route")
})
