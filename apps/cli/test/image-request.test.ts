import type { SourceRequestRule } from "@newsnext/sdk/models"
import { describe, expect, it } from "vitest"
import { imageRequestHeaders } from "../src/image-request.ts"

const rule: SourceRequestRule = {
  action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: "CoolMarket" }] },
  condition: { requestDomains: ["image.coolapk.com"], resourceTypes: ["image", "xmlhttprequest"] },
}
describe("imageRequestHeaders", () => {
  it("applies image headers to the configured domain and its subdomains", () => {
    expect(imageRequestHeaders(new URL("https://image.coolapk.com/a.png"), [rule, rule]).get("user-agent")).toBe("CoolMarket")
    expect(imageRequestHeaders(new URL("https://cdn.image.coolapk.com/a.png"), [rule]).get("user-agent")).toBe("CoolMarket")
  })
  it("allows ordinary images without rules and does not leak unrelated headers", () => {
    expect([...imageRequestHeaders(new URL("https://i0.hdslb.com/mark.png"), [])]).toEqual([])
    expect([...imageRequestHeaders(new URL("https://image.coolapk.com.evil.test/a.png"), [rule])]).toEqual([])
  })
  it("rejects credentials and non-HTTP URLs even without rules", () => {
    for (const url of ["https://user:secret@image.coolapk.com/a.png", "file:///tmp/a.png", "data:image/png;base64,AA=="])
      expect(() => imageRequestHeaders(new URL(url), [])).toThrow()
    for (const url of ["https://user:secret@image.coolapk.com/a.png", "file:///tmp/a.png"])
      expect(() => imageRequestHeaders(new URL(url), [rule])).toThrow()
  })
  it("does not broaden exclusions, non-image rules or unsupported constraints", () => {
    for (const condition of [
      { ...rule.condition, excludedRequestDomains: ["image.coolapk.com"] },
      { ...rule.condition, excludedResourceTypes: ["image"] },
      { ...rule.condition, resourceTypes: ["xmlhttprequest"] },
      { ...rule.condition, urlFilter: "/only-this-path" },
      { ...rule.condition, initiatorDomains: ["extension-id"] },
    ] satisfies SourceRequestRule["condition"][])
      expect([...imageRequestHeaders(new URL("https://image.coolapk.com/a.png"), [{ ...rule, condition }])]).toEqual([])
  })
  it("preserves higher-priority header decisions and deduplicates appends", () => {
    const high: SourceRequestRule = { ...rule, priority: 2, action: { type: "modifyHeaders", requestHeaders: [
      { header: "User-Agent", operation: "set", value: "Preferred" },
      { header: "Referer", operation: "remove" },
      { header: "Accept", operation: "append", value: "image/*" },
    ] } }
    const headers = imageRequestHeaders(new URL("https://image.coolapk.com/a.png"), [rule, high, high])
    expect(headers.get("user-agent")).toBe("Preferred")
    expect(headers.has("referer")).toBe(false)
    expect(headers.get("accept")).toBe("image/*")
  })
})
