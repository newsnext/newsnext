import { expect, it } from "vitest"
import { externalUrl } from "./navigation.ts"

it("opens only ordinary web and mail links outside the app", () => {
  for (const url of ["https://example.com/news", "http://example.com/", "mailto:hello@example.com"])
    expect(externalUrl(url)).toBe(url)
  for (const value of ["javascript:alert(1)", "file:///etc/passwd", "views://assets/icon.png", "data:text/html,hello", "/relative", null, {}])
    expect(externalUrl(value)).toBeUndefined()
})
