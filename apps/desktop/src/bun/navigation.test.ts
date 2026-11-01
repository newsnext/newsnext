import { expect, it } from "vitest"
import { desktopDevelopmentUrl } from "./navigation.ts"

it("limits hot reload to loopback development origins and ignores it in production", () => {
  expect(desktopDevelopmentUrl("http://127.0.0.1:3012", false)).toBe("http://127.0.0.1:3012/")
  expect(desktopDevelopmentUrl(undefined, false)).toBeUndefined()
  expect(desktopDevelopmentUrl(null, false)).toBeUndefined()
  expect(desktopDevelopmentUrl("http://127.0.0.1:3012", true)).toBeUndefined()
  for (const url of ["https://example.com", "http://192.168.1.2:3012", "http://127.0.0.1:3012/other", "http://user@localhost:3012", "http://localhost:3012/?token=test"]) {
    expect(() => desktopDevelopmentUrl(url, false)).toThrow(/loopback HTTP origin/)
  }
})
