import type { FeedRequestRule } from "@newsnext/sdk/models"
import { describe, expect, it } from "bun:test"
import { normalizeRequestRules } from "./request-rules"

function rule(value: string, domain = "sinaimg.cn", priority?: number): FeedRequestRule {
  return { priority, action: { type: "modifyHeaders", requestHeaders: [{ header: "Referer", operation: "set", value }] }, condition: { requestDomains: [domain] } }
}
describe("request rule normalization", () => {
  it("deduplicates rules independently of property order and input order", () => {
    const first = rule("https://weibo.com/")
    const duplicate = { condition: first.condition, action: first.action }
    expect(normalizeRequestRules([first, duplicate])).toHaveLength(1)
    expect(normalizeRequestRules([rule("a", "a.test"), rule("b", "b.test")])).toEqual(normalizeRequestRules([rule("b", "b.test"), rule("a", "a.test")]))
  })
  it("reports conflicting header values on overlapping domains at equal priority", () => {
    const conflicting = rule("https://s.weibo.com/", "wx.sinaimg.cn", 1)
    conflicting.action.requestHeaders![0]!.header = "referer"
    expect(() => normalizeRequestRules([rule("https://weibo.com/"), conflicting])).toThrow(/referer.*wx.sinaimg.cn.*priority 1/)
    expect(() => normalizeRequestRules([rule("a"), rule("b", "sinaimg.cn", 2)])).not.toThrow()
  })
  it("respects excluded domains and disjoint methods", () => {
    const first = rule("a")
    const second = rule("b", "wx.sinaimg.cn")
    first.condition.excludedRequestDomains = ["wx.sinaimg.cn"]
    expect(() => normalizeRequestRules([first, second])).not.toThrow()
    delete first.condition.excludedRequestDomains
    first.condition.requestMethods = ["get"]
    second.condition.requestMethods = ["post"]
    expect(() => normalizeRequestRules([first, second])).not.toThrow()
    second.condition.requestMethods = ["get"]
    expect(() => normalizeRequestRules([first, second])).toThrow(/Conflicting/)
  })
  it("checks response headers and the combined session limit", () => {
    const first = rule("a")
    const second = rule("b")
    first.action.responseHeaders = first.action.requestHeaders
    second.action.responseHeaders = second.action.requestHeaders
    delete first.action.requestHeaders
    delete second.action.requestHeaders
    expect(() => normalizeRequestRules([first, second])).toThrow(/response header/)
    expect(() => normalizeRequestRules(Array.from({ length: 5001 }, (_, index) => rule("a", `d${index}.test`)))).toThrow(/Too many/)
  })
})
