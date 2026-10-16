import type { SourceRequestRule, SourceSecretDefinition } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"

let rulesQueue: Promise<void> = Promise.resolve()
export async function configureRequestRules(rules: SourceRequestRule[]): Promise<void> {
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
export async function readSessionSecrets(definitions: SourceSecretDefinition[]): Promise<Record<string, string>> {
  const secrets: Record<string, string> = {}
  for (const definition of definitions) {
    if (definition.type === "cookie") {
      const granted = await browser.permissions.contains({ permissions: ["cookies"], origins: [`${new URL(definition.origin).origin}/*`] })
      if (!granted)
        throw new Error(`Authorize cookies and site access for ${definition.origin} in the extension popup`)
      const cookie = await browser.cookies.get({ url: definition.origin, name: definition.itemKey })
      if (cookie?.value)
        secrets[definition.key] = cookie.value
    } else {
      const [tab] = await browser.tabs.query({ url: `${definition.origin.replace(/\/$/, "")}/*` })
      if (tab?.id === undefined)
        continue
      const [result] = await browser.scripting.executeScript({ target: { tabId: tab.id }, args: [definition.itemKey], func: key => localStorage.getItem(key) })
      if (typeof result?.result === "string" && result.result.trim())
        secrets[definition.key] = result.result.trim()
    }
  }
  return secrets
}
