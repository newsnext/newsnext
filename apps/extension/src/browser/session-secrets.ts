import type { FeedSecretDefinition } from "@newsnext/sdk/models"
import { browser } from "@wxt-dev/browser"

export async function readSessionSecrets(definitions: FeedSecretDefinition[]): Promise<Record<string, string>> {
  const secrets: Record<string, string> = {}
  for (const definition of definitions) {
    if (definition.type === "cookie") {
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
