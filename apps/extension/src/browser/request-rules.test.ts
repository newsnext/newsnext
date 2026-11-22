import type { FeedRequestRule } from "@newsnext/sdk/models"
import { afterEach, expect, it, vi } from "bun:test"

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }))
vi.mock("@wxt-dev/browser", () => ({ browser: { runtime: { id: "extension-id" }, declarativeNetRequest: { getSessionRules: mocks.get, updateSessionRules: mocks.update } } }))
const { configureRequestRules } = await import("./request-rules")
afterEach(() => vi.resetAllMocks())

const rule: FeedRequestRule = { action: { type: "modifyHeaders", requestHeaders: [{ header: "Referer", operation: "set", value: "https://example.test/" }] }, condition: { requestDomains: ["example.test"], urlFilter: "/images/" } }
it("scopes every rule to extension fetches and preserves browser conditions", async () => {
  mocks.get.mockResolvedValue([{ id: 91 }])
  mocks.update.mockResolvedValue(undefined)
  await configureRequestRules([rule, rule])
  expect(mocks.update).toHaveBeenCalledWith({ removeRuleIds: [91], addRules: [{ ...rule, id: 1, condition: { ...rule.condition, initiatorDomains: ["extension-id"], resourceTypes: ["xmlhttprequest"] } }] })
  await configureRequestRules([])
  expect(mocks.update).toHaveBeenLastCalledWith({ removeRuleIds: [91], addRules: [] })
})
it("rejects conflicts before replacing rules and recovers after a failed update", async () => {
  mocks.get.mockResolvedValue([])
  mocks.update.mockRejectedValueOnce(new Error("DNR failed"))
  await expect(configureRequestRules([rule])).rejects.toThrow("DNR failed")
  mocks.update.mockResolvedValue(undefined)
  const conflict: FeedRequestRule = { ...rule, action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "remove" }] } }
  await expect(configureRequestRules([rule, conflict])).rejects.toThrow("Conflicting")
  expect(mocks.update).toHaveBeenCalledTimes(1)
  await expect(configureRequestRules([rule])).resolves.toBeUndefined()
  expect(mocks.update).toHaveBeenCalledTimes(2)
})
