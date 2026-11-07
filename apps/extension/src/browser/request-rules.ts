import type { FeedRequestRule } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"

let rulesQueue: Promise<void> = Promise.resolve()
export async function configureRequestRules(rules: FeedRequestRule[]): Promise<void> {
  const synchronize = async (): Promise<void> => {
    const existing = await browser.declarativeNetRequest.getSessionRules()
    const unique = [...new Map(rules.map(rule => [JSON.stringify(rule), rule])).values()]
    if (unique.length > 5000)
      throw new Error("Too many request rules")
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map(rule => rule.id), addRules: unique.map((rule, index) => ({ ...rule, id: index + 1, condition: { ...rule.condition, initiatorDomains: [browser.runtime.id] } })) })
  }
  const task = rulesQueue.then(synchronize, synchronize)
  rulesQueue = task.catch(() => undefined)
  return task
}
