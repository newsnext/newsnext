import type { FeedRequestRule } from "@newsnext/sdk/models"
import { normalizeRequestRules } from "@newsnext/source-engine/feed/request-rules"
import { browser } from "@wxt-dev/browser"

let rulesQueue: Promise<void> = Promise.resolve()
export async function configureRequestRules(rules: FeedRequestRule[]): Promise<void> {
  const synchronize = async (): Promise<void> => {
    const unique = normalizeRequestRules(rules)
    const existing = await browser.declarativeNetRequest.getSessionRules()
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map(rule => rule.id), addRules: unique.map((rule, index) => ({ ...rule, id: index + 1, condition: { ...rule.condition, resourceTypes: ["xmlhttprequest"], initiatorDomains: [browser.runtime.id] } })) })
  }
  const task = rulesQueue.then(synchronize)
  rulesQueue = task.catch(() => undefined)
  return task
}
