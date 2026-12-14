import type { Browser } from "@wxt-dev/browser"
import { browser } from "@wxt-dev/browser"

type BrowserRequestRule = Omit<Browser.declarativeNetRequest.Rule, "id">

let rulesQueue: Promise<void> = Promise.resolve()
export async function configureRequestRules(rules: BrowserRequestRule[]): Promise<void> {
  const synchronize = async (): Promise<void> => {
    const existing = await browser.declarativeNetRequest.getSessionRules()
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map(rule => rule.id), addRules: rules.map((rule, index) => ({ ...rule, id: index + 1, condition: { ...rule.condition, resourceTypes: ["xmlhttprequest"], initiatorDomains: [browser.runtime.id] } })) })
  }
  const task = rulesQueue.then(synchronize)
  rulesQueue = task.catch(() => undefined)
  return task
}
